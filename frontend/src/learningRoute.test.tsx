import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ApiError, api } from './api';
import { RouteControls } from './components/RouteControls';
import { AfterAnswer } from './components/AfterAnswer';
import { suggestTopics, openStep, type Settings, type PathStep } from './learningRoute';
import { suggestedQuestion } from './pages/Tutor';
import { TestWorkspace, testConcept, testWorkspace } from './test/workspace';
import type { Attempt } from './types';

const topics = [
  ['G01', '类型安全动机'],
  ['G10', '上界通配符'],
  ['G11', '下界通配符'],
  ['G12', 'PECS'],
  ['G14', '擦除与桥接'],
].map(([code, title]) => ({ ...testConcept, code, title, id: code + '-id' }));
const pathBase: PathStep = {
  conceptId: '',
  code: '',
  title: '',
  action: 'READ',
  reason: '',
  exerciseId: null,
  attemptId: null,
  readCompleted: false,
  gradedAttempts: 0,
  independentCorrectFamilies: 0,
  freshExercise: false,
  focus: 'OTHER',
  missingPrerequisiteIds: [],
  reviewDueAt: null,
  due: false,
  destination: 'read',
};
const settings: Settings = { revision: 3, mode: 'GUIDED', targetIds: [], bookmark: null };
it('matches the requested topic, respects exclusions and avoids unrelated chapter numbers', () => {
  const codes = (q: string) => suggestTopics(q, topics).map((c) => c.code);
  expect(codes('不想学 G01，只想学ＰＥＣＳ，之后再看类型擦除，最后 G12')).toEqual(['G12', 'G14']);
  expect(codes('List<? extends Number> 和 List<? super Integer> 怎么选择')).toEqual([
    'G12',
    'G10',
    'G11',
  ]);
  expect(codes('先 G11 G10，然后 G14')).toEqual(['G11', 'G10', 'G14']);
  expect(codes('G120，skip g10，不要类型安全')).toEqual([]);
  expect(suggestTopics('上界通配符', [{ ...topics[1], title: '另一版章节' }])).toEqual([]);
});
it('opens the recommended exercise only when the destination is practice', () => {
  const open = vi.fn();
  for (const destination of ['practice', 'review', 'lab', 'workshop'] as const) {
    openStep(open, { conceptId: 'topic', exerciseId: 'question', destination } as PathStep);
    expect(open).toHaveBeenLastCalledWith(
      'topic',
      destination,
      destination === 'practice' ? 'question' : undefined,
    );
  }
});
it('keeps the pending ordered selection after a write conflict and explicitly preserves the newer bookmark', async () => {
  const user = userEvent.setup(),
    context = testWorkspace(),
    reload = vi.fn();
  const save = vi
    .spyOn(api, 'request')
    .mockRejectedValueOnce(new ApiError(409, 'STALE', 'stale'))
    .mockResolvedValueOnce({});
  const draw = (current: Settings) => (
    <TestWorkspace value={context}>
      <RouteControls settings={current} items={topics} onReload={reload} />
    </TestWorkspace>
  );
  const ui = render(draw(settings));
  await user.click(screen.getByRole('button', { name: '循序学习' }));
  const dialog = within(screen.getByRole('dialog'));
  for (const name of [/先测再学/, /PECS/, /上界通配符/, /保存路线/])
    await user.click(dialog.getByRole('button', { name }));
  expect(save).toHaveBeenCalledWith('/workspaces/workspace-1/learning-path', 'PUT', {
    ...settings,
    mode: 'DIAGNOSE',
    targetIds: ['G12-id', 'G10-id'],
  });
  await user.click(await dialog.findByText('重新读取'));
  expect(reload).toHaveBeenCalledTimes(1);
  const newer: Settings = {
    ...settings,
    revision: 4,
    bookmark: { conceptId: 'G14-id', scene: 'lab', exerciseId: null },
  };
  ui.rerender(draw(newer));
  expect(dialog.getByText('保存路线')).toBeDisabled();
  await user.click(dialog.getByText('保留我的选章和方式'));
  await user.click(dialog.getByText('保存路线'));
  expect(save).toHaveBeenLastCalledWith('/workspaces/workspace-1/learning-path', 'PUT', {
    ...newer,
    mode: 'DIAGNOSE',
    targetIds: ['G12-id', 'G10-id'],
  });
  expect(context.refresh).toHaveBeenCalledOnce();
});
it('offers fresh practice and a prerequisite for assisted answers, never acting on another workspace receipt', async () => {
  const user = userEvent.setup(),
    openClassroom = vi.fn(),
    context = {
      ...testWorkspace(),
      openClassroom,
      learningPath: {
        workspaceId: 'workspace-1',
        releaseId: 'release-1',
        settings,
        steps: [
          {
            ...pathBase,
            conceptId: 'G12-id',
            exerciseId: 'fresh',
            freshExercise: true,
            missingPrerequisiteIds: ['G10-id'],
          },
          {
            ...pathBase,
            conceptId: 'G10-id',
            title: '上界通配符',
            destination: 'read',
            action: 'READ',
          },
        ] satisfies PathStep[],
      },
    };
  const receipt = {
    workspaceId: 'workspace-1',
    releaseId: 'release-1',
    status: 'GRADED',
    score: 1,
    maximum: 1,
    hintLevel: 2,
    exerciseId: 'old',
  } as Attempt;
  const draw = (attempt: Attempt) => (
    <TestWorkspace value={context}>
      <AfterAnswer concept={topics[3]} attempt={attempt} />
    </TestWorkspace>
  );
  const ui = render(draw(receipt));
  await user.click(screen.getByText('换一道题验证'));
  expect(openClassroom).toHaveBeenCalledWith('G12-id', 'practice', 'fresh');
  await user.click(screen.getByText('补学 · 上界通配符'));
  expect(openClassroom).toHaveBeenCalledWith('G10-id', 'read');
  ui.rerender(draw({ ...receipt, hintLevel: 0 }));
  await user.click(screen.getByText('做一次项目迁移'));
  expect(context.navigate).toHaveBeenCalledWith('projects', 'transfer');
  ui.rerender(draw({ ...receipt, workspaceId: 'foreign' }));
  expect(screen.queryByRole('button')).toBeNull();
});

it('adapts the one starter question to the current task and actual learner evidence', () => {
  const pick = (step: PathStep, scene: 'read' | 'practice' | 'lab' | 'review' = 'read') =>
    suggestedQuestion('PECS', scene, step).question;
  expect(pick(pathBase)).toContain('PECS');
  expect(pick(pathBase, 'practice')).toContain('别透露答案');
  expect(pick({ ...pathBase, action: 'REPAIR' })).toContain('反例');
  expect(pick({ ...pathBase, due: true })).toContain('新题');
  expect(pick({ ...pathBase, independentCorrectFamilies: 1 })).toContain('真实项目');
  expect(pick(pathBase, 'lab')).toContain('预测');
  expect(pick(pathBase, 'review')).toContain('新题');
});
