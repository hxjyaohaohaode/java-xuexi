import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { api } from '../api';
import { Home } from './Home';
import { TestWorkspace, testConcept, testWorkspace, deferred } from '../test/workspace';
import type { PersonalCourseware } from '../types';

it('freezes selected private material versions and previews the outline before any model work can start', async () => {
  const context = {
    ...testWorkspace(['PRIVATE_DOCUMENT_LIBRARY', 'PERSONAL_COURSEWARE']),
    openClassroom: vi.fn(),
  };
  const plan = {
    id: 'plan-1',
    workspaceId: context.workspace.id,
    conceptId: testConcept.id,
    revision: 1,
    title: '泛型课堂',
    scenes: [
      { key: 'read', kind: 'READ', title: '先理解规则', body: '课程已发布的正文', prompt: '' },
      { key: 'code', kind: 'EXAMPLE', title: '观察代码', body: 'class Main {}', prompt: '' },
    ],
  } as PersonalCourseware;
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path.startsWith('/concepts?')) return { items: [testConcept] };
    if (path.endsWith('/learning-path')) return { steps: [] };
    if (path.endsWith('/artifacts')) return [];
    if (path.includes('/materials?'))
      return {
        items: [
          {
            id: 'material-1',
            artifactId: 'source-doc',
            title: '我的学习资料',
            excerpt: '资料正文',
            folder: '',
          },
        ],
      };
    throw Error(path);
  });
  const post = vi.spyOn(api, 'request').mockImplementation(async (path) => {
    if (path.endsWith('/context')) return { id: 'frozen-context' };
    if (path.includes('/courseware/')) return plan;
    throw Error(path);
  });
  const user = userEvent.setup();
  render(
    <TestWorkspace value={context}>
      <Home />
    </TestWorkspace>,
  );
  await user.click(await screen.findByRole('button', { name: '选择参考资料' }));
  await user.click(await screen.findByRole('checkbox', { name: /我的学习资料/ }));
  await user.click(screen.getByRole('button', { name: '确定 · 1 份' }));
  await user.type(screen.getByLabelText('描述你的学习目标'), '先让我预测，再解释泛型规则。');
  await user.click(screen.getByRole('button', { name: '查看学习大纲' }));
  await screen.findByRole('dialog', { name: '确认学习大纲' });
  expect(post).toHaveBeenNthCalledWith(1, `/workspaces/${context.workspace.id}/context`, 'POST', {
    artifactIds: ['source-doc'],
  });
  expect(post).toHaveBeenNthCalledWith(
    2,
    `/workspaces/${context.workspace.id}/courseware/${testConcept.id}`,
    'POST',
    expect.objectContaining({ snapshotId: 'frozen-context' }),
    { idempotent: true },
  );
  expect(post).toHaveBeenCalledTimes(2);
  await user.click(
    within(screen.getByRole('dialog', { name: '确认学习大纲' })).getByRole('button', {
      name: '进入课堂',
    }),
  );
  expect(context.openClassroom).toHaveBeenCalledWith(testConcept.id, 'read', undefined);
});

it('keeps the focused classroom control when the personalized recommendation arrives late', async () => {
  const route = deferred<{
    steps: { conceptId: string; title: string; code: string; destination: string }[];
  }>();
  const context = { ...testWorkspace(), openClassroom: vi.fn() };
  vi.spyOn(api, 'get').mockImplementation(async (path) => {
    if (path.startsWith('/concepts?')) return { items: [testConcept] };
    if (path.endsWith('/learning-path')) return route.promise;
    return [];
  });
  render(
    <TestWorkspace value={context}>
      <Home />
    </TestWorkspace>,
  );
  const section = within(screen.getByRole('region', { name: '继续学习' }));
  const entry = section.getByRole('button', { name: '进入课堂' });
  expect(entry).toBeDisabled();
  route.resolve({
    steps: [
      { conceptId: testConcept.id, title: testConcept.title, code: 'G12', destination: 'read' },
    ],
  });
  await section.findByText(/G12 ·/);
  expect(section.getByRole('button', { name: '进入课堂' })).toBe(entry);
  expect(entry).toBeEnabled();
  await userEvent.setup().click(entry);
  expect(context.openClassroom).toHaveBeenCalledWith(testConcept.id, 'read', undefined);
});
