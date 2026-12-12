import { CodeBlock } from './Code';
import { useState } from 'react';
import { api } from '../api';
import { classroomScenes, useWorkspace, type ClassroomScene } from '../context';
import { useMutation, useSessionDraft } from '../hooks';
import { sceneNames } from '../learningRoute';
import type { ClassroomProposal, Memory } from '../types';
import { ErrorNotice } from './ui';

type Props = {
  proposal: ClassroomProposal;
  requestId: string;
  memories: Memory[] | null;
  openActivity?: (scene: ClassroomScene) => void;
  followUp?: (question: string) => void;
};
export function MentorProposal({ proposal, requestId, openActivity, followUp, memories }: Props) {
  const { workspace, session, refresh } = useWorkspace();
  const mutation = useMutation();
  const [value, setValue] = useState(proposal.value);
  const [savedId, setSaved] = useSessionDraft<string | null>(
    'tf.profile-confirm.' + session.userId + '.' + workspace.id + '.' + requestId,
    null,
  );
  const remembered = memories?.find((m) => m.id === savedId);
  const saved = remembered?.status === 'ACTIVE' ? remembered : null;
  const [removed, setRevoked] = useState(false);
  const revoked = removed || remembered?.status === 'REVOKED';
  const signal =
    proposal.intent === 'NEXT_STEP' &&
    /^本节已判分 (\d+) 次，独立答对 (\d+) 个题组。([\s\S]+)$/.exec(proposal.basis);
  const scene = classroomScenes.find((s) => s === proposal.value);
  return (
    <div className="mentor-proposal">
      {proposal.intent === 'NEXT_STEP' && scene && (
        <h3>
          {scene === 'lab'
            ? '动手验证'
            : scene === 'practice'
              ? '再练一道'
              : scene === 'review'
                ? '回顾与订正'
                : scene === 'read'
                  ? '从讲义开始'
                  : sceneNames[scene]}
        </h3>
      )}
      {signal ? (
        <>
          <div className="mentor-stats" role="group" aria-label="本节学习依据">
            <span>
              本节已判分 <b>{signal[1]}</b> 次，
            </span>
            <span>
              独立答对 <b>{signal[2]}</b> 个题组。
            </span>
          </div>
          <p>{signal[3]}</p>
        </>
      ) : (
        <p>{proposal.basis}</p>
      )}
      {proposal.intent === 'NEXT_STEP' && scene && (
        <>
          {openActivity ? (
            <button className="primary" type="button" onClick={() => openActivity(scene)}>
              前往{sceneNames[scene]}
            </button>
          ) : (
            <strong>建议活动 · {sceneNames[scene]}</strong>
          )}
          {followUp && (
            <button
              type="button"
              className="text-button"
              onClick={() =>
                followUp(
                  '我暂时不方便做「' +
                    sceneNames[scene] +
                    '」。请换一种能在五分钟内验证理解的方法。',
                )
              }
            >
              换个学法
            </button>
          )}
        </>
      )}
      {proposal.intent === 'PROFILE' &&
        (savedId && !remembered ? (
          <small>偏好已提交，当前状态请在「笔记与记忆」核对。</small>
        ) : saved ? (
          <>
            <strong>已加入工作空间记忆</strong>
            <p>{saved.summary}</p>
            <button
              type="button"
              disabled={mutation.busy}
              onClick={() =>
                void mutation.run(
                  () =>
                    api.request('/memories/' + saved.id + '/revoke', 'POST', {
                      expectedRevision: saved.revision,
                    }),
                  () => {
                    setSaved(null);
                    setRevoked(true);
                    refresh();
                  },
                )
              }
            >
              撤回这条偏好
            </button>
          </>
        ) : (
          <>
            <label>
              学习偏好草稿
              <textarea
                value={value}
                rows={3}
                maxLength={320}
                disabled={mutation.busy}
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
            {revoked && <small>已撤回。</small>}
            <button
              type="button"
              disabled={!value.trim() || mutation.busy}
              onClick={() =>
                void mutation.run(
                  () =>
                    api.request<Memory>(
                      '/workspaces/' + workspace.id + '/memories',
                      'POST',
                      { summary: value.trim() },
                      { idempotent: true },
                    ),
                  (memory) => {
                    setSaved(memory.id);
                    setRevoked(false);
                    refresh();
                  },
                )
              }
            >
              确认保存偏好
            </button>
          </>
        ))}
      {proposal.intent === 'REVIEW_JAVA' && <p>{proposal.value}</p>}
      {(proposal.intent === 'WRITE_JAVA' || proposal.intent === 'COMPLETE_JAVA') && (
        <CodeBlock source={proposal.value} compact />
      )}
      <ErrorNotice error={mutation.error} />
    </div>
  );
}
