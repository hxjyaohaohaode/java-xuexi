package io.typeforge;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.sun.net.httpserver.HttpServer;
import io.typeforge.exercise.LearningService;
import io.typeforge.operations.DemoContentInitializer;
import io.typeforge.operations.events.EventJournal;
import io.typeforge.retrieval.LocalKnowledgeSearch;
import io.typeforge.shared.DomainException;
import io.typeforge.shared.JsonCodec;
import io.typeforge.tutor.HttpTutorModelProvider;
import io.typeforge.tutor.TutorService;
import io.typeforge.tutor.ClassroomTools.*;
import io.typeforge.tutor.TutorSettings;
import io.typeforge.tutor.TutorWorker;
import io.typeforge.workspace.WorkspaceService;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.support.TransactionTemplate;
import static org.junit.jupiter.api.Assertions.*;

/** A real loopback HTTP protocol fixture, explicitly NOT a real-provider/model-quality evaluation. */
@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:typeforge-tutor-http;MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1;DEFAULT_NULL_ORDERING=HIGH","typeforge.tutor.worker-enabled=false","typeforge.tutor.provider-url=","typeforge.tutor.api-key=","typeforge.tutor.model="})
@ActiveProfiles({"test","demo"})
@Timeout(30)
class TutorHttpProviderTest {
    private static final String KEY="explicit-loopback-protocol-fixture-key";
    @Autowired io.typeforge.curriculum.CourseCompanions course;
    @Autowired io.typeforge.shared.SchemaCatalog schemas;
    @Autowired JdbcTemplate jdbc;
    @Autowired TransactionTemplate tx;
    @Autowired WorkspaceService workspaces;
    @Autowired EventJournal events;
    @Autowired JsonCodec json;
    @Autowired Clock clock;
    @Autowired LocalKnowledgeSearch search;
    @Autowired LearningService learning;
    @Autowired TutorService defaultService;
    @Autowired io.typeforge.tutor.TutorDocumentService documents;
    @Autowired io.typeforge.artifacts.ArtifactService artifacts;
    private HttpServer server;
    private ExecutorService serverExecutor;
    private UUID owner;
    private UUID workspace;
    private UUID conversation;
    private WorkspaceService.Context snapshot;
    private final AtomicInteger calls=new AtomicInteger();
    private final AtomicInteger redirected=new AtomicInteger();
    private final AtomicReference<JsonNode> captured=new AtomicReference<>();
    private final AtomicReference<String> authorization=new AtomicReference<>();
    private final AtomicReference<Behavior> behavior=new AtomicReference<>();
    @FunctionalInterface private interface Behavior { Reply answer(JsonNode request) throws Exception; }
    private record Reply(int status,String body,Map<String,String> headers) { Reply(String body) { this(200,body,Map.of()); } }
    private record Harness(TutorSettings settings,HttpTutorModelProvider provider,TutorService service,TutorWorker worker) implements AutoCloseable {
        @Override public void close() { worker.close(); }
    }
    private static String key() { return UUID.randomUUID().toString(); }

    @BeforeEach void fixture() throws IOException {
        owner=UUID.randomUUID();
        jdbc.update("INSERT INTO app_user(id,username,password_hash,roles) VALUES(?,?,?,'[\"LEARNER\"]')",owner.toString(),"tutor-http-"+owner,"fixture-not-a-login-credential");
        workspace=workspaces.create(owner,DemoContentInitializer.RELEASE_ID,"HTTP tutor fixture","ON_DEMAND",key()).id();
        workspaces.createGoal(owner,workspace,"Understand PECS",List.of("Check the selected sources"),key());
        snapshot=workspaces.createContext(owner,workspace);
        conversation=defaultService.createConversation(owner,new TutorService.ConversationInput(workspace,DemoContentInitializer.RELEASE_ID,"Protocol fixture"),key()).id();
        server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        serverExecutor=Executors.newCachedThreadPool(task->{Thread thread=new Thread(task,"tutor-http-fixture");thread.setDaemon(true);return thread;});server.setExecutor(serverExecutor);
        behavior.set(request->new Reply(validResponse(request)));
        server.createContext("/chat/completions",exchange->{
            calls.incrementAndGet();authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            try {
                JsonNode request=json.tree(new String(exchange.getRequestBody().readAllBytes(),StandardCharsets.UTF_8));captured.set(request);
                Reply reply=behavior.get().answer(request);byte[] bytes=reply.body().getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type","application/json");reply.headers().forEach((name,value)->exchange.getResponseHeaders().set(name,value));
                exchange.sendResponseHeaders(reply.status(),bytes.length);exchange.getResponseBody().write(bytes);
            } catch(Exception ignored) { /* Client timeout/cancellation is expected in failure fixtures. */ }
            finally { exchange.close(); }
        });
        server.createContext("/credential-target",exchange->{redirected.incrementAndGet();exchange.sendResponseHeaders(204,-1);exchange.close();});
        server.start();
    }
    @AfterEach void closeFixture() {
        if(server!=null) server.stop(0);
        if(serverExecutor!=null) serverExecutor.shutdownNow();
        var rows=jdbc.queryForList("SELECT r.id,x.request_epoch FROM tutor_request r JOIN tutor_request_runtime x ON x.request_id=r.id JOIN conversation c ON c.id=r.conversation_id WHERE c.user_id=? AND r.status IN ('QUEUED','RETRIEVING','GENERATING','VALIDATING')",owner.toString());
        for(var row:rows) defaultService.cancel(owner,UUID.fromString(row.get("id").toString()),((Number)row.get("request_epoch")).longValue());
    }
    @Autowired io.typeforge.compiler.CompilationGateway compilation;
    private Harness harness(int timeout,long dailyTokens) {
        var settings=new TutorSettings("http://127.0.0.1:"+server.getAddress().getPort()+"/chat/completions",KEY,"fixture-model",timeout,256,dailyTokens,100,4,false);
        var provider=new HttpTutorModelProvider(settings,json,course,schemas);
        var service=new TutorService(jdbc,tx,workspaces,events,json,clock,settings,provider,compilation);
        return new Harness(settings,provider,service,new TutorWorker(service,search,provider,settings));
    }
    private TutorService.TutorInput input(UUID attempt) { return new TutorService.TutorInput(conversation,snapshot.id(),TutorService.Mode.MODEL,"Explain PECS 通配符",2,attempt); }
    private TutorService.TutorResult submit(Harness harness) { return harness.service().submit(owner,input(null),key()); }
    private JsonNode userContent(JsonNode request) { return json.tree(request.path("messages").get(1).path("content").asText()); }
    private String validResponse(JsonNode request) {
        String id=userContent(request).path("publishedEvidence").get(0).path("chunkId").asText();
        return wire(json.write(Map.of("answer","这是 HTTP 协议夹具的测试文本，不是真实模型能力评测。","citedChunkIds",List.of(id),"limitations","Protocol fixture only")),"stop",true);
    }
    private String wire(String answer,String finish,boolean usage) {
        var value=new java.util.LinkedHashMap<String,Object>();
        value.put("model","fixture-model-revision");value.put("choices",List.of(Map.of("finish_reason",finish,"message",Map.of("role","assistant","content",answer))));
        if(usage) value.put("usage",Map.of("prompt_tokens",17,"completion_tokens",11,"total_tokens",28));
        return json.write(value);
    }
    @ParameterizedTest @ValueSource(strings={"M01","M02","M03","M04","M05"})
    void fixedCourseCriteriaSurviveEvenAnIncorrectModelReply(String reviewId) {
        var byId=Map.of("M01","fb93217f-2134-592a-8e1a-29647da4b015",
            "M02","c8d80a01-b752-556d-955c-ea5bd996c886","M03","508edac0-1d84-5f4a-a554-6919bc0d47b2",
            "M04","49cfe0e3-6a1e-589e-b16f-ab49dee0ef30","M05","6f59ac25-274e-5090-9448-93713ac68fd2");
        UUID concept=UUID.fromString(byId.get(reviewId));
        var supplement=course.forConcept(concept);
        var reviewed=supplement.reviews().stream().filter(rule->rule.id().equals(reviewId)).findFirst().orElseThrow();
        String modelText=switch(reviewId) {
            case "M01"->"错误的协议夹具输出：List<Integer> 赋给 List<Number> 后会在写入时抛出 ArrayStoreException。";
            case "M04"->"错误的协议夹具输出：Number 变量可以直接传给 List<? super Integer>.add。";
            default->"这条夹具回答尚未验证。";
        };
        behavior.set(request->{
            var cards=userContent(request).path("publishedEvidence");
            String citation=cards.get(cards.size()-1).path("chunkId").asText();
            return new Reply(wire(json.write(Map.of("answer",modelText,"citedChunkIds",List.of(citation),
                "limitations","x".repeat(1500))),"stop",true));
        });
        try(var harness=harness(5000,1_000_000)) {
            var queued=harness.service().submit(owner,new TutorService.TutorInput(conversation,snapshot.id(),TutorService.Mode.MODEL,
                reviewed.question(),2,null),key());
            var ticket=harness.service().claimNext();assertEquals(queued.id(),ticket.id());
            var admitted=new java.util.ArrayList<>(search.search(ticket.releaseId(),reviewed.question(),concept,1).items());
            assertEquals(1,admitted.size());
            var anchor=admitted.get(0);
            // The model can skip the pertinent card when listing its own citations.
            var other=search.search(ticket.releaseId(),"Java 泛型 通配符 List Number PECS",null,4).items().stream()
                .filter(card->!concept.equals(card.conceptId())).findFirst().orElseThrow();
            admitted.add(other);
            var prompt=harness.service().prepare(ticket,admitted);
            byte[] data=harness.provider().body(prompt);
            harness.service().markDispatched(ticket);
            harness.service().accept(ticket,harness.provider().send(prompt,data));
            var transmitted=userContent(captured.get()).path("courseReviewGuidance");
            var rule=java.util.stream.StreamSupport.stream(transmitted.spliterator(),false)
                .filter(item->item.path("reviewId").asText().equals(reviewId)).findFirst().orElseThrow();
            assertEquals(concept.toString(),rule.path("conceptId").asText());
            assertEquals(supplement.version(),rule.path("supplementVersion").asText());
            assertEquals(anchor.releaseId().toString(),rule.path("releaseId").asText());
            assertEquals(anchor.revision(),rule.path("revision").asInt());
            assertEquals(anchor.contentHash(),rule.path("contentHash").asText());
            assertEquals(reviewed.criterion(),rule.path("criterion").asText());
            var result=harness.service().get(owner,queued.id());
            assertEquals(modelText,result.answer());assertTrue(result.limitations().startsWith("课程已审订的核对依据"));
            assertTrue(result.limitations().contains(reviewed.criterion()));
            if(reviewed.correction()!=null) assertTrue(result.limitations().contains(reviewed.correction()));
            assertTrue(result.limitations().length()<=2000);
            assertEquals(anchor,result.evidenceRefs().stream().filter(e->e.chunkId().equals(anchor.chunkId())).findFirst().orElseThrow());
            assertEquals(result.limitations(),jdbc.queryForObject("SELECT limitations FROM tutor_message WHERE request_id=?",String.class,queued.id().toString()));
            assertEquals(1,jdbc.queryForObject("SELECT COUNT(*) FROM message_citation c JOIN tutor_message m ON m.id=c.message_id WHERE m.request_id=?",Integer.class,queued.id().toString()));
        }
    }
    @Test void numericContradictionDoesNotBecomeTheLessonOrTheSavedDocument() {
        String question = "PECS 中为什么 List<? extends Number> 可以读出 Number，却不能安全写入 Integer？";
        String contradictory = "Integer 是 Number 的子类。不能写入，因为 Integer 不是 Number 的子类。";
        behavior.set(request -> {
            String id = userContent(request).at("/publishedEvidence/0/chunkId").asText();
            return new Reply(wire(json.write(Map.of("answer", contradictory, "citedChunkIds", List.of(id),
                "limitations", "provider note")), "stop", true));
        });
        try (var harness = harness(5000, 1_000_000)) {
            var service = harness.service();
            var request = service.submit(owner, new TutorService.TutorInput(conversation, snapshot.id(),
                TutorService.Mode.MODEL, question, 3, null), key());
            var ticket = service.claimNext();
            UUID concept = UUID.fromString("508edac0-1d84-5f4a-a554-6919bc0d47b2");
            var prompt = service.prepare(ticket, search.search(ticket.releaseId(), question, concept, 1).items());
            byte[] payload = harness.provider().body(prompt);
            service.markDispatched(ticket);
            service.accept(ticket, harness.provider().send(prompt, payload));
            var corrected = service.get(owner, request.id());
            assertTrue(corrected.answer().contains("Integer 是 Number 的子类"));
            assertTrue(corrected.answer().contains("List<Double>"));
            assertTrue(corrected.answer().contains("编译不通过"));
            assertTrue(corrected.limitations().contains("已用课程反例替换"));
            assertEquals(28L, corrected.usage().usedTokens().longValue());
            assertEquals(contradictory, jdbc.queryForObject("SELECT answer FROM tutor_message WHERE request_id=?",
                String.class, request.id().toString()));
            var doc = documents.create(owner, request.id(), "上界通配符", key());
            var content = artifacts.version(owner, doc.artifactId(), doc.revision()).content().toString();
            assertTrue(content.contains("List<Double>"));
            assertFalse(content.contains("Integer 不是 Number 的子类"));
        }
    }

    @Test void depthBudgetIsOnTheWireAndProviderCanReturnMoreThanOneThousandTokens() {
        var settings=new TutorSettings("http://127.0.0.1:"+server.getAddress().getPort()+"/chat/completions",KEY,
            "fixture-model",5000,8192,1_000_000,100,4,false);
        var provider=new HttpTutorModelProvider(settings,json,course,schemas);
        var service=new TutorService(jdbc,tx,workspaces,events,json,clock,settings,provider,compilation);
        String longAnswer="编译时先比较类型实参，再检查读写表达式。".repeat(95);
        behavior.set(request->{
            String id=userContent(request).at("/publishedEvidence/0/chunkId").asText();
            var result=(ObjectNode)json.tree(wire(json.write(Map.of("answer",longAnswer,
                "citedChunkIds",List.of(id),"limitations","Protocol fixture only")),"stop",true));
            result.putObject("usage").put("prompt_tokens",120).put("completion_tokens",1400).put("total_tokens",1520);
            return new Reply(json.write(result));
        });
        var worker=new TutorWorker(service,search,provider,settings);
        try {
            var item=service.submit(owner,new TutorService.TutorInput(conversation,snapshot.id(),TutorService.Mode.MODEL,
                "请用具体例子深入解释 Java PECS 的编译约束。",4,null),key());
            assertTrue(worker.runOne());var done=service.get(owner,item.id());
            assertEquals("COMPLETED",done.status());assertEquals(longAnswer,done.answer());
            assertEquals(6144,captured.get().path("max_tokens").asInt());assertEquals(1520,done.usage().usedTokens());
            var metrics=json.tree(jdbc.queryForObject("SELECT usage_metrics FROM tutor_request WHERE id=?",String.class,item.id().toString()));
            assertEquals(1400,metrics.path("completionTokens").asLong());assertEquals("stop",metrics.path("finishReason").asText());

            var hint=service.submit(owner,new TutorService.TutorInput(conversation,snapshot.id(),TutorService.Mode.MODEL,
                "只给一个 PECS 提示。",1,null),key());
            assertTrue(worker.runOne());var failed=service.get(owner,hint.id());
            assertEquals(768,captured.get().path("max_tokens").asInt());
            assertEquals("TUTOR_USAGE_INVALID",failed.errorCode());assertEquals("UNKNOWN",failed.usage().billingState());
            assertEquals(2,calls.get());
        } finally { worker.close(); }
    }

    @Test void selectedProgrammingAttemptContributesOnlyItsMatchingPublicCompilerObservation() {
        UUID attempt=UUID.randomUUID(),job=UUID.randomUUID(),exercise=UUID.randomUUID();
        String code="class Main { void demo() { java.util.List<Integer> values = java.util.List.of(1); } }";
        jdbc.update("INSERT INTO exercise(id,revision,family_id,kind,difficulty,prompt,answer_spec,rubric_version,status,author_id) VALUES(?,1,?,'FILL',1,?,'{}','v1','REVIEWED',?)",
            exercise.toString(),UUID.randomUUID().toString(),"解释该提交中 values 的静态类型",owner.toString());
        jdbc.update("INSERT INTO release_exercise(release_id,exercise_id,exercise_revision) VALUES(?,?,1)",
            DemoContentInitializer.RELEASE_ID.toString(),exercise.toString());
        jdbc.update("INSERT INTO exercise_attempt(id,user_id,release_id,exercise_id,exercise_revision,answer,status,hint_level,score,maximum,grader_version,feedback) VALUES(?,?,?,?,1,?,'GRADED',1,0,100,'v1','{}')",
            attempt.toString(),owner.toString(),DemoContentInitializer.RELEASE_ID.toString(),exercise.toString(),json.write(Map.of("kind","CODE","source",code)));
        jdbc.update("INSERT INTO workspace_attempt(workspace_id,attempt_id) VALUES(?,?)",workspace.toString(),attempt.toString());
        var result=Map.of("diagnostics",List.of(Map.of("code","compiler.err.type.found.req","line",1,"column",65,
            "severity","ERROR","message","PUBLIC_DIAGNOSTIC")),"checks",List.of(Map.of("id","PRIVATE_CHECK")));
        jdbc.update("INSERT INTO compile_job(id,user_id,release_id,attempt_id,mode,source_code,source_hash,status,result) VALUES(?,?,?,?,'COMPILE_ONLY',?,?,'COMPILE_ERROR',?)",
            job.toString(),owner.toString(),DemoContentInitializer.RELEASE_ID.toString(),attempt.toString(),code,json.sha256(code),json.write(result));
        jdbc.update("INSERT INTO workspace_compile(job_id,workspace_id,request_json,request_hash,worker_fingerprint) VALUES(?,?,?,?,?)",
            job.toString(),workspace.toString(),json.write(List.of("PRIVATE_GRADING_SOURCE")),json.sha256("checks"),json.sha256("fixture"));
        snapshot=workspaces.createContext(owner,workspace);
        try(var harness=harness(5000,1_000_000)) {
            var req=harness.service().submit(owner,input(attempt),key());assertTrue(harness.worker().runOne());
            assertEquals("COMPLETED",harness.service().get(owner,req.id()).status());
            String sent=userContent(captured.get()).path("learnerContext").toString();
            assertTrue(sent.contains("PUBLIC_DIAGNOSTIC"));assertTrue(sent.contains(json.sha256(code)));assertTrue(sent.contains("COMPILE_ONLY"));
            assertTrue(sent.contains("静态类型"));assertFalse(sent.contains("PRIVATE_CHECK"));assertFalse(sent.contains("PRIVATE_GRADING_SOURCE"));
            jdbc.update("UPDATE compile_job SET source_hash=? WHERE id=?",json.sha256("other submission"),job.toString());
            harness.service().submit(owner,input(attempt),key());assertTrue(harness.worker().runOne());
            assertFalse(userContent(captured.get()).path("learnerContext").toString().contains("compileObservation"));
        }
    }

    @Test void personalizedReviewSelectsAnActivityWhoseClaimsComeFromTheFrozenCase() {
        var evidence=search.search(DemoContentInitializer.RELEASE_ID,"Java PECS",null,1).items();
        UUID sourceId=UUID.randomUUID();
        var ref=new io.typeforge.workspace.WorkspaceContextStore.Reference("ARTIFACT",sourceId,1,json.sha256("draft"));
        var input=Map.<String,Object>of("kind","REVIEWED_APPLICATION","scenario","篮球队名单",
            "modeling","Guard 与 Center 均继承 Player。","prediction","List<Player> team = guards;",
            "rationale","编译器拒绝将 List<Guard> 赋给 List<Player>。","transfer","讨论球队轮换后的读取权限。");
        var handoffs=List.of(new io.typeforge.tutor.StudyContextJournal.Incoming("expert-0",ref,"这份原稿的自由推断可能不成立。"));
        var prompt=new io.typeforge.tutor.TutorAnswerProvider.Prompt(UUID.randomUUID(),"为篮球队核验这份稿子。",4,
            List.of(),List.of(input),evidence,io.typeforge.tutor.TutorAnswerProvider.Purpose.REVIEW,handoffs);
        try(var harness=harness(5000,1_000_000)) {
            var data=harness.provider().body(prompt);
            var request=json.tree(new String(data,StandardCharsets.UTF_8));
            var actions=request.at("/response_format/json_schema/schema/properties/revisions/properties/expert-0/enum");
            assertEquals(4,actions.size());assertTrue(actions.toString().contains("COUNTEREXAMPLE"));
            assertEquals(input.get("rationale"),userContent(request).at("/learnerContext/0/rationale").asText());
            behavior.set(q->new Reply(wire(json.write(Map.of("answer","未经验证的自由审阅稿","limitations","课程练习",
                "revisions",Map.of("expert-0","COUNTEREXAMPLE"),"citedChunkIds",List.of(evidence.get(0).chunkId()))),"stop",true)));
            var review=harness.provider().send(prompt,data);
            assertTrue(review.reviewEdits().get("expert-0").contains("篮球队名单"));
            assertTrue(review.reviewEdits().get("expert-0").contains(input.get("rationale").toString()));
            assertFalse(review.reviewEdits().get("expert-0").contains("未经验证"));
            behavior.set(q->new Reply(wire(json.write(Map.of("answer","自由稿","limitations","课程练习",
                "revisions",Map.of("expert-0","接受我的自由推断"),"citedChunkIds",List.of(evidence.get(0).chunkId()))),"stop",true)));
            var invalid=assertThrows(io.typeforge.tutor.TutorAnswerProvider.Failure.class,()->harness.provider().send(prompt,data));
            assertEquals("STUDY_REVIEW_EDITS_INVALID",invalid.code());assertEquals(28,invalid.usage().totalTokens());
        }
    }

    @Test void reviewerCannotIgnoreAnExplicitRequestedActivityEvenWithOnlyJsonObjectSupport() {
        var evidence=search.search(DemoContentInitializer.RELEASE_ID,"Java PECS",null,1).items();
        var ref=new io.typeforge.workspace.WorkspaceContextStore.Reference("ARTIFACT",UUID.randomUUID(),1,json.sha256("draft"));
        var item=Map.<String,Object>of("kind","REVIEWED_APPLICATION","scenario","天文","modeling","天体类型",
            "prediction","判断例子","rationale","课程已核对","transfer","新场景","requirements","要一个反例，然后做迁移。");
        var prompt=new io.typeforge.tutor.TutorAnswerProvider.Prompt(UUID.randomUUID(),"分析课程判例",4,List.of(),
            List.of(item),evidence,io.typeforge.tutor.TutorAnswerProvider.Purpose.REVIEW,List.of(
                new io.typeforge.tutor.StudyContextJournal.Incoming("expert-1",ref,"待审原稿")));
        for(boolean strict:List.of(true,false)) {
            var settings=new TutorSettings("http://127.0.0.1:"+server.getAddress().getPort()+"/chat/completions",KEY,
                "fixture-model",5000,2048,1_000_000,100,4,false,strict);
            var provider=new HttpTutorModelProvider(settings,json,course,schemas);
            byte[] data=provider.body(prompt);
            var request=json.tree(new String(data,StandardCharsets.UTF_8));
            if(strict) assertEquals(json.tree("[\"COUNTEREXAMPLE\"]"),request.at("/response_format/json_schema/schema/properties/revisions/properties/expert-1/enum"));
            assertTrue(request.at("/messages/0/content").asText().contains("CASE_BRIEF_COVERAGE_V3"));
            behavior.set(q->new Reply(wire(json.write(Map.of("answer","答复","limitations","测试",
                "revisions",Map.of("expert-1","TRACE_TYPES"),"citedChunkIds",List.of(evidence.get(0).chunkId()))),"stop",true)));
            var failure=assertThrows(io.typeforge.tutor.TutorAnswerProvider.Failure.class,()->provider.send(prompt,data));
            assertEquals("STUDY_REVIEW_EDITS_INVALID",failure.code());assertEquals(28,failure.usage().totalTokens());
        }
    }

    @Test void contextWindowShrinksOptionalExcerptsAndRetainsRequiredLearnerQuestion() {
        var settings=new TutorSettings("http://127.0.0.1:"+server.getAddress().getPort()+"/chat/completions",KEY,
            "fixture-model",5000,8192,1_000_000,100,4,false,true,4800,768,1536,6144,8192);
        var provider=new HttpTutorModelProvider(settings,json,course,schemas);
        var evidence=search.search(DemoContentInitializer.RELEASE_ID,"Java PECS",null,1).items();
        String goal="用摄影馆的底片解释 PECS，最后提供迁移练习。";
        var prompt=new io.typeforge.tutor.TutorAnswerProvider.Prompt(UUID.randomUUID(),goal,4,List.of(),List.of(),
            evidence,io.typeforge.tutor.TutorAnswerProvider.Purpose.EXAMPLE,List.of());
        byte[] wire=provider.body(prompt);
        var body=json.tree(new String(wire,StandardCharsets.UTF_8));
        assertEquals(goal,userContent(body).path("question").asText());
        assertTrue(body.path("max_tokens").asInt()>=64 && body.path("max_tokens").asInt()<6144);
        assertTrue(wire.length+body.path("max_tokens").asInt()+256<=4800);
        var tooLarge=new io.typeforge.tutor.TutorAnswerProvider.Prompt(UUID.randomUUID(),"核心要求".repeat(800),4,List.of(),List.of(),
            evidence,io.typeforge.tutor.TutorAnswerProvider.Purpose.EXAMPLE,List.of());
        assertEquals("TUTOR_CONTEXT_TOO_LARGE",assertThrows(io.typeforge.tutor.TutorAnswerProvider.Failure.class,()->provider.body(tooLarge)).code());
        assertEquals(0,calls.get());
    }

    @Test void personalPlannerCannotDiagnoseAMistakeWithoutAnAdmittedAttempt() {
        try(var harness=harness(5000,1_000_000)) {
            var evidence=search.search(DemoContentInitializer.RELEASE_ID,"Java 泛型 PECS",null,1).items();
            var learner=List.<Map<String,Object>>of(Map.of("kind","PERSONAL_LESSON"),Map.of("kind","GOAL","text","先看实例"));
            var prompt=new io.typeforge.tutor.TutorAnswerProvider.Prompt(UUID.randomUUID(),"本节个人讲解",1,List.of(),
                learner,evidence,io.typeforge.tutor.TutorAnswerProvider.Purpose.PLANNER,List.of());
            byte[] bytes=harness.provider().body(prompt);
            var body=json.tree(new String(bytes,StandardCharsets.UTF_8));
            assertEquals(json.tree("[\"CONCEPT\",\"EXAMPLE\"]"),body.at("/response_format/json_schema/schema/properties/sections/items/properties/role/enum"));
            assertEquals("先看实例",userContent(body).at("/learnerContext/0/learningGoal").asText());
            behavior.set(request->new Reply(wire(json.write(Map.of("strategy","concept-first","sections",List.of(Map.of(
                "role","REPAIR","title","修正已犯的错","focus","复练")),"citedChunkIds",List.of(evidence.get(0).chunkId()))),"stop",true)));
            var failure=assertThrows(io.typeforge.tutor.TutorAnswerProvider.Failure.class,()->harness.provider().send(prompt,bytes));
            assertEquals("STUDY_PLAN_LACKS_REPAIR_EVIDENCE",failure.code());
            assertEquals(28,failure.usage().totalTokens());
        }
    }

    @Test void slowConfiguredProviderRetainsBoundedLeaseDeadlineAndUnknownDispatchFence() {
        assertThrows(IllegalArgumentException.class,()->harness(300001,1_000_000));
        try(var harness=harness(180000,1_000_000)) {
            Instant start=clock.instant();
            var request=submit(harness);
            var deadline=jdbc.queryForObject("SELECT deadline_at FROM tutor_request_runtime WHERE request_id=?",
                Timestamp.class,request.id().toString()).toInstant();
            assertTrue(deadline.isAfter(start.plusSeconds(239)) && deadline.isBefore(clock.instant().plusSeconds(241)));
            var ticket=harness.service().claimNext();
            assertTrue(ticket.leaseUntil().isAfter(start.plusSeconds(194)) && ticket.leaseUntil().isBefore(deadline));
            harness.service().prepare(ticket,search.search(ticket.releaseId(),"Java 泛型 PECS",null,1).items());
            harness.service().markDispatched(ticket);
            var cancelled=harness.service().cancel(owner,request.id(),ticket.epoch());
            assertEquals("UNKNOWN",cancelled.usage().billingState());
            assertTrue(cancelled.usage().reservedTokens()>0);
            assertNull(harness.service().claimNext());
        }
    }

    @ParameterizedTest @ValueSource(strings={"native","schema","extra","wrong","secret","multiple","malformed","invalidCitation","html","echo","metadata","outsideSet"})
    void functionToolsAreScopedAndFailuresRetainKnownUsage(String variant) {
        boolean nativeCall=!"schema".equals(variant);
        behavior.set(request->{
            var id=userContent(request).at("/publishedEvidence/0/chunkId").asText();
            ObjectNode args=(ObjectNode)json.tree(json.write(Map.of("value","get(0)","answer","先预测返回值类型","citedChunkIds",
                List.of(variant.equals("invalidCitation")?key():id))));
            if(variant.equals("extra")) args.put("execute",true);
            if(variant.equals("echo")) args.put("answer","{before: List<Integer>, citedChunkIds: "+id+"}");
            if(variant.equals("metadata")) args.put("value","get(0) /* citedChunkIds: "+id+" */");
            if(variant.equals("outsideSet")) args.put("value","x.get(0);");
            if(variant.equals("secret")) args.put("value",KEY);
            if(variant.equals("html")) args.put("value","<script>bad</script>");
            if(!nativeCall) return new Reply(wire(json.write(args),"stop",true));
            var call=Map.of("type","function","id","call_example","function",Map.of(
                "name",variant.equals("wrong")?"draft_learning_preference":"complete_java_selection",
                "arguments",variant.equals("malformed")?"{":json.write(args)));
            var root=(ObjectNode)json.tree(wire("","tool_calls",true));
            var msg=(ObjectNode)root.at("/choices/0/message");
            msg.set("tool_calls",json.tree(json.write(variant.equals("multiple")?List.of(call,call):List.of(call))));
            return new Reply(json.write(root));
        });
        try(var harness=harness(5000,1_000_000)) {
            harness.provider().configureFunctions(nativeCall);
            UUID concept=UUID.fromString(jdbc.queryForObject("SELECT id FROM concept WHERE code='G12'",String.class));
            var focus=new Focus(concept,"lab",Intent.COMPLETE_JAVA,false,new Editor("List<Integer> x=List.of(1);x.","",";"));
            var req=harness.service().submit(owner,new TutorService.TutorInput(conversation,snapshot.id(),TutorService.Mode.MODEL,"补全",2,null,focus),key());
            assertTrue(harness.worker().runOne());
            var done=harness.service().get(owner,req.id());
            assertEquals(1,calls.get());
            assertEquals(28L,done.usage().usedTokens());
            var body=captured.get();
            assertFalse(userContent(body).has("learnerContext"));
            assertFalse(userContent(body).has("recentUserQuestions"));
            assertTrue(userContent(body).at("/editor/before").asText().endsWith("x."));
            assertEquals(nativeCall,body.has("tools"));
            if(nativeCall) {
                assertEquals(1,body.path("tools").size());
                assertFalse(body.path("parallel_tool_calls").asBoolean(true));
                assertEquals("complete_java_selection",body.at("/tool_choice/function/name").asText());
            } else assertEquals("json_schema",body.at("/response_format/type").asText());
            if(variant.equals("native") || variant.equals("schema") || variant.equals("echo")) {
                assertEquals("COMPLETED",done.status(),done.errorCode());
                assertEquals(nativeCall?Origin.MODEL_FUNCTION:Origin.MODEL_STRUCTURED,done.proposal().origin());
                assertEquals("get(0)",done.proposal().value());
                if(variant.equals("echo")) {
                    assertTrue(done.answer().contains("模型说明未通过格式检查"));
                    var saved=documents.create(owner,req.id(),"验证工具草稿",key());
                    String draft=artifacts.version(owner,saved.artifactId(),saved.revision()).content().toString();
                    assertFalse(draft.contains("citedChunkIds"));
                    assertTrue(draft.contains("get(0)"));
                }
            } else {
                assertEquals("FAILED",done.status());
                assertNull(done.proposal());assertNull(done.answer());
            }
        }
    }

    @ParameterizedTest
    @ValueSource(strings={"reviewWrite","otherReceiver","missingImport","ownImports","focusedGuide","diagnosis"})
    void classroomChecksTheVisibleCodeAndTheChosenHintLevel(String variant) {
        boolean guide=variant.equals("focusedGuide") || variant.equals("diagnosis");
        boolean program=variant.equals("missingImport") || variant.equals("ownImports");
        String raw="class Main { public static void main(String[] args) { List<Integer> x=List.of(1); } }";
        String solution=variant.equals("ownImports")?"import java.util.*;\n"+raw:raw;
        behavior.set(request->{
            var id=userContent(request).at("/publishedEvidence/0/chunkId").asText();
            var args=new java.util.LinkedHashMap<String,Object>();
            args.put("answer",program?raw:"先检查实际类型。");
            args.put("citedChunkIds",List.of(id));
            if(guide) args.put("limitations","检查范围为本节。");
            else args.put("value",program?solution:"检查该行。");
            return new Reply(wire(json.write(args),"stop",true));
        });
        try(var harness=harness(5000,1_000_000)) {
            UUID concept=UUID.fromString(jdbc.queryForObject("SELECT id FROM concept WHERE code='G12'",String.class));
            var intent=guide?Intent.GUIDE:program?Intent.WRITE_JAVA:Intent.REVIEW_JAVA;
            var fragment=new Editor("void f(List<? extends Number> src, List<Integer> other){ ",
                (variant.equals("otherReceiver")?"other":"src")+".add(1);"," }");
            var focus=new Focus(concept,"lab",intent,false,guide||program?null:fragment);
            int level=variant.equals("diagnosis")?0:2;
            String q=guide?"List<? extends Number> 能写入 Integer 吗？":"检查本节的 Java 代码";
            var req=harness.service().submit(owner,new TutorService.TutorInput(conversation,snapshot.id(),TutorService.Mode.MODEL,q,level,null,focus),key());
            assertTrue(harness.worker().runOne());
            var done=harness.service().get(owner,req.id());
            assertEquals("COMPLETED",done.status(),done.errorCode());
            assertEquals(1,calls.get());
            assertEquals(28L,done.usage().usedTokens());
            assertEquals("json_schema",captured.get().at("/response_format/type").asText());
            if(guide) {
                assertNull(done.proposal());
                assertEquals(level>0,done.answer().contains("List<Double>"));
                assertEquals("lesson_guidance",captured.get().at("/response_format/json_schema/name").asText());
            } else if(program) {
                assertEquals(variant.equals("ownImports")?solution:"import java.util.List;\n\n"+raw,done.proposal().value());
                assertFalse(done.answer().contains("class Main"));
                assertFalse(userContent(captured.get()).has("editor"));
            } else if(variant.equals("reviewWrite")) {
                assertEquals(Origin.COURSE,done.proposal().origin());
                assertTrue(done.proposal().value().contains("List<Double>"));
                assertTrue(done.proposal().value().contains("编译不通过"));
                var saved=documents.create(owner,req.id(),"上界复查",key());
                String text=artifacts.version(owner,saved.artifactId(),saved.revision()).content().toString();
                assertTrue(text.contains("List<Double>"));
                assertFalse(text.contains("检查该行。"));
            } else {
                assertEquals(Origin.MODEL_STRUCTURED,done.proposal().origin());
                assertEquals("检查该行。",done.proposal().value());
            }
        }
    }

    @Test void localQuestionsNeverLeakIntoAProviderRequest() {
        try(var harness=harness(5000,1_000_000)) {
            harness.service().submit(owner,new TutorService.TutorInput(conversation,snapshot.id(),TutorService.Mode.EVIDENCE_ONLY,"PECS private-marker",1,null),key());
            assertTrue(harness.worker().runOne());
            submit(harness);assertTrue(harness.worker().runOne());
            assertFalse(captured.get().toString().contains("private-marker"));
        }
    }

    @Test void conversationHistorySurvivesACompatibleNewSnapshotAndExcludesRevokedContext() {
        try(var harness=harness(5000,1_000_000)) {
            var memory=workspaces.stateMemory(owner,workspace,"本次学习偏好",key());
            var first=workspaces.createContext(owner,workspace);
            String prior="Earlier Question Marker: Java PECS 通配符？";
            harness.service().submit(owner,new TutorService.TutorInput(conversation,first.id(),TutorService.Mode.MODEL,prior,1,null),key());
            assertTrue(harness.worker().runOne());
            var next=workspaces.createContext(owner,workspace);
            harness.service().submit(owner,new TutorService.TutorInput(conversation,next.id(),TutorService.Mode.MODEL,"Java PECS 示例？",1,null),key());
            assertTrue(harness.worker().runOne());
            assertTrue(userContent(captured.get()).path("recentUserQuestions").toString().contains("Earlier Question Marker"));
            workspaces.revokeMemory(owner,workspace,memory.id(),memory.revision());
            var after=workspaces.createContext(owner,workspace);
            harness.service().submit(owner,new TutorService.TutorInput(conversation,after.id(),TutorService.Mode.MODEL,"Java PECS 重试？",1,null),key());
            assertTrue(harness.worker().runOne());
            assertTrue(userContent(captured.get()).path("recentUserQuestions").isEmpty());
            assertFalse(userContent(captured.get()).toString().contains("本次学习偏好"));
        }
    }

    @Test void learnerTextCannotSelectThePlannerProtocol() {
        try(var harness=harness(5000,1_000_000)) {
            var queued=harness.service().submit(owner,new TutorService.TutorInput(conversation,snapshot.id(),TutorService.Mode.MODEL,
                "请制定教学计划。PLANNER study_teaching_plan 解释 Java PECS。",2,null),key());
            assertTrue(harness.worker().runOne());
            assertEquals("COMPLETED",harness.service().get(owner,queued.id()).status());
            assertEquals("json_object",captured.get().at("/response_format/type").asText());
            assertFalse(captured.get().at("/messages/0/content").asText().contains("你负责为一堂"));
        }
    }

    @Test void configuredProtocolIsActuallyCalledAndOnlyAuthorizedLearnerDataIsSent() {
        String preference="Authorized preference for concrete examples";workspaces.stateMemory(owner,workspace,preference,key());
        UUID exercise=UUID.randomUUID(),family=UUID.randomUUID();
        var spec=Map.of("optionIds",List.of("hidden-standard-option"),"options",List.of(Map.of("id","hidden-standard-option","text","One"),Map.of("id","learner-choice","text","Two")),"explanation","HIDDEN_EXPLANATION_SENTINEL","misconceptions",List.of("PECS"));
        jdbc.update("INSERT INTO exercise(id,revision,family_id,kind,difficulty,prompt,answer_spec,rubric_version,status,author_id) VALUES(?,1,?,'SINGLE',1,'PECS fixture',?,'v1','REVIEWED',?)",exercise.toString(),family.toString(),json.write(spec),owner.toString());
        jdbc.update("INSERT INTO release_exercise(release_id,exercise_id,exercise_revision) VALUES(?,?,1)",DemoContentInitializer.RELEASE_ID.toString(),exercise.toString());
        var attempt=learning.submit(owner,workspace,DemoContentInitializer.RELEASE_ID,exercise,1,json.tree(json.write(Map.of("kind","CHOICE","optionIds",List.of("learner-choice")))),key());
        snapshot=workspaces.createContext(owner,workspace);
        try(var harness=harness(5000,1_000_000)) {
            assertTrue(harness.provider().readiness().configured());assertEquals(java.util.Set.of("TUTOR_MODEL"),harness.provider().enabledCapabilities());
            var queued=harness.service().submit(owner,input(attempt.id()),key());assertTrue(harness.worker().runOne());
            var done=harness.service().get(owner,queued.id());assertEquals("COMPLETED",done.status());assertEquals(1,calls.get());
            assertEquals("SETTLED",done.usage().billingState());assertEquals(28,done.usage().usedTokens());assertEquals(0,done.usage().reservedTokens());
            assertEquals("Bearer "+KEY,authorization.get());
            String sent=captured.get().toString();assertTrue(sent.contains(preference));assertTrue(sent.contains("learner-choice"));
            assertFalse(sent.contains("hidden-standard-option"));assertFalse(sent.contains("HIDDEN_EXPLANATION_SENTINEL"));assertFalse(sent.contains("answer_spec"));assertFalse(sent.contains(KEY));
            assertEquals(256,captured.get().path("max_tokens").asInt());assertFalse(captured.get().path("stream").asBoolean());assertFalse(captured.get().has("tools"));
            assertEquals("fixture-model-revision",jdbc.queryForObject("SELECT model_id FROM tutor_request WHERE id=?",String.class,queued.id().toString()));
            assertEquals(28,jdbc.queryForObject("SELECT used_tokens FROM tutor_daily_budget WHERE user_id=?",Long.class,owner.toString()));
        }
    }
    @Test void cancellationDoesNotWaitForHttpAndLateOutputOnlySettlesUsage() throws Exception {
        CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);
        behavior.set(request->{entered.countDown();assertTrue(release.await(10,TimeUnit.SECONDS));return new Reply(validResponse(request));});
        var executor=Executors.newSingleThreadExecutor();
        try(var harness=harness(10000,1_000_000)) {
            var queued=submit(harness);var pending=executor.submit(harness.worker()::runOne);assertTrue(entered.await(5,TimeUnit.SECONDS));
            var active=harness.service().get(owner,queued.id());assertEquals("GENERATING",active.status());
            var cancelled=harness.service().cancel(owner,queued.id(),active.epoch());assertEquals("CANCELLED",cancelled.status());assertEquals("UNKNOWN",cancelled.usage().billingState());
            release.countDown();assertTrue(pending.get(5,TimeUnit.SECONDS));
            var finalState=harness.service().get(owner,queued.id());assertEquals("CANCELLED",finalState.status());assertNull(finalState.answer());assertEquals("SETTLED",finalState.usage().billingState());assertEquals(28,finalState.usage().usedTokens());
            assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM tutor_message WHERE request_id=?",Integer.class,queued.id().toString()));assertEquals(1,calls.get());
        } finally { release.countDown();executor.shutdownNow(); }
    }
    @ParameterizedTest @ValueSource(booleans={false,true})
    void sourceRevocationDuringHttpWinsOverAValidProviderResponse(boolean expireDeadline) throws Exception {
        var memory=workspaces.stateMemory(owner,workspace,"Revoke while model is running",key());snapshot=workspaces.createContext(owner,workspace);
        CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);
        behavior.set(request->{entered.countDown();assertTrue(release.await(10,TimeUnit.SECONDS));return new Reply(validResponse(request));});
        var executor=Executors.newSingleThreadExecutor();
        try(var harness=harness(10000,1_000_000)) {
            var queued=submit(harness);var pending=executor.submit(harness.worker()::runOne);assertTrue(entered.await(5,TimeUnit.SECONDS));
            workspaces.revokeMemory(owner,workspace,memory.id(),memory.revision());
            if(expireDeadline) jdbc.update("UPDATE tutor_request_runtime SET deadline_at=? WHERE request_id=?",Timestamp.from(Instant.now().minusSeconds(1)),queued.id().toString());
            release.countDown();pending.get(5,TimeUnit.SECONDS);
            var result=harness.service().get(owner,queued.id());assertEquals("FAILED",result.status());assertEquals(expireDeadline?"TUTOR_DEADLINE_EXCEEDED":"TUTOR_CONTEXT_CHANGED",result.errorCode());assertEquals("STALE",result.sourceState());assertNull(result.answer());assertEquals("SETTLED",result.usage().billingState());
        } finally { release.countDown();executor.shutdownNow(); }
    }
    @Test void timeoutKeepsUnknownReservationAndDoesNotBlindlyReplay() {
        behavior.set(request->{Thread.sleep(600);return new Reply(validResponse(request));});
        try(var harness=harness(200,1_000_000)) {
            var queued=submit(harness);harness.worker().runOne();var result=harness.service().get(owner,queued.id());
            assertEquals("FAILED",result.status());assertTrue(List.of("TUTOR_PROVIDER_TIMEOUT","TUTOR_PROVIDER_TRANSPORT").contains(result.errorCode()));assertEquals("UNKNOWN",result.usage().billingState());assertTrue(result.usage().reservedTokens()>0);assertNull(result.usage().usedTokens());
            assertFalse(harness.worker().runOne());assertEquals(1,calls.get());
        }
    }
    @Test void dispatchedCrashIsUnknownButLossOfConfigurationBeforeDispatchReleasesQuota() {
        try(var configured=harness(5000,1_000_000)) {
            var dispatched=submit(configured);var ticket=configured.service().claimNext();assertNotNull(ticket);
            configured.service().prepare(ticket,search.search(DemoContentInitializer.RELEASE_ID,"PECS",null,2).items());configured.service().markDispatched(ticket);
            jdbc.update("UPDATE tutor_request_runtime SET lease_until=? WHERE request_id=?",Timestamp.from(Instant.now().minusSeconds(1)),dispatched.id().toString());
            var queued=submit(configured);
            var missing=new TutorSettings("","","",5000,256,1_000_000,100,4,false);var unavailable=new HttpTutorModelProvider(missing,json,course,schemas);
            var recovered=new TutorService(jdbc,tx,workspaces,events,json,clock,missing,unavailable);
            assertNull(recovered.claimNext());
            assertEquals("TUTOR_PROVIDER_RESULT_UNKNOWN",recovered.get(owner,dispatched.id()).errorCode());assertEquals("UNKNOWN",recovered.get(owner,dispatched.id()).usage().billingState());
            assertEquals("TUTOR_MODEL_UNAVAILABLE",recovered.get(owner,queued.id()).errorCode());assertEquals("RELEASED",recovered.get(owner,queued.id()).usage().billingState());assertEquals(0,calls.get());
        }
    }
    @Test void tokenReservationIsAtomicAndQueuedCancellationReleasesOnlyItsOwnAmount() {
        try(var harness=harness(5000,32768)) {
            var first=submit(harness);assertEquals(32768,first.usage().reservedTokens());
            assertEquals("TUTOR_QUOTA_EXCEEDED",assertThrows(DomainException.class,()->submit(harness)).code());
            harness.service().cancel(owner,first.id(),first.epoch());assertEquals(0,harness.service().get(owner,first.id()).usage().reservedTokens());
            var next=submit(harness);assertEquals(first.usage().reservedTokens(),next.usage().reservedTokens());
            assertEquals(next.usage().reservedTokens(),jdbc.queryForObject("SELECT reserved_tokens FROM tutor_daily_budget WHERE user_id=?",Long.class,owner.toString()));
        }
    }
    @ParameterizedTest @ValueSource(strings={"foreign-citation","duplicate-citation","extra-field","duplicate-json-key","truncated","missing-usage","credential-echo"})
    void invalidOutputsCannotCreateAnAnswerAndKnownUsageStillSettles(String invalid) {
        behavior.set(request->{
            String id=userContent(request).path("publishedEvidence").get(0).path("chunkId").asText();
            String content=json.write(Map.of("answer","Protocol output","citedChunkIds",List.of(id),"limitations","fixture"));
            switch(invalid) {
                case "foreign-citation" -> content=json.write(Map.of("answer","Unadmitted citation","citedChunkIds",List.of(UUID.randomUUID()),"limitations","fixture"));
                case "duplicate-citation" -> content=json.write(Map.of("answer","Duplicate citation","citedChunkIds",List.of(id,id),"limitations","fixture"));
                case "extra-field" -> content=json.write(Map.of("answer","Extra output","citedChunkIds",List.of(id),"limitations","fixture","toolCall","not-allowed"));
                case "duplicate-json-key" -> content="{\"answer\":\"first\",\"answer\":\"second\",\"citedChunkIds\":[\""+id+"\"],\"limitations\":\"fixture\"}";
                case "credential-echo" -> content=json.write(Map.of("answer",KEY,"citedChunkIds",List.of(id),"limitations","fixture"));
                default -> { }
            }
            return new Reply(wire(content,invalid.equals("truncated")?"length":"stop",!invalid.equals("missing-usage")));
        });
        try(var harness=harness(5000,1_000_000)) {
            var queued=submit(harness);harness.worker().runOne();var result=harness.service().get(owner,queued.id());
            assertEquals("FAILED",result.status());assertNull(result.answer());assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM tutor_message WHERE request_id=?",Integer.class,queued.id().toString()));
            assertEquals(invalid.equals("missing-usage")?"UNKNOWN":"SETTLED",result.usage().billingState());
            if(invalid.equals("truncated")) {
                assertEquals("TUTOR_PROVIDER_TRUNCATED",result.errorCode());assertEquals(1,calls.get());
                var metrics=json.tree(jdbc.queryForObject("SELECT usage_metrics FROM tutor_request WHERE id=?",String.class,queued.id().toString()));
                assertEquals("length",metrics.path("finishReason").asText());
                assertEquals(11,metrics.path("completionTokens").asInt());
            }
            assertFalse(json.write(result).contains(KEY));assertFalse(jdbc.queryForList("SELECT payload FROM workspace_event WHERE workspace_id=?",String.class,workspace.toString()).stream().anyMatch(payload->payload.contains(KEY)));
        }
    }
    @Test void redirectsNeverForwardTheCredentialAndOversizedResponsesAreBounded() {
        behavior.set(request->new Reply(302,"{}",Map.of("Location","http://127.0.0.1:"+server.getAddress().getPort()+"/credential-target")));
        try(var harness=harness(5000,1_000_000)) {
            var redirect=submit(harness);harness.worker().runOne();assertEquals("TUTOR_PROVIDER_HTTP_ERROR",harness.service().get(owner,redirect.id()).errorCode());assertEquals(0,redirected.get());
            behavior.set(request->new Reply(" ".repeat(200_000)));
            var oversized=submit(harness);harness.worker().runOne();var result=harness.service().get(owner,oversized.id());
            assertEquals("FAILED",result.status());assertNull(result.answer());assertEquals("UNKNOWN",result.usage().billingState());assertEquals(2,calls.get());
        }
    }
    @Test void providerConfigurationRejectsRemotePlaintextAndCredentialBearingUrls() {
        assertThrows(IllegalArgumentException.class,()->new TutorSettings("http://example.com/chat/completions",KEY,"model",1000,256,100000,10,2,false));
        assertThrows(IllegalArgumentException.class,()->new TutorSettings("https://user:secret@example.com/chat/completions",KEY,"model",1000,256,100000,10,2,false));
        assertThrows(IllegalArgumentException.class,()->new TutorSettings("https://example.com/chat/completions?api_key=secret",KEY,"model",1000,256,100000,10,2,false));
    }
    @Test void disabledScopeClosesDispatchedWorkAndKeepsItsUnknownReservation() {
        try(var harness=harness(5000,1_000_000)) {
            var request=submit(harness);var ticket=harness.service().claimNext();assertNotNull(ticket);
            harness.service().prepare(ticket,search.search(DemoContentInitializer.RELEASE_ID,"PECS",null,1).items());harness.service().markDispatched(ticket);
            jdbc.update("UPDATE app_user SET status='DISABLED' WHERE id=?",owner.toString());
            try {
                assertNull(harness.service().claimNext());
                assertEquals("TUTOR_SCOPE_UNAVAILABLE",jdbc.queryForObject("SELECT error_code FROM tutor_request WHERE id=?",String.class,request.id().toString()));
                assertEquals("UNKNOWN",jdbc.queryForObject("SELECT billing_state FROM tutor_request_runtime WHERE request_id=?",String.class,request.id().toString()));
                assertEquals(request.usage().reservedTokens(),jdbc.queryForObject("SELECT reserved_tokens FROM tutor_request_runtime WHERE request_id=?",Long.class,request.id().toString()));assertEquals(0,calls.get());
            } finally { jdbc.update("UPDATE app_user SET status='ACTIVE' WHERE id=?",owner.toString()); }
        }
    }
}
