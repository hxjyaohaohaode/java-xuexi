package io.typeforge;

import io.typeforge.artifacts.AssetService;
import io.typeforge.artifacts.ArtifactService;
import io.typeforge.artifacts.MaterialService;
import io.typeforge.curriculum.CurriculumService;
import io.typeforge.identity.IdentityService;
import io.typeforge.learning.PersonalCourseware;
import io.typeforge.shared.DomainException;
import io.typeforge.workspace.WorkspaceService;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ActiveProfiles({"test","demo"})
class OpenMaicExperienceTest {
    @Autowired IdentityService users;
    @Autowired WorkspaceService workspaces;
    @Autowired CurriculumService course;
    @Autowired PersonalCourseware lessons;
    @Autowired MaterialService materials;
    @Autowired ArtifactService artifacts;
    @Autowired AssetService assets;
    @Autowired JdbcTemplate jdbc;
    @Autowired io.typeforge.shared.JsonCodec json;
    @Autowired MockMvc mvc;
    @Autowired io.typeforge.operations.DemoContentInitializer demo;
    @Autowired org.springframework.transaction.support.TransactionTemplate transactions;
    @DynamicPropertySource static void database(DynamicPropertyRegistry properties) {
        PrivateModuleDatabaseFixture.configure(properties,"openmaic-experience");
    }
    @BeforeAll void engine() {PrivateModuleDatabaseFixture.prove(jdbc,json,getClass().getSimpleName());}
    private String key(){return UUID.randomUUID().toString();}
    private UUID owner(){return users.register("maic-"+key(),"test-password-strong-123").userId();}
    private UUID room(UUID owner){return workspaces.create(owner,course.activeRelease(),"体验课堂","ON_DEMAND",key()).id();}
    @Test void demoRestartRecoversAMissingPointerAndPreservesAnExistingReleaseChoice() {
        transactions.executeWithoutResult(status->{
            jdbc.queryForObject("SELECT singleton_id FROM content_workbench_lock WHERE singleton_id=1 FOR UPDATE",Integer.class);
            jdbc.update("DELETE FROM active_release WHERE singleton_id=1");
            demo.initializeClassroomEdition();
            assertEquals(io.typeforge.operations.DemoContentInitializer.CLASSROOM_RELEASE_ID,course.activeRelease());
            jdbc.update("UPDATE active_release SET release_id=? WHERE singleton_id=1",io.typeforge.operations.DemoContentInitializer.RELEASE_ID.toString());
            demo.initializeClassroomEdition();
            assertEquals(io.typeforge.operations.DemoContentInitializer.RELEASE_ID,course.activeRelease());
            status.setRollbackOnly();
        });
    }
    @Test void documentHttpEnforcesSessionCsrfOwnershipAndVersionedMoves() throws Exception {
        String password="test-password-strong-123";
        var account=users.register("material-http-"+key(),password);
        var session=HttpSessionFixture.login(mvc,json,account.username(),password);
        UUID workspace=room(account.userId());String endpoint="/api/v1/workspaces/"+workspace+"/materials";
        byte[] bytes="Java generics source text".getBytes(StandardCharsets.UTF_8);
        var file=new MockMultipartFile("file","lesson.txt","text/plain",bytes);
        mvc.perform(multipart(endpoint).file(file).session(session).header("Idempotency-Key",key()))
            .andExpect(status().isForbidden());
        String idem=key();
        var response=mvc.perform(multipart(endpoint).file(file).session(session).with(csrf()).header("Idempotency-Key",idem))
            .andExpect(status().isCreated()).andReturn().getResponse();
        var material=json.tree(response.getContentAsString(StandardCharsets.UTF_8));
        var replay=mvc.perform(multipart(endpoint).file(file).session(session).with(csrf()).header("Idempotency-Key",idem))
            .andExpect(status().isCreated()).andReturn().getResponse();
        assertEquals(material,json.tree(replay.getContentAsString(StandardCharsets.UTF_8)));
        var other=users.register("material-other-"+key(),password);
        var otherSession=HttpSessionFixture.login(mvc,json,other.username(),password);
        mvc.perform(get(endpoint).session(otherSession)).andExpect(status().isNotFound());
        mvc.perform(get(material.path("downloadPath").asText()).session(otherSession)).andExpect(status().isNotFound());
        assertArrayEquals(bytes,mvc.perform(get(material.path("downloadPath").asText()).session(session))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        String move="/api/v1/materials/"+material.path("id").asText();
        mvc.perform(patch(move).session(session).with(csrf()).contentType("application/json")
            .content("{\"folder\":\"\",\"expectedRevision\":1}")).andExpect(status().isOk());
        mvc.perform(patch(move).session(session).with(csrf()).contentType("application/json")
            .content("{\"folder\":\"\",\"expectedRevision\":1}")).andExpect(status().isConflict());
    }
    @Test void arrangementIsImmutableIdempotentOwnerScopedAndRejectsStaleOrInventedActivities() {
        UUID owner=owner(),room=room(owner);var topic=course.concepts(course.activeRelease()).get(5);
        var first=lessons.generate(owner,room,topic.id(),null,"AUTO",key());
        var keys=new ArrayList<>(first.scenes().stream().map(PersonalCourseware.Scene::key).toList());Collections.reverse(keys);
        String idem=key();var arranged=lessons.arrange(owner,room,topic.id(),first.id(),first.revision(),keys,idem);
        assertEquals(first.revision()+1,arranged.revision());assertEquals(keys,arranged.scenes().stream().map(PersonalCourseware.Scene::key).toList());
        assertEquals(first,lessons.get(owner,room,topic.id(),first.id()));
        assertEquals(arranged,lessons.arrange(owner,room,topic.id(),first.id(),first.revision(),keys,idem));
        assertEquals(409,assertThrows(DomainException.class,()->lessons.arrange(owner,room,topic.id(),first.id(),first.revision(),keys,key())).status());
        assertEquals(400,assertThrows(DomainException.class,()->lessons.arrange(owner,room,topic.id(),arranged.id(),arranged.revision(),List.of("invented"),key())).status());
        assertEquals(404,assertThrows(DomainException.class,()->lessons.get(owner(),room,topic.id(),arranged.id())).status());
    }
    @Test void documentsRetainOriginalBytesAndFrozenTextAndRevocationInvalidatesDependentContext() {
        UUID owner=owner(),room=room(owner);materials.createFolder(owner,room,"Java 资料",key());
        byte[] bytes=("# 我的泛型笔记\nList<Integer> 与 List<Number> 的类型关系。\n"+"用于验证全文检索。".repeat(50)+"超出摘要的唯一检索词").getBytes(StandardCharsets.UTF_8);
        String idem=key();var saved=materials.upload(owner,room,"泛型笔记.md",bytes,"Java 资料",idem);
        assertEquals(saved,materials.upload(owner,room,"泛型笔记.md",bytes,"Java 资料",idem));
        assertArrayEquals(bytes,assets.download(owner,saved.assetId()).bytes());
        var version=artifacts.version(owner,saved.artifactId(),1);
        assertFalse(saved.excerpt().contains("唯一检索词"));
        assertEquals(1,materials.list(owner,room,null,100,"唯一检索词","Java 资料").items().size());
        assertTrue(materials.list(owner,room,null,100,"100%_literal",null).items().isEmpty());
        assertEquals(new String(bytes,StandardCharsets.UTF_8),version.content().path("blocks").get(0).path("text").asText());
        assertEquals(saved.assetId(),version.inputRefs().get(0).id());
        var snapshot=workspaces.createContext(owner,room,null,List.of(saved.artifactId()));
        assertEquals(saved.artifactId().toString(),materials.promptSources(owner,room,snapshot.id()).get(0).get("id").toString());
        var topic=course.concepts(course.activeRelease()).get(5);
        var brief=new PersonalCourseware.Brief("篮球球队","先预测，再比较编译结果");
        var lesson=lessons.generate(owner,room,topic.id(),snapshot.id(),"GUIDED",brief,key());
        assertEquals(brief,lesson.brief());assertNotEquals(snapshot.id(),lesson.snapshotId());
        assertEquals(snapshot,workspaces.readContext(owner,room,snapshot.id()));
        var unselected=workspaces.createContext(owner,room);
        assertTrue(materials.promptSources(owner,room,unselected.id()).isEmpty());
        var updated=lessons.generate(owner,room,topic.id(),null,"CHALLENGE",null,key(),lesson.id());
        assertEquals(saved.artifactId().toString(),materials.promptSources(owner,room,updated.snapshotId()).get(0).get("id").toString());
        assertEquals(409,assertThrows(DomainException.class,()->lessons.generate(owner,room,topic.id(),null,"GUIDED",null,key(),lesson.id())).status());
        assertEquals(400,assertThrows(DomainException.class,()->lessons.generate(owner,room,topic.id(),snapshot.id(),"AUTO",null,key(),updated.id())).status());
        assertEquals(saved.artifactId().toString(),materials.promptSources(owner,room,lesson.snapshotId()).get(0).get("id").toString());
        assertEquals(404,assertThrows(DomainException.class,()->materials.get(owner(),saved.id())).status());
        assertEquals(404,assertThrows(DomainException.class,()->workspaces.createContext(owner,room(owner),null,List.of(saved.artifactId()))).status());
        var moved=materials.move(owner,saved.id(),"",1);assertEquals(2,moved.revision());
        assertEquals(409,assertThrows(DomainException.class,()->materials.move(owner,saved.id(),"Java 资料",1)).status());
        assets.revoke(owner,saved.assetId());assertTrue(materials.list(owner,room,null,100).items().isEmpty());
        assertThrows(DomainException.class,()->materials.promptSources(owner,room,snapshot.id()));
        assertEquals("STALE",artifacts.version(owner,saved.artifactId(),1).reviewStatus());
    }
    @Test void unsupportedOrOversizedDocumentsCannotCreatePartialAssetsOrArtifacts() {
        UUID owner=owner(),room=room(owner);
        assertThrows(DomainException.class,()->materials.upload(owner,room,"code.exe",new byte[]{1,2,3},"",key()));
        assertThrows(DomainException.class,()->materials.upload(owner,room,"large.txt",new byte[1_048_577],"",key()));
        assertThrows(DomainException.class,()->materials.upload(owner,room,"invalid.pdf","not a PDF".getBytes(StandardCharsets.UTF_8),"",key()));
        assertTrue(artifacts.list(owner,room).isEmpty());assertTrue(assets.list(owner,room,null,100).items().isEmpty());
    }
}
