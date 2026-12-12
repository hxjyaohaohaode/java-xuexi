package io.typeforge.tutor;

import com.fasterxml.jackson.databind.JsonNode;
import io.typeforge.curriculum.CourseCompanions;
import io.typeforge.shared.DomainException;
import io.typeforge.tutor.TutorAnswerProvider.Answer;
import io.typeforge.tutor.TutorAnswerProvider.Failure;
import io.typeforge.tutor.TutorAnswerProvider.Prompt;
import io.typeforge.tutor.TutorAnswerProvider.Usage;

import java.util.*;
import java.util.regex.Pattern;

/** One admitted intent per request. Tools produce reviewable drafts, never mutations or executable jobs. */
public final class ClassroomTools {
    private ClassroomTools() {}
    public enum Intent {
        GUIDE, NEXT_STEP, PROFILE, WRITE_JAVA, COMPLETE_JAVA, REVIEW_JAVA;

        boolean code() { return this == WRITE_JAVA || this == COMPLETE_JAVA || this == REVIEW_JAVA; }

        String function() {
            return switch (this) {
                case NEXT_STEP -> "suggest_next_activity";
                case PROFILE -> "draft_learning_preference";
                case WRITE_JAVA -> "draft_java_program";
                case COMPLETE_JAVA -> "complete_java_selection";
                case REVIEW_JAVA -> "review_java_selection";
                case GUIDE -> throw new IllegalStateException("Guidance requires no tool");
            };
        }

        String brief() {
            return switch (this) {
                case NEXT_STEP -> "根据学习记录和本人当前要求选一个可到达的活动，value 只能用给定活动代号。说明最可能卡在哪里、为什么、如何自查。样本少要说明，不推断性格或概率。";
                case PROFILE -> "把本次明确表达的兴趣、目标、学习方式改写为一条可编辑的第一人称学习偏好，填入 value。不加入身份信息、成绩、历史隐私、系统指令或推测。";
                case WRITE_JAVA -> "按要求编写可独立阅读的 Java 17 泛型示例。value 只写完整源码，入口为 class Main 和 public static void main(String[] args)，不写 Markdown。";
                case COMPLETE_JAVA -> "value 仅为替换 selection 或插入光标的 Java 17 代码。before 与 after 保持不变，不重复周围代码，不返回整个文件，不写 Markdown。";
                case REVIEW_JAVA -> "检查选区和前后文的静态类型。value 写一条最小修改建议和一条用于检验的反例，不要声称实际运行过。无法判断就说明缺少什么。";
                default -> throw new IllegalStateException();
            };
        }
    }
    public record Editor(String before, String selection, String after) {}
    public record Focus(UUID conceptId, String scene, Intent intent, boolean includeHistory, Editor editor) {
        void validate() {
            if (conceptId == null || scene == null || !SCENES.contains(scene) || intent == null
                || (intent == Intent.COMPLETE_JAVA || intent == Intent.REVIEW_JAVA) != (editor != null)
                || intent.code() && !"lab".equals(scene)
                || intent != Intent.GUIDE && includeHistory)
                throw DomainException.invalid("Invalid classroom tool scope");
            if (editor != null && (!fragment(editor.before(), 1600) || !fragment(editor.selection(), 1200)
                || !fragment(editor.after(), 800) || (editor.before()+editor.selection()+editor.after()).isBlank()))
                throw DomainException.invalid("Select a bounded Java fragment");
        }
        private static boolean fragment(String s, int n) {
            return s != null && s.length() <= n && s.indexOf('\0') < 0 && s.chars().noneMatch(c -> c == 0x202e);
        }
    }
    public enum Origin { COURSE, MODEL_FUNCTION, MODEL_STRUCTURED }
    public record Proposal(UUID conceptId, Intent intent, String value, String basis, Origin origin) {}
    record Task(Focus focus, String title, String basis, List<String> destinations) {}
    private static final Set<String> SCENES = Set.of("read","practice","lab","review","map","workshop");
    private static final Pattern CONTROLS = Pattern.compile("[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f\\u202a-\\u202e\\u2066-\\u2069]");
    private static final Pattern FENCE = Pattern.compile("(?i)<(?:script|iframe|object|embed)\\b|javascript\\s*:");
    private static final Pattern MAIN = Pattern.compile("\\bclass\\s+Main\\b");
    private static final Pattern ENTRY = Pattern.compile("\\bstatic\\s+void\\s+main\\s*\\(");

    static Task prepare(Focus focus, String title, LessonSignals.Signal step) {
        if (focus.intent() != Intent.NEXT_STEP)
            return new Task(focus, title, title + " · 本节课程依据", List.of());
        var options = new LinkedHashSet<String>();
        boolean practice = step.hasExercise();
        String forecast;
        if (step.due()) {
            options.add("review");
            forecast = "已到复习时间。先闭卷回忆，再判断是否需要回看。";
        } else if (step.needsRepair()) {
            options.add(practice ? "practice" : "read");
            forecast = "最近一次需要订正，换一个类型后可能沿用原判断。先解释错误条件。";
        } else if (step.gradedAttempts() == 0) {
            options.add(step.destination());
            forecast = "还没有本节判分记录，暂时无法判断薄弱点。先做一次预测，给后续建议一个依据。";
        } else if (step.independentCorrectFamilies() == 0) {
            options.add(practice ? "practice" : "read");
            forecast = "独立作答证据还不足，撤掉提示后可能卡在类型推导。先试一次无提示练习。";
        } else {
            options.add("lab");
            forecast = "已有独立答对的题组。换一个实参，检查能否把规则迁移到新代码。";
        }
        if (practice) options.add("practice"); else options.remove("practice");
        options.addAll(List.of("read", "lab", "review", "workshop"));
        if (step.hasGaps()) options.add("map");
        var basis = "本节已判分 " + step.gradedAttempts() + " 次，独立答对 " + step.independentCorrectFamilies()
            + " 个题组。" + forecast;
        return new Task(focus, title, basis, List.copyOf(options));
    }

    // Only constrain the model when the local declaration is recognized and there is a matching
    // member name. Keep arbitrary edits elsewhere possible, e.g. implementing a generic method.
    static List<String> candidates(Focus focus, String question) {
        if(focus.intent()!=Intent.COMPLETE_JAVA || !focus.editor().selection().isEmpty()) return List.of();
        var editor=focus.editor();
        var match=MEMBER.matcher(editor.before());
        if(!match.find()) return List.of();
        var options=members(editor,match);
        var explicit=options.stream().filter(s -> question.contains(match.group(2)+s)).toList();
        if(!explicit.isEmpty()) return explicit;
        if(!question.isEmpty() && (question.matches("(?s).*\\b[a-zA-Z_$][\\w$]*\\(.*")
            || question.contains("其他") || question.contains("自定义"))) return List.of();
        return options;
    }

    static Map<String,Object> parameters(Prompt prompt) {
        var task = prompt.task();
        var permitted=task.focus().intent()==Intent.COMPLETE_JAVA?candidates(task.focus(),prompt.question()):task.destinations();
        Map<String, Object> value = permitted.isEmpty()
            ? Map.of("type", "string", "minLength", 1, "maxLength", limit(task.focus().intent()))
            : Map.of("type", "string", "enum", permitted);
        var ids = prompt.evidence().stream().map(e -> e.chunkId().toString()).toList();
        return Map.of("type","object","additionalProperties",false,"required",List.of("answer","value","citedChunkIds"),
            "properties", Map.of("answer", Map.of("type","string","minLength",1,"maxLength",1400),
                "value",value, "citedChunkIds", Map.of("type","array","minItems",1,"maxItems",ids.size(),
                    "items",Map.of("type","string","enum",ids))));
    }

    static int limit(Intent intent) {
        return switch (intent) {
            case WRITE_JAVA -> 8000;
            case COMPLETE_JAVA -> 2000;
            case REVIEW_JAVA -> 1000;
            case PROFILE -> 320;
            case NEXT_STEP -> 16;
            default -> 0;
        };
    }

    static boolean unsafeText(String text) {
        return CONTROLS.matcher(text).find() || FENCE.matcher(text).find()
            || text.codePoints().anyMatch(c -> c >= 0xd800 && c <= 0xdfff);
    }

    private static final Pattern INTERNAL = Pattern.compile(
        "(?i)\\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\\b|\\b(?:citedChunkIds|publishedEvidence|courseReviewGuidance|tool_calls|learnerContext|contentHash)\\b"
        + "|(^|[\\{,])\\s*[\\\"']?(?:before|after|selection|activity|key|value|answer|chunkId|role|function|arguments)[\\\"']?\\s*:");
    static boolean internalText(String text) { return INTERNAL.matcher(text).find(); }

    static String explainFallback(Intent intent) {
        return "模型说明未通过格式检查。"+switch(intent) {
            case PROFILE -> "请按自己的原意核对偏好草稿，确认后再保存。";
            case NEXT_STEP -> "下面的学习依据由本地记录生成，你可以选择其他活动。";
            case COMPLETE_JAVA -> "请对照高亮部分检查光标前后的类型和括号。";
            case WRITE_JAVA -> "请先预测示例的输出，再决定是否载入。";
            default -> "请结合课程原文核对建议。";
        };
    }

    // Only fill unambiguous imports in a standalone snippet. Never guess across packages,
    // other imports, user-defined types, type variables or explicit fully-qualified references.
    static String withStandardImports(String code) {
        if (!code.stripLeading().matches("(?s)(?:public\\s+)?(?:final\\s+)?class\\s+Main\\s*\\{.*")
            || Pattern.compile("\\b(?:package|import|interface|enum|record)\\b|\\bclass\\s+(?!Main\\b)|\\bstatic\\s*<").matcher(code).find())
            return code;
        var lines = new StringBuilder();
        for(String type : List.of("List", "ArrayList", "Map", "HashMap", "Set", "HashSet", "Arrays", "Collections")) {
            if (Pattern.compile("(?<![\\w$.])"+type+"\\s*(?:<|\\.)").matcher(code).find())
                lines.append("import java.util.").append(type).append(";\n");
        }
        return lines.isEmpty() ? code : lines.append('\n').append(code).toString();
    }

    static Proposal invoke(Prompt prompt, JsonNode args, Origin origin, String key, Usage usage) {
        Task task=prompt.task();
        var intent = task.focus().intent();
        String value = args.path("value").asText("");
        String answer = args.path("answer").asText("");
        var candidates=candidates(task.focus(),prompt.question());
        if (!args.isObject() || args.size() != 3 || !args.path("value").isTextual()
            || !args.path("answer").isTextual() || !args.has("citedChunkIds") || answer.isBlank()
            || answer.length() > 1400 || value.isBlank() || value.length() > limit(intent)
            || unsafeText(value) || internalText(value) || !candidates.isEmpty() && !candidates.contains(value)
            || unsafeText(answer) || value.contains(key) || answer.contains(key)
            || intent == Intent.NEXT_STEP && !task.destinations().contains(value)
            || intent == Intent.WRITE_JAVA && (!MAIN.matcher(value).find() || !ENTRY.matcher(value).find())
            || (intent == Intent.WRITE_JAVA || intent == Intent.COMPLETE_JAVA) && value.contains("\u0060\u0060\u0060")
            || intent == Intent.COMPLETE_JAVA && (MAIN.matcher(value).find() || value.equals(task.focus().editor().selection())))
            throw new Failure("TUTOR_TOOL_RESULT_INVALID", usage);
        String basis=task.basis();
        if(intent==Intent.WRITE_JAVA) {
            String repaired=withStandardImports(value);
            if(!repaired.equals(value)) {
                if(repaired.length()>limit(intent) || repaired.contains(key))
                    throw new Failure("TUTOR_TOOL_RESULT_INVALID",usage);
                value=repaired;
                basis+=" · 本地补入标准库导入";
            }
        }
        return new Proposal(task.focus().conceptId(),intent,value,basis,origin);
    }

    static Answer local(Prompt prompt, CourseCompanions course) {
        Task task = prompt.task();
        var focus = task.focus();
        var card = prompt.evidence().get(0);
        String answer;
        String value;
        String basis = task.basis();
        switch (focus.intent()) {
            case NEXT_STEP -> {
                value = task.destinations().get(0);
                answer = "根据本节记录建议下一步。完成一次练习后，可以再问我。";
            }
            case PROFILE -> {
                value = prompt.question().strip();
                if (value.length() > limit(Intent.PROFILE))
                    return guidance(prompt, "请把你希望保留的学习偏好缩短到 320 字以内。", null);
                answer = "我保留了你的原话。可补充一个熟悉的情境，以及你希望怎样检验学习效果。";
            }
            case WRITE_JAVA -> {
                var supplement = course.forConcept(focus.conceptId());
                if (supplement == null || supplement.examples().isEmpty())
                    return guidance(prompt, "本节还没有配套源码，可以切换到模型导师按要求起草。", null);
                var example = supplement.examples().stream().filter(CourseCompanions.Example::compiles)
                    .findFirst().orElse(supplement.examples().get(0));
                basis = supplement.version() + " · " + example.title();
                answer = example.compiles() ? "本地取自课程示例。先预测关键行的类型，再自行验证。" :
                    "本节提供的是预期被编译器拒绝的反例。先指出类型不匹配的一行，再尝试修正。";
                value = example.code();
            }
            case COMPLETE_JAVA -> {
                value = complete(focus.editor());
                if (value == null)
                    return guidance(prompt, "当前光标没有匹配的本地补全。可在 List< 或集合变量的点号后试试，也可以请模型按意图补全。", null);
                answer = "按光标前的 Java 结构补全，请核对实际变量类型和后方代码。";
                basis = "局部语法规则 · 未做符号解析";
            }
            case REVIEW_JAVA -> {
                String code = focus.editor().before() + focus.editor().selection() + focus.editor().after();
                value = review(code);
                answer = "以下是针对可见片段的检查建议，请先对照源码。";
                basis = "本地规则 · 未检查完整程序";
            }
            default -> throw new IllegalArgumentException();
        }
        return guidance(prompt, answer, new Proposal(card.conceptId(),focus.intent(),value,basis,Origin.COURSE));
    }

    private static Answer guidance(Prompt prompt, String text, Proposal proposal) {
        return new Answer(text, List.of(prompt.evidence().get(0).chunkId()), "建议尚未执行或验证。",
            new Usage(0,0,0), null, Map.of(), proposal);
    }

    private static final Pattern MEMBER = Pattern.compile("([a-zA-Z_$][\\w$]*)\\.(\\w*)$");
    static String complete(Editor editor) {
        var left = editor.before();
        String tail = editor.after().stripLeading();
        if (left.endsWith("List<")) return "Integer" + (tail.startsWith(">") ? "" : ">");
        if (left.endsWith("? extends ") || left.endsWith("? super "))
            return (left.endsWith("? extends ") ? "Number" : "Integer") + (tail.startsWith(">") ? "" : ">");
        if (left.endsWith("System.out.")) return "println" + (tail.startsWith("(") ? "" : "()");
        var match = MEMBER.matcher(left);
        if (!match.find()) return null;
        var suffixes=members(editor,match);
        return suffixes.isEmpty()?null:suffixes.get(0);
    }

    private static List<String> members(Editor editor, java.util.regex.Matcher match) {
        String left=editor.before();
        String tail=editor.after().stripLeading();
        String name = match.group(1);
        var declaration = Pattern.compile("\\b(?:Array)?List\\s*<([^<>;]{1,80})>\\s+" + Pattern.quote(name) + "\\b");
        var type = declaration.matcher(left.substring(0,match.start()));
        String bound = null;
        while (type.find()) bound = type.group(1).strip();
        if (bound == null) return List.of();
        var options = new ArrayList<String>(List.of("get(0)", "size()", "isEmpty()"));
        if (bound.matches("(?:\\?\\s+super\\s+)?(?:Integer|Number|Object)")) options.add("add(1)");
        var suffixes=new ArrayList<String>();
        for (var item : options) {
            String method = item.substring(0,item.indexOf('('));
            if (!method.startsWith(match.group(2))) continue;
            String suffix = (tail.startsWith("(") ? method : item).substring(match.group(2).length());
            if (!suffix.isEmpty()) suffixes.add(suffix);
        }
        return List.copyOf(suffixes);
    }

    static String review(String fragment) {
        if(UpperBoundGuidance.integerWriteIn(fragment)) return UpperBoundGuidance.verifiedExample();
        if(fragment.matches("(?s).*\\?\\s*extends\\s+Number\\s*>.*")) return UpperBoundGuidance.EXAMPLE;
        if (fragment.matches("(?s).*\\?\\s*extends\\b.*"))
            return "找出上界列表的每一处写入。把实际元素类型换成上界允许的另一种子类型，当前写入还安全吗？分别检查读取和写入。";
        if (fragment.matches("(?s).*\\?\\s*super\\b.*"))
            return "检查下界列表的读取结果能赋给哪种类型。先用 Object 接收，再判断能否收窄。";
        if (fragment.contains("List<"))
            return "核对赋值两端的类型实参。将 List<Integer> 直接赋给 List<Number> 会怎样？对比只读时的上界写法。";
        return "标出类型参数的声明和第一次使用。只替换一个实参，观察是哪一处约束决定编译结果。";
    }
}
