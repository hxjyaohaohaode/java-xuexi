package io.typeforge.tutor;

import java.util.List;
import java.util.regex.Pattern;

/** Narrow, deterministic check for numeric upper bounds in the reviewed Java course.
 * Never resolve a class name supplied by a model, or treat a non-match as proof of truth.
 */
final class UpperBoundGuidance {
    private UpperBoundGuidance() {}

    static final String EXAMPLE = "Integer 是 Number 的子类。List<? extends Number> 可能指向 List<Double>。"
        + "读取的元素可当作 Number，写入 Integer 则可能破坏 Double 列表的约束。"
        + "上界限制写入类型，底层可变的 ArrayList 仍支持 clear()。";
    private static final Pattern BOUND = Pattern.compile(
        "\\?\\s*extends\\s+(?:java\\.lang\\.)?Number(?![\\w$])|上界通配符");
    private static final Pattern DENIAL = Pattern.compile(
        "(?<![\\w$.])(?:java\\.lang\\.)?(Byte|Short|Integer|Long|Float|Double)\\s*"
        + "(?:(?:并)?(?:不是|非|不属于)\\s*(?:java\\.lang\\.)?Number\\s*"
        + "(?:的\\s*)?(?:子类|子类型|派生类)"
        + "|(?i:is\\s+not\\s+(?:an?\\s+)?(?:subclass|subtype)\\s+of\\s+)(?:java\\.lang\\.)?Number)"
        + "(?![\\w$])");
    private static final List<Class<? extends Number>> WRAPPERS =
        List.of(Byte.class, Short.class, Integer.class, Long.class, Float.class, Double.class);

    // Apply only to an explicitly named upper bound. Do not infer a bound for an arbitrary T.
    private static final Pattern NUMBER_LIST = Pattern.compile(
        "\\bList\\s*<\\s*\\?\\s*extends\\s+(?:java\\.lang\\.)?Number\\s*>");
    private static final Pattern DECLARED = Pattern.compile(NUMBER_LIST.pattern()+"\\s+([a-zA-Z_$][\\w$]*)\\b");
    static boolean numericWrite(String question) {
        return NUMBER_LIST.matcher(question).find() && question.contains("Integer")
            && (question.contains("写") || question.contains("add(") || question.contains("插入"));
    }

    /** Identify the same receiver at declaration and at the integer-literal write. */
    static boolean integerWriteIn(String fragment) {
        if (fragment==null || !fragment.contains("add")) return false;
        var receiver=DECLARED.matcher(fragment);
        while(receiver.find()) {
            var write=Pattern.compile("(?<![\\w$.])"+Pattern.quote(receiver.group(1))
                +"\\s*\\.\\s*add\\s*\\(\\s*[+-]?\\d+\\s*\\)");
            if(write.matcher(fragment).region(receiver.end(),fragment.length()).find()) return true;
        }
        return false;
    }

    static String verifiedExample() {
        return example("Integer");
    }

    static String correction(String question, String answer) {
        if (answer == null || question == null || !BOUND.matcher(question).find()) return null;
        var statement = DENIAL.matcher(answer.replace("`", "").replace("*", ""));
        if (!statement.find()) return null;
        String type = statement.group(1);
        if (WRAPPERS.stream().noneMatch(c -> type.equals(c.getSimpleName()) && Number.class.isAssignableFrom(c)))
            return null;
        return example(type);
    }

    private static String example(String type) {
        String other = type.equals("Double") ? "Integer" : "Double";
        String value = type.equals("Double") ? "1" : "1.0";
        return "课程核对 · " + type + " 是 Number 的子类。这里需要区分元素的继承关系和列表所允许的写入类型。\n\n"
            + "List<" + other + "> data = new ArrayList<>();\n"
            + "data.add(" + value + ");\n"
            + "List<? extends Number> source = data;\n"
            + "Number n = source.get(0);  // 可以读取\n"
            + "source.add(" + type + ".valueOf(\"1\"));  // 编译不通过\n\n"
            + "source 中的元素属于某个确定但未知的 Number 子类型。它可以是 " + other
            + "。如果允许写入 " + type + "，原列表的类型约束就会被破坏。"
            + "对这个可变的 ArrayList 仍可调用 source.clear()。";
    }
}
