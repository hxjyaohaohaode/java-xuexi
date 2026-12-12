package io.typeforge.tutor;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

class UpperBoundGuidanceTest {
    private static final String QUESTION = "List<? extends Number> 能否安全写入？";

    @Test void onlyExplicitDenialsForStandardWrappersWithinAnUpperBoundQuestionAreMatched() {
        assertNull(UpperBoundGuidance.correction(QUESTION, "Integer 是 Number 的子类。"));
        assertNull(UpperBoundGuidance.correction(QUESTION, "Integer 不是 Number 的父类。"));
        assertNull(UpperBoundGuidance.correction(QUESTION, "MyInteger 不是 Number 的子类。"));
        assertNull(UpperBoundGuidance.correction(QUESTION, "custom.Integer 不是 Number 的子类。"));
        assertNull(UpperBoundGuidance.correction("数组协变", "Integer 不是 Number 的子类。"));
        assertNull(UpperBoundGuidance.correction(QUESTION, "String is not a subclass of Number"));
        assertNull(UpperBoundGuidance.correction(QUESTION, null));
        assertTrue(UpperBoundGuidance.correction(QUESTION, "Double is not a subclass of Number")
            .contains("List<Integer>"));
        assertTrue(UpperBoundGuidance.correction(QUESTION, "**java.lang.Long** 并非 Number 的子类型")
            .contains("Long 是 Number 的子类"));
    }
}
