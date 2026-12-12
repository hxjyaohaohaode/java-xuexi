package io.typeforge.learning;

import io.typeforge.curriculum.CurriculumService;
import io.typeforge.operations.RuntimeCapabilityProvider;
import io.typeforge.shared.JsonCodec;
import io.typeforge.workspace.WorkspaceAccess;
import io.typeforge.tutor.LessonSignals;
import io.typeforge.shared.DomainException;
import java.util.*;
import java.time.Clock;
import java.time.Instant;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** A read-only route derived from published course content and the current workspace's learning facts. */
@Service
public class PersonalLearningPath implements RuntimeCapabilityProvider, LessonSignals {
    public record Step(UUID conceptId, String code, String title, String action, String reason, UUID attemptId,
                       UUID exerciseId, boolean readCompleted, long gradedAttempts, long independentCorrectFamilies,
                       boolean freshExercise, String focus, List<UUID> missingPrerequisiteIds,
                       Instant reviewDueAt, boolean due, String destination) {}
    public record Path(UUID workspaceId, UUID releaseId, List<Step> steps, String strategyVersion,
                       LearningRoute.Settings settings) {}
    private record Topic(UUID id, String code, String title, List<UUID> prerequisites) {}
    private record Last(UUID id, boolean passed, boolean assisted, long count, String reviewStatus) {}
    private record Ranked(Step step, int priority, int order) {}
    private record Review(UUID attempt, Instant dueAt) {}
    private record Question(UUID id, boolean fresh) {}

    private final JdbcTemplate jdbc;
    private final WorkspaceAccess workspaces;
    private final CurriculumService curriculum;
    private final JsonCodec json;
    private final LearningRoute routes;
    private final Clock clock;

    public PersonalLearningPath(JdbcTemplate jdbc, WorkspaceAccess workspaces, CurriculumService curriculum, JsonCodec json,
                                LearningRoute routes, Clock clock) {
        this.jdbc = jdbc;
        this.workspaces = workspaces;
        this.curriculum = curriculum;
        this.json = json;
        this.routes = routes;
        this.clock = clock;
    }

    @Override public Set<String> enabledCapabilities() { return Set.of("LEARNING_PATH"); }

    @Override
    @Transactional(readOnly = true)
    public Signal forLesson(UUID owner, UUID workspace, UUID concept) {
        var step = get(owner,workspace).steps().stream().filter(s -> s.conceptId().equals(concept))
            .findFirst().orElseThrow(DomainException::missing);
        return new Signal(step.due(), "REPAIR".equals(step.action()), step.exerciseId()!=null,
            !step.missingPrerequisiteIds().isEmpty(),step.gradedAttempts(),step.independentCorrectFamilies(),step.destination());
    }

    @Transactional(readOnly = true)
    public Path get(UUID owner, UUID workspace) {
        var owned = workspaces.requireOwned(owner, workspace);
        var settings = routes.read(owned);
        UUID release = owned.releaseId();
        curriculum.requirePublished(release);
        String scope = workspace.toString();
        List<Topic> topics = jdbc.query("""
            SELECT c.id, c.code, rc.title, rc.prerequisite_ids FROM release_concept rc
            JOIN concept c ON c.id=rc.concept_id WHERE rc.release_id=? ORDER BY c.code
            """, (rs, n) -> new Topic(UUID.fromString(rs.getString(1)), rs.getString(2), rs.getString(3),
                List.of(json.read(json.write(json.tree(rs.getObject(4))), UUID[].class))), release.toString());
        Set<String> read = new HashSet<>(jdbc.queryForList("""
            SELECT DISTINCT concept_id FROM workspace_reading WHERE workspace_id=? AND event_type='READ_COMPLETED'
            """, String.class, scope));
        List<String> goals = jdbc.queryForList("""
            SELECT goal_text FROM learning_goal WHERE workspace_id=? AND origin_kind='LEARNER' AND status='ACTIVE' ORDER BY created_at DESC,id LIMIT 20
            """, String.class, scope);
        // A learner can ask for the next activity immediately after grading. Read the latest
        // attempt and first independent successes in one statement, even before the outbox runs.
        // The grader records hints and prior exposure to a family in hint_level at submission.
        Map<UUID,Last> recent = new HashMap<>();
        Map<UUID,Map<String,Instant>> successes = new HashMap<>();
        jdbc.query("""
            SELECT concept_id,id,score,maximum,hint_level,graded_count,review_status,position_id,family_id,created_at FROM (
              SELECT ec.concept_id,a.id,a.score,a.maximum,a.hint_level,e.family_id,a.created_at,
                ROW_NUMBER() OVER (PARTITION BY ec.concept_id ORDER BY a.created_at DESC,a.id DESC) AS position_id,
                COUNT(*) OVER (PARTITION BY ec.concept_id) AS graded_count,r.status AS review_status
              FROM workspace_attempt wa JOIN exercise_attempt a ON a.id=wa.attempt_id
              JOIN exercise e ON e.id=a.exercise_id AND e.revision=a.exercise_revision
              JOIN exercise_concept ec ON ec.exercise_id=e.id AND ec.exercise_revision=e.revision
              LEFT JOIN review_item r ON r.user_id=a.user_id AND r.origin_attempt_id=a.id AND r.concept_id=ec.concept_id
              WHERE wa.workspace_id=? AND a.user_id=? AND a.release_id=? AND a.status='GRADED'
            ) attempts WHERE position_id=1 OR (hint_level=0 AND score=maximum)
            """, rs -> {
                UUID concept=UUID.fromString(rs.getString("concept_id"));
                boolean correct=rs.getBigDecimal("score").compareTo(rs.getBigDecimal("maximum"))==0;
                boolean assisted=rs.getInt("hint_level")>0;
                if (rs.getLong("position_id")==1) {
                    recent.put(concept, new Last(UUID.fromString(rs.getString("id")), correct, assisted,
                        rs.getLong("graded_count"),rs.getString("review_status")));
                }
                if (correct && !assisted) {
                    successes.computeIfAbsent(concept, ignored -> new HashMap<>()).merge(
                        rs.getString("family_id"), rs.getTimestamp("created_at").toInstant(),
                        (first, other) -> first.isBefore(other) ? first : other);
                }
            }, scope, owner.toString(), release.toString());
        Map<UUID,Review> pending = new HashMap<>();
        jdbc.query("""
            SELECT r.concept_id,r.origin_attempt_id,r.due_at,e.family_id,a.created_at FROM review_item r
            JOIN workspace_attempt wa ON wa.attempt_id=r.origin_attempt_id
            JOIN exercise_attempt a ON a.id=wa.attempt_id AND a.user_id=r.user_id
            JOIN exercise e ON e.id=a.exercise_id AND e.revision=a.exercise_revision
            WHERE wa.workspace_id=? AND r.user_id=? AND a.release_id=? AND r.status='PENDING'
            ORDER BY r.due_at,r.id
            """, rs -> {
                UUID concept=UUID.fromString(rs.getString("concept_id"));
                String family=rs.getString("family_id");
                Instant occurred=rs.getTimestamp("created_at").toInstant();
                // Mirror LearningEvidenceProjection's strictly-later, different-family rule.
                // This read must not dismiss a review or expose another workspace's results.
                boolean corrected=successes.getOrDefault(concept,Map.of()).entrySet().stream()
                    .anyMatch(win -> !family.equals(win.getKey()) && win.getValue().isAfter(occurred));
                if (!corrected) pending.putIfAbsent(concept,new Review(
                    UUID.fromString(rs.getString("origin_attempt_id")),rs.getTimestamp("due_at").toInstant()));
            }, scope, owner.toString(),release.toString());
        // The grader treats hints and retries across the account as assistance. Never promise a
        // fresh sample for a family already exposed elsewhere. No private attempt crosses scopes.
        Map<UUID,Question> nextExercise = new HashMap<>();
        jdbc.query("""
            SELECT ec.concept_id,e.id,seen.family_id FROM release_exercise re
            JOIN exercise e ON e.id=re.exercise_id AND e.revision=re.exercise_revision
            JOIN exercise_concept ec ON ec.exercise_id=e.id AND ec.exercise_revision=e.revision
            LEFT JOIN (SELECT ex.family_id FROM exercise_attempt a
              JOIN exercise ex ON ex.id=a.exercise_id AND ex.revision=a.exercise_revision
              WHERE a.user_id=? AND a.status IN ('PENDING','GRADING','GRADED')
              UNION SELECT ex.family_id FROM exercise_hint_receipt h
              JOIN exercise ex ON ex.id=h.exercise_id AND ex.revision=h.exercise_revision
              WHERE h.user_id=?) seen ON seen.family_id=e.family_id
            WHERE re.release_id=? AND e.status='REVIEWED'
            ORDER BY CASE WHEN seen.family_id IS NULL THEN 0 ELSE 1 END,e.difficulty,e.id
            """, rs -> { nextExercise.putIfAbsent(UUID.fromString(rs.getString(1)),
                new Question(UUID.fromString(rs.getString(2)),rs.getString(3)==null)); },
            owner.toString(),owner.toString(),release.toString());

        var targets = new LinkedHashSet<>(settings.targetIds());
        if (targets.isEmpty()) for (String goal : goals)
            for (Topic topic : topics) if (matches(goal, topic)) targets.add(topic.id());
        Map<UUID,Topic> byId = new HashMap<>();
        topics.forEach(topic -> byId.put(topic.id(), topic));
        Map<UUID,Integer> rank = new HashMap<>();
        int index = 0;
        for (UUID target : targets) {
            ArrayDeque<UUID> queue = new ArrayDeque<>(List.of(target));
            while (!queue.isEmpty()) {
                UUID id = queue.remove();
                if (rank.putIfAbsent(id,index)!=null) continue;
                Topic t = byId.get(id);
                if (t!=null) queue.addAll(t.prerequisites());
            }
            index++;
        }
        // An explicit second goal can also be an ancestor of the first. Respect the learner's order
        // when diagnosing or applying rather than letting a shared ancestor take both positions.
        if (settings.mode().equals("DIAGNOSE") || settings.mode().equals("APPLY")) {
            index=0;
            for (UUID target : targets) rank.put(target,index++);
        }
        Instant now = clock.instant();
        List<Ranked> ordered = new ArrayList<>();
        for (Topic topic : topics) {
            UUID id = topic.id();
            Last last = recent.get(id);
            boolean completed = read.contains(id.toString());
            long samples = successes.getOrDefault(id,Map.of()).size();
            Question question = nextExercise.get(id);
            UUID exercise = question == null ? null : question.id();
            boolean fresh = question != null && question.fresh();
            Review review = pending.get(id);
            UUID origin = review == null ? null : review.attempt();
            Instant dueAt = review == null ? null : review.dueAt();
            boolean due = dueAt != null && !dueAt.isAfter(now);
            List<UUID> missing = topic.prerequisites().stream().filter(parent ->
                !read.contains(parent.toString()) && !successes.containsKey(parent)).toList();
            boolean ready = missing.isEmpty();
            boolean target = targets.contains(id);
            String focus = target ? "TARGET" : rank.containsKey(id) ? "FOUNDATION" : "OTHER";
            String action, reason, destination;
            int priority;
            if (exercise != null && (origin != null || last != null && last.reviewStatus()==null && (!last.passed() || last.assisted()))) {
                action = "REPAIR";
                if (origin == null) origin = last.id();
                destination = fresh ? "practice" : "review";
                reason = (due ? "已到复习时间。" : review != null ? "有一道错题待订正。" :
                    last.passed() ? "上次作答有提示或已看过反馈。" : "上次作答未通过。")
                    + (fresh ? "换一道新题检验判断。" : "本节暂无新题。可复盘错因或在实验中改写例子。");
                // No independent variant left: keep the repair visible without blocking all new work.
                priority = !fresh && last!=null && last.count()>1 ? 7 : due ? 0 : 1;
            } else if (settings.mode().equals("DIAGNOSE") && fresh && last == null &&
                    (target || targets.isEmpty() && ready)) {
                action = "PRACTICE"; destination = "practice"; priority = 2;
                reason = "先做一道没见过的题，再根据判分决定要补哪一节。";
            } else if (settings.mode().equals("APPLY") && (target || targets.isEmpty() && ready) && last == null && !completed) {
                action = "READ"; destination = "lab"; priority = 2;
                reason = "先在实验里预测并修改代码，随后回到本节练习验证。";
            } else if (settings.mode().equals("REVIEW") && fresh && last != null) {
                action = "PRACTICE"; destination = "practice"; priority = 2;
                reason = "这节已有作答记录。先不看原例，用新题回忆并检验规则。";
            } else if (exercise != null && completed && last == null) {
                action = "PRACTICE"; destination = "practice"; priority = 3;
                reason = fresh ? "本节已读。试着独立判断一道新题。" : "本节已读，可用做过的题巩固。";
            } else if (last == null && !completed) {
                action = "READ"; destination = "read"; priority = ready ? 4 : 6;
                reason = !ready ? "还有前置内容可补。也可以直接进入本节。" :
                    target ? "可以开始你的目标章节。" : rank.containsKey(id) ? "从这里补足目标章节需要的基础。" : "可以从本节的例子开始。";
            } else {
                action = "REVISIT"; priority = 8;
                destination = settings.mode().equals("APPLY") ? "workshop" : "review";
                reason = samples > 0 ? "已有独立答对的记录。试着解释边界，或把做法整理成作品。" :
                    last != null ? "回看作答记录，检查哪些判断还需要练习。" : "这节没有配套练习，可复盘或继续学习。";
            }
            // A chosen strand outranks unrelated ordinary reading, never a due independent repair.
            if (!targets.isEmpty() && !rank.containsKey(id) && priority >= 2 && priority < 7) priority += 4;
            ordered.add(new Ranked(new Step(id,topic.code(),topic.title(),action,reason,origin,exercise,completed,
                last == null ? 0 : last.count(),samples,fresh,focus,missing,dueAt,due,destination),
                priority,rank.getOrDefault(id,Integer.MAX_VALUE)));
        }
        ordered.sort(Comparator.comparingInt(Ranked::priority)
            .thenComparing(item -> item.step().reviewDueAt(),Comparator.nullsLast(Comparator.naturalOrder()))
            .thenComparingInt(Ranked::order)
            .thenComparing(item -> item.step().code()));
        return new Path(workspace,release,ordered.stream().map(Ranked::step).toList(),"workspace-evidence-v2",settings);
    }

    private static boolean matches(String goal, Topic topic) {
        String normalized = goal.toLowerCase(Locale.ROOT);
        return normalized.contains(topic.title().toLowerCase(Locale.ROOT))
            || java.util.regex.Pattern.compile("(?i)(?<![a-z0-9])" + java.util.regex.Pattern.quote(topic.code())
                + "(?![a-z0-9])").matcher(goal).find();
    }
}
