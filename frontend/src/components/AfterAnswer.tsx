import { useWorkspace } from '../context';
import { projectFor, openStep } from '../learningRoute';
import type { Attempt, Concept } from '../types';

export function AfterAnswer({ attempt, concept }: { attempt: Attempt; concept: Concept }) {
  const { workspace, openClassroom, learningPath, navigate } = useWorkspace();
  if (
    !openClassroom ||
    !learningPath ||
    attempt.workspaceId !== workspace.id ||
    attempt.releaseId !== workspace.releaseId ||
    attempt.status !== 'GRADED' ||
    attempt.score === null ||
    attempt.maximum === null
  )
    return null;
  const current = learningPath.steps.find((s) => s.conceptId === concept.id);
  if (!current) return null;
  const next = learningPath.steps.find((s) => s.conceptId !== concept.id && s.action !== 'REVISIT');
  const needsPractice = attempt.score < attempt.maximum || attempt.hintLevel > 0;
  const project = projectFor(concept.code);
  const variant =
    current.exerciseId !== attempt.exerciseId && current.freshExercise && current.exerciseId;
  const prerequisite = learningPath.steps.find((s) =>
    current.missingPrerequisiteIds?.includes(s.conceptId),
  );
  return (
    <>
      {variant && (
        <button type="button" onClick={() => openClassroom(concept.id, 'practice', variant)}>
          {needsPractice ? '换一道题验证' : '挑战变式'}
        </button>
      )}
      {needsPractice && prerequisite && (
        <button type="button" onClick={() => openClassroom(prerequisite.conceptId, 'read')}>
          补学 · {prerequisite.title}
        </button>
      )}
      {needsPractice && !variant && (
        <button type="button" onClick={() => openClassroom(concept.id, 'lab')}>
          改代码验证
        </button>
      )}
      {!needsPractice && project && (
        <button type="button" onClick={() => navigate('projects', project)}>
          做一次项目迁移
        </button>
      )}
      {next ? (
        <button type="button" onClick={() => openStep(openClassroom, next)}>
          继续 · {next.title}
        </button>
      ) : (
        <button type="button" onClick={() => openClassroom(concept.id, 'review')}>
          整理本节收获
        </button>
      )}
    </>
  );
}
