package io.typeforge.learning;

import com.fasterxml.jackson.databind.JsonNode;
import io.typeforge.shared.DomainException;
import io.typeforge.shared.JsonCodec;
import io.typeforge.shared.SchemaCatalog;
import io.typeforge.workspace.WorkspaceAccess;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** A learner's choices and return point. Grades, completion and eligibility are always recomputed. */
@Service
public class LearningRoute {
    public record Bookmark(UUID conceptId, String scene, UUID exerciseId) {}
    public record Settings(int revision, String mode, List<UUID> targetIds, Bookmark bookmark) {}

    private final JdbcTemplate jdbc;
    private final WorkspaceAccess workspaces;
    private final SchemaCatalog schemas;
    private final JsonCodec json;

    public LearningRoute(JdbcTemplate jdbc, WorkspaceAccess workspaces, SchemaCatalog schemas, JsonCodec json) {
        this.jdbc = jdbc;
        this.workspaces = workspaces;
        this.schemas = schemas;
        this.json = json;
    }

    Settings read(WorkspaceAccess.OwnedWorkspace scope) {
        return jdbc.query("SELECT * FROM learning_route WHERE workspace_id=?", (rs, n) -> {
            String concept = rs.getString("bookmark_concept");
            String exercise = rs.getString("bookmark_exercise");
            return new Settings(rs.getInt("revision"), rs.getString("mode"),
                List.of(json.read(rs.getString("target_ids"), UUID[].class)),
                concept == null ? null : new Bookmark(UUID.fromString(concept), rs.getString("bookmark_scene"),
                    exercise == null ? null : UUID.fromString(exercise)));
        }, scope.id().toString()).stream().findFirst().orElseGet(() -> new Settings(0, "GUIDED", List.of(), null));
    }

    @Transactional
    public Settings save(UUID owner, UUID workspace, JsonNode input) {
        schemas.validate("LearningRouteSettings", input);
        Settings change = json.read(input.toString(), Settings.class);
        var scope = workspaces.lockOwned(owner, workspace);
        var prior = read(scope);
        var mark = change.bookmark();
        var targets = change.targetIds();
        if (new HashSet<>(targets).size() != targets.size())
            throw DomainException.invalid("A topic can only be selected once");
        var admitted = new HashSet<>(jdbc.queryForList("""
            SELECT rc.concept_id FROM release_concept rc JOIN content_release cr ON cr.id=rc.release_id
            WHERE rc.release_id=? AND cr.status='PUBLISHED'
            """, String.class, scope.releaseId().toString()));
        if (!admitted.containsAll(targets.stream().map(UUID::toString).toList())
            || mark != null && !admitted.contains(mark.conceptId().toString())) throw DomainException.missing();
        if (mark != null && mark.exerciseId() != null) {
            if (!"practice".equals(mark.scene())) throw DomainException.invalid("Exercise requires practice scene");
            if (jdbc.queryForList("""
                SELECT re.exercise_id FROM release_exercise re
                JOIN exercise e ON e.id=re.exercise_id AND e.revision=re.exercise_revision
                JOIN exercise_concept ec ON ec.exercise_id=e.id AND ec.exercise_revision=e.revision
                WHERE re.release_id=? AND ec.concept_id=? AND e.id=? AND e.status='REVIEWED'
                """, String.class, scope.releaseId().toString(), mark.conceptId().toString(),
                mark.exerciseId().toString()).isEmpty()) throw DomainException.missing();
        }
        boolean identical = prior.mode().equals(change.mode()) && prior.targetIds().equals(targets)
            && Objects.equals(prior.bookmark(), mark);
        // The response may have been lost. A retry of precisely the same write is safe.
        if (identical && (change.revision() == prior.revision() || change.revision() == prior.revision() - 1))
            return prior;
        if (prior.revision() != change.revision()) throw DomainException.conflict("Learning route changed");
        Object[] fields = { change.mode(), json.write(targets), mark == null ? null : mark.conceptId().toString(),
            mark == null ? null : mark.scene(), mark == null || mark.exerciseId() == null ? null : mark.exerciseId().toString(),
            workspace.toString() };
        if (prior.revision() == 0) {
            jdbc.update("""
                INSERT INTO learning_route(mode,target_ids,bookmark_concept,bookmark_scene,bookmark_exercise,workspace_id,revision)
                VALUES(?,?,?,?,?,?,1)
                """, fields);
        } else {
            // lockOwned serializes both first insert and subsequent edits across clients.
            jdbc.update("""
                UPDATE learning_route SET mode=?,target_ids=?,bookmark_concept=?,bookmark_scene=?,bookmark_exercise=?,
                    revision=revision+1 WHERE workspace_id=?
                """, fields);
        }
        return read(scope);
    }
}
