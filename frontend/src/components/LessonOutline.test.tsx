import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { LessonOutline } from './LessonOutline';
import { api, ApiError } from '../api';
import type { PersonalCourseware } from '../types';

it('keeps the human arrangement after a stale-version conflict and sends the immutable base version', async () => {
  const plan = {
    id: 'plan',
    workspaceId: 'space',
    conceptId: 'concept',
    title: '我的课堂',
    revision: 4,
    scenes: [
      { key: 'a', kind: 'READ', title: '规则', body: '正文' },
      { key: 'b', kind: 'PRACTICE', title: '练习', body: '任务' },
    ],
  } as PersonalCourseware;
  const save = vi.fn();
  const post = vi
    .spyOn(api, 'request')
    .mockRejectedValue(new ApiError(409, 'CONFLICT', '课件已经更新，请保留当前编排并重新打开。'));
  const user = userEvent.setup();
  render(<LessonOutline plan={plan} onSaved={save} />);
  await user.click(screen.getByRole('button', { name: '下移活动 1' }));
  await user.click(screen.getByRole('button', { name: '保存大纲' }));
  await screen.findByText('课件已经更新，请保留当前编排并重新打开。');
  expect(post).toHaveBeenCalledWith(
    '/workspaces/space/courseware/concept/arrange',
    'POST',
    { planId: 'plan', expectedRevision: 4, sceneKeys: ['b', 'a'] },
    { idempotent: true },
  );
  expect(save).not.toHaveBeenCalled();
  expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('练习');
  expect(screen.getByRole('button', { name: '保存大纲' })).toBeEnabled();
});
