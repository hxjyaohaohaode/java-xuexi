package io.typeforge.tutor;

import java.util.UUID;

/** Read-only projection for an explicit next-activity request. No answers, attempt IDs or unrelated lessons. */
public interface LessonSignals {
    record Signal(boolean due, boolean needsRepair, boolean hasExercise, boolean hasGaps,
                  long gradedAttempts, long independentCorrectFamilies, String destination) {}

    Signal forLesson(UUID owner, UUID workspace, UUID concept);
}
