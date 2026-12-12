import type { PathStep } from '../learningRoute';
import { Sparkles, CornerDownLeft, Paperclip } from 'lucide-react';
import { MentorAnswer } from '../components/MentorAnswer';
import { Bot, BookOpenCheck } from 'lucide-react';
import { ChoiceRail } from '../components/Interaction';
import { useEffect, useLayoutEffect, useState, useRef } from 'react';
import { ArrowUp, CirclePause, Play, Plus, Square, Workflow } from 'lucide-react';
import { api } from '../api';
import { useWorkspace, type ClassroomScene } from '../context';
import { MentorProposal } from '../components/MentorProposal';
import type { MentorIntent, Memory } from '../types';
import { useMutation, usePolling, useResource, useSessionDraft, useUnsavedChanges } from '../hooks';
import { readSaved, removeSaved, submitOnEnter, writeSaved } from '../state';
import {
  Badge,
  Empty,
  ErrorNotice,
  EvidenceList,
  Field,
  Loading,
  SectionTitle,
  Status,
} from '../components/ui';
import type { Concept, Context, Conversation, Page, Run, TutorRequest } from '../types';

const terminalTutor = ['COMPLETED', 'INSUFFICIENT_EVIDENCE', 'FAILED', 'CANCELLED'];
const terminalRun = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'];
export function Tutor() {
  const [tab, setTab] = useState<'conversation' | 'workflow'>('conversation');
  return (
    <>
      <SectionTitle eyebrow="" title="学习导师" />
      <div className="segments large" aria-label="导师模式">
        <button
          className={tab === 'conversation' ? 'selected' : ''}
          aria-pressed={tab === 'conversation'}
          onClick={() => setTab('conversation')}
        >
          导师对话
        </button>
        <button
          aria-pressed={tab === 'workflow'}
          className={tab === 'workflow' ? 'selected' : ''}
          onClick={() => setTab('workflow')}
        >
          证据工作流
        </button>
      </div>
      {tab === 'conversation' ? <ConversationPanel /> : <EvidenceWorkflow />}
    </>
  );
}
export function suggestedQuestion(
  topic: string,
  scene?: ClassroomScene,
  step?: Pick<PathStep, 'action' | 'due' | 'independentCorrectFamilies'>,
) {
  if (scene === 'lab')
    return {
      title: '先猜，再运行',
      question: '给我一个「' + topic + '」的最小例子，让我先预测结果。',
    };
  if (step?.due || scene === 'review')
    return {
      title: '还记得上次的判断吗？',
      question: '用一道新题检查我对「' + topic + '」的理解，先别给答案。',
    };
  if (step?.action === 'REPAIR')
    return {
      title: '换个条件再试试',
      question: '「' + topic + '」最容易忽略哪个条件？给我一对反例。',
    };
  if (step?.independentCorrectFamilies)
    return {
      title: '换个场景试试',
      question: '把「' + topic + '」放进一个真实项目，先问我怎么选。',
    };
  if (scene === 'practice')
    return { title: '卡在哪一步？', question: '给我一个判断「' + topic + '」的提示，别透露答案。' };
  return { title: '从一个问题开始', question: '能用一个例子讲清「' + topic + '」吗？' };
}
export function ConversationPanel({
  lesson,
  step,
  attemptId,
  discussion,
  onDiscussionLoaded,
  openActivity,
}: {
  openActivity?: (scene: ClassroomScene) => void;
  lesson?: Concept;
  step?: PathStep;
  attemptId?: string;
  discussion?: { id: string; text: string; attemptId?: string };
  onDiscussionLoaded?: () => void;
} = {}) {
  const { workspace, session, can, tick, refresh, classroomScene } = useWorkspace();
  const scope = [session.userId, workspace.id, ...(lesson ? [lesson.id] : [])].join('.');
  const prefix = lesson ? `【${lesson.code} · ${lesson.title}】\n` : '';
  const [intent, setIntent] = useState<MentorIntent>('GUIDE');
  const [includeHistory, setHistory] = useState(true);
  const guiding = intent === 'GUIDE';
  const maxLength = intent === 'PROFILE' ? 320 : 4000 - (guiding ? prefix.length : 0);
  const conversations = useResource<Page<Conversation>>(
    can('TUTOR_EVIDENCE_ONLY') && !lesson
      ? `/tutor/conversations?workspaceId=${workspace.id}&limit=100`
      : null,
    tick,
  );
  const [conversationId, setConversationId] = useState(() =>
    readSaved<string>(`tf.conversation.${scope}`, ''),
  );
  const [normalDraft, setNormalDraft] = useSessionDraft('tf.question.' + scope, '');
  const [profileDraft, setProfileDraft] = useSessionDraft('tf.profile-draft.' + scope, '');
  const [nextDraft, setNextDraft] = useSessionDraft('tf.next-draft.' + scope, '');
  const [question, setQuestion] =
    intent === 'PROFILE'
      ? ([profileDraft, setProfileDraft] as const)
      : intent === 'NEXT_STEP'
        ? ([nextDraft, setNextDraft] as const)
        : ([normalDraft, setNormalDraft] as const);
  useUnsavedChanges(!!(normalDraft.trim() || profileDraft.trim() || nextDraft.trim()));
  const [permittedAttempt, permitAttempt] = useState<string>();
  const includeAttempt = !!attemptId && permittedAttempt === attemptId;
  const [mode, setMode] = useState<'EVIDENCE_ONLY' | 'MODEL'>('EVIDENCE_ONLY');
  const [sourcePicker, showSources] = useState(false);
  const [sourceIds, setSources] = useState<string[]>([]);
  const docs = useResource<{ items: { artifactId: string; title: string }[] }>(
    sourcePicker && can('PRIVATE_DOCUMENT_LIBRARY')
      ? `/workspaces/${workspace.id}/materials?limit=100`
      : null,
    tick,
  );

  const starter = suggestedQuestion(lesson?.title || '本节', classroomScene, step);
  const [hintLevel, setHintLevel] = useState(1);
  const [poll, setPoll] = useState(0);
  const mutation = useMutation();
  const composer = useRef<HTMLTextAreaElement>(null);
  const [allTurns, setAllTurns] = useState(false);
  const [pendingTurn, setPendingTurn] = useState('');
  const turns = useRef<HTMLDivElement>(null);
  const consumed = useRef('');
  const [discussionNotice, setDiscussionNotice] = useState('');
  useLayoutEffect(() => {
    if (!discussion || consumed.current === discussion.id || mutation.busy) return;
    if (!guiding) {
      setIntent('GUIDE');
      return;
    }
    const combined = [question.trimEnd(), discussion.text].filter(Boolean).join('\n\n');
    if (combined.length > maxLength) {
      setDiscussionNotice('现有草稿与课堂讨论合并后超过字数上限。请先缩短草稿。');
      return;
    }
    consumed.current = discussion.id;
    setDiscussionNotice('');
    setQuestion(combined);
    permitAttempt(discussion.attemptId);
    onDiscussionLoaded?.();
    composer.current?.focus();
  }, [discussion, guiding, mutation.busy, question, maxLength, onDiscussionLoaded, setQuestion]);
  const detail = useResource<
    Conversation & { messages: TutorRequest[]; nextCursor: string | null }
  >(conversationId ? `/tutor/conversations/${conversationId}?limit=100` : null, poll + tick);
  useLayoutEffect(() => {
    if (!pendingTurn || !detail.data?.messages.some((m) => m.id === pendingTurn)) return;
    const row = Array.from(turns.current?.children || []).find(
      (node) => node.getAttribute('data-turn') === pendingTurn,
    );
    if (!row) return;
    if (lesson && turns.current)
      turns.current.scrollTop =
        row.getBoundingClientRect().top -
        turns.current.getBoundingClientRect().top +
        turns.current.scrollTop;
    else row.scrollIntoView?.({ block: 'nearest' });
    setPendingTurn('');
  }, [pendingTurn, detail.data, lesson]);
  const memories = useResource<Memory[]>(
    detail.data?.messages.some((m) => m.proposal?.intent === 'PROFILE')
      ? '/workspaces/' + workspace.id + '/memories'
      : null,
    tick,
  );
  useEffect(() => {
    if (!conversationId && conversations.data?.items[0])
      setConversationId(conversations.data.items[0].id);
  }, [conversations.data, conversationId]);
  useEffect(() => {
    if (conversationId) writeSaved(`tf.conversation.${scope}`, conversationId);
  }, [conversationId, workspace.id, session.userId]);
  usePolling(
    !!detail.data?.messages.some((message) => !terminalTutor.includes(message.status)),
    () => setPoll((value) => value + 1),
    detail.loading,
    !!detail.error,
    1200,
  );
  const messages = detail.data?.messages || [];
  const showLatestOnly = lesson && !allTurns && messages.length > 1;
  if (!can('TUTOR_EVIDENCE_ONLY'))
    return <Empty title="导师服务尚未启用">可以继续阅读和练习。</Empty>;
  const followUp = (text: string) => {
    if (mutation.busy) return;
    setIntent('GUIDE');
    const combined = [normalDraft.trimEnd(), text].filter(Boolean).join('\n\n');
    if (combined.length > 4000 - prefix.length) {
      setDiscussionNotice('草稿过长，请先缩短问题。');
      return;
    }
    setNormalDraft(combined);
    setDiscussionNotice('');
    composer.current?.focus();
  };
  const create = async () => {
    const conversation = await api.request<Conversation>(
      '/tutor/conversations',
      'POST',
      {
        workspaceId: workspace.id,
        releaseId: workspace.releaseId,
        title: ((lesson ? lesson.title + ' · ' : '') + (question.trim() || '课堂对话')).slice(
          0,
          120,
        ),
      },
      { idempotent: true },
    );
    return conversation.id;
  };
  const send = () => {
    const actualQuestion =
      question.trim() ||
      (intent === 'NEXT_STEP'
        ? '请根据本节学习记录建议下一步，说明我可能遇到的困难和验证方法。'
        : '');
    if (!actualQuestion || question.length > maxLength || mutation.busy) return;
    const selectedAttempt = guiding && includeAttempt ? attemptId : undefined;
    const focus = lesson
      ? {
          conceptId: lesson.id,
          scene: classroomScene || 'read',
          intent,
          includeHistory: guiding && includeHistory,
        }
      : undefined;
    const attachments = guiding ? sourceIds : [];
    const selection = JSON.stringify({ attachments, focus });
    void mutation.run(
      async () => {
        const key = `tf.tutor-preparing.${scope}`;
        type Preparation = {
          question: string;
          selectedAttempt?: string;
          selection: string;
          mode: string;
          hintLevel: number;
          conversationId?: string;
          snapshotId?: string;
        };
        let prepared = readSaved<Preparation>(key, {
          question,
          selectedAttempt,
          selection,
          mode,
          hintLevel,
          conversationId: conversationId || undefined,
        });
        if (
          prepared.selection !== selection ||
          prepared.question !== question ||
          prepared.selectedAttempt !== selectedAttempt ||
          prepared.mode !== mode ||
          prepared.hintLevel !== hintLevel ||
          (conversationId && prepared.conversationId !== conversationId)
        )
          prepared = {
            question,
            selectedAttempt,
            selection,
            mode,
            hintLevel,
            conversationId: conversationId || undefined,
          };
        if (!prepared.conversationId) {
          prepared.conversationId = await create();
          writeSaved(key, prepared);
        }
        const id = prepared.conversationId;
        writeSaved(`tf.conversation.${scope}`, id);
        if (!prepared.snapshotId) {
          const context = await api.request<Context>(
            `/workspaces/${workspace.id}/context`,
            'POST',
            {
              artifactIds: attachments,
              ...(selectedAttempt ? { attemptIds: [selectedAttempt] } : {}),
            },
          );
          prepared.snapshotId = context.id;
          writeSaved(key, prepared);
        }
        const request = await api.request<TutorRequest>(
          '/tutor/requests',
          'POST',
          {
            conversationId: id,
            snapshotId: prepared.snapshotId,
            mode,
            question: (guiding ? prefix : '') + actualQuestion,
            ...(focus ? { focus } : {}),
            ...(selectedAttempt ? { attemptId: selectedAttempt } : {}),
            hintLevel,
          },
          { idempotent: true },
        );
        removeSaved(key);
        return { id, request };
      },
      ({ id, request }) => {
        setAllTurns(false);
        setPendingTurn(request.id);
        setConversationId(id);
        if (guiding) {
          setSources([]);
          showSources(false);
          permitAttempt(undefined);
        }
        setIntent('GUIDE');
        setQuestion('');
        refresh();
        setPoll((n) => n + 1);
      },
    );
  };
  return (
    <div className={lesson ? 'lesson-conversation' : 'tutor-layout'}>
      {!lesson && (
        <aside className="conversation-list">
          <button
            className="wide"
            disabled={mutation.busy}
            onClick={() =>
              void mutation.run(create, (id) => {
                setConversationId(id);
                refresh();
              })
            }
          >
            <Plus size={16} />
            新建对话
          </button>
          <ErrorNotice error={conversations.error} retry={conversations.reload} />
          {conversations.data?.items.map((c) => (
            <button
              className={c.id === conversationId ? 'selected' : ''}
              disabled={mutation.busy}
              aria-pressed={c.id === conversationId}
              onClick={() => setConversationId(c.id)}
              key={c.id}
            >
              <strong>{c.title}</strong>
              <small>{new Date(c.createdAt).toLocaleDateString('zh-CN')}</small>
            </button>
          ))}
        </aside>
      )}
      <section className="conversation-main" data-task={intent}>
        {lesson && (
          <ChoiceRail className="coach-tabs" label="导师任务">
            {(
              [
                ['GUIDE', '问本节'],
                ['NEXT_STEP', '下一步'],
                ['PROFILE', '学习偏好'],
              ] as const
            ).map(([id, label]) => (
              <button
                type="button"
                key={id}
                aria-pressed={intent === id}
                disabled={mutation.busy}
                onClick={() => {
                  setIntent(id);
                  setDiscussionNotice('');
                  mutation.clearError();
                }}
              >
                {label}
              </button>
            ))}
          </ChoiceRail>
        )}
        <div ref={turns} className="messages" aria-live="polite" aria-label="导师回复">
          {detail.loading && !detail.data ? (
            <Loading />
          ) : messages.length ? (
            <>
              {(showLatestOnly ? messages.slice(0, 1) : messages).map((request) => (
                <TutorMessage
                  key={request.id}
                  request={request}
                  memories={memories.data}
                  openActivity={
                    lesson && request.proposal?.conceptId === lesson.id ? openActivity : undefined
                  }
                  followUp={lesson ? followUp : undefined}
                  onChange={() => {
                    setPoll((n) => n + 1);
                    refresh();
                  }}
                />
              ))}
              {lesson && messages.length > 1 && (
                <button
                  className="more-turns text-button"
                  type="button"
                  aria-expanded={allTurns}
                  onClick={() => {
                    if (allTurns && turns.current) turns.current.scrollTop = 0;
                    setAllTurns(!allTurns);
                  }}
                >
                  {allTurns ? '收起较早对话' : '较早对话 · ' + (messages.length - 1)}
                </button>
              )}
            </>
          ) : lesson ? (
            <div className="mentor-welcome">
              <Sparkles size={23} strokeWidth={1.6} />
              <h3>
                {intent === 'PROFILE'
                  ? '想怎样学？'
                  : intent === 'NEXT_STEP'
                    ? '接下来做什么？'
                    : starter.title}
              </h3>
              {guiding && (
                <button
                  type="button"
                  disabled={mutation.busy}
                  onClick={() => followUp(starter.question)}
                >
                  {starter.question}
                  <CornerDownLeft size={15} />
                </button>
              )}
              {intent === 'NEXT_STEP' && (
                <button type="button" disabled={mutation.busy} onClick={send}>
                  {step?.due
                    ? '看看该复习什么'
                    : step?.gradedAttempts
                      ? '根据作答安排下一步'
                      : '帮我选一个起点'}{' '}
                  <CornerDownLeft size={15} />
                </button>
              )}
            </div>
          ) : !guiding ? null : (
            <Empty title="从一个具体疑问开始">
              例如，为什么 List&lt;Integer&gt; 不能赋给 List&lt;Number&gt;？
            </Empty>
          )}
        </div>
        <div className="mentor-dock">
          <div className="conversation-toolbar">
            <Field label="回答方式">
              <select
                value={mode}
                disabled={mutation.busy}
                onChange={(e) => setMode(e.target.value as 'EVIDENCE_ONLY' | 'MODEL')}
              >
                <option value="EVIDENCE_ONLY">课程讲解</option>
                <option value="MODEL" disabled={!can('TUTOR_MODEL')}>
                  模型导师
                </option>
              </select>
            </Field>
            {guiding && (
              <Field label="提示深度">
                <select
                  disabled={mutation.busy}
                  value={hintLevel}
                  onChange={(e) => setHintLevel(Number(e.target.value))}
                >
                  <option value={0}>方向提示</option>
                  <option value={1}>相关规则</option>
                  <option value={2}>关键步骤</option>
                  <option value={3}>详细解释</option>
                  <option value={4}>完整帮助</option>
                </select>
              </Field>
            )}
          </div>
          {lesson && guiding && (
            <div className="mentor-actions" role="group" aria-label="本节指导方式">
              {(
                [
                  [
                    '启发提问',
                    0,
                    '请围绕「' +
                      lesson.title +
                      '」先问我一个需要预测的问题，等我回答再给下一步，不要直接给结论。',
                  ],
                  [
                    '对照反例',
                    3,
                    '用「' +
                      lesson.title +
                      '」的两段 Java 17 代码，只改一处，先让我判断哪一段不能通过编译，再解释适用边界。',
                  ],
                  [
                    classroomScene === 'lab'
                      ? '检查实验'
                      : classroomScene === 'review'
                        ? '复盘追问'
                        : '检查思路',
                    2,
                    classroomScene === 'lab'
                      ? '用最小实验检验这条规则，先让我预测编译和运行结果。'
                      : classroomScene === 'review'
                        ? '请根据我提供的判断，先追问一个薄弱条件，再安排一次不看答案的延迟复练。'
                        : '请逐步检查我对「' +
                          lesson.title +
                          '」的判断。指出我需要验证的第一个条件，等我解释，再建议下一步。',
                  ],
                ] as const
              ).map(([label, level, prompt]) => (
                <button
                  key={label}
                  type="button"
                  disabled={mutation.busy}
                  onClick={() => {
                    const combined = [question.trimEnd(), prompt].filter(Boolean).join('\n\n');
                    if (combined.length > maxLength) {
                      setDiscussionNotice('草稿过长，请先缩短问题。');
                      return;
                    }
                    setQuestion(combined);
                    setHintLevel(level);
                    setDiscussionNotice('');
                    composer.current?.focus();
                  }}
                >
                  {label}
                </button>
              ))}
              {can('PRIVATE_DOCUMENT_LIBRARY') && (
                <button
                  type="button"
                  aria-label={sourceIds.length ? '附资料 · ' + sourceIds.length : '附资料'}
                  title="附资料"
                  aria-expanded={sourcePicker}
                  disabled={mutation.busy}
                  onClick={() => showSources(!sourcePicker)}
                >
                  <Paperclip size={15} />
                  <span>附资料{sourceIds.length ? ' · ' + sourceIds.length : ''}</span>
                </button>
              )}
            </div>
          )}
          {guiding && sourcePicker && (
            <div className="mentor-sources">
              <ErrorNotice error={docs.error} retry={docs.reload} />
              {docs.loading ? (
                <Loading />
              ) : docs.data?.items.length ? (
                docs.data.items.map((item) => (
                  <label key={item.artifactId}>
                    <input
                      type="checkbox"
                      checked={sourceIds.includes(item.artifactId)}
                      disabled={
                        mutation.busy ||
                        (sourceIds.length >= 4 && !sourceIds.includes(item.artifactId))
                      }
                      onChange={(e) =>
                        setSources(
                          e.target.checked
                            ? [...sourceIds, item.artifactId]
                            : sourceIds.filter((id) => id !== item.artifactId),
                        )
                      }
                    />
                    {item.title}
                  </label>
                ))
              ) : (
                <p>可在资料库上传文档。</p>
              )}
              {guiding && !!sourceIds.length && (
                <button type="button" disabled={mutation.busy} onClick={() => setSources([])}>
                  清空附件
                </button>
              )}
            </div>
          )}
          {guiding && !!sourceIds.length && (
            <small>
              已附 {sourceIds.length} 份资料。
              {mode === 'MODEL' ? '已选资料的正文摘录会发送给配置的模型。' : '附件仅作引用。'}
            </small>
          )}
          {guiding && attemptId && lesson && (
            <label className="lesson-attach">
              <input
                type="checkbox"
                checked={includeAttempt}
                disabled={mutation.busy}
                onChange={(e) => permitAttempt(e.target.checked ? attemptId : undefined)}
              />
              附上本节最近一次关联作答
            </label>
          )}
          {mode === 'MODEL' && (
            <div className="provider-disclosure">
              {guiding ? (
                <>
                  {lesson && (
                    <label className="lesson-attach">
                      <input
                        type="checkbox"
                        checked={includeHistory}
                        disabled={mutation.busy}
                        onChange={(e) => setHistory(e.target.checked)}
                      />
                      关联最近提问
                    </label>
                  )}
                  <details>
                    <summary>发送范围</summary>问题、课程依据、目标与记忆摘要、主动附上的内容
                    {!lesson ? '和最多 4 个历史模型提问' : ''}。
                  </details>
                </>
              ) : (
                <>
                  <details>
                    <summary>发送范围</summary>本次要求、章节和课程依据
                    {intent === 'NEXT_STEP' ? '，以及本节学习记录摘要' : ''}。
                  </details>
                </>
              )}
            </div>
          )}
          <ErrorNotice error={detail.error} retry={detail.reload} />
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <label className="sr-only" htmlFor="tutor-question">
              输入你的问题
            </label>
            {discussionNotice && <p role="status">{discussionNotice}</p>}
            <textarea
              ref={composer}
              id="tutor-question"
              disabled={mutation.busy}
              rows={2}
              value={question}
              maxLength={maxLength}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (submitOnEnter(e)) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder={
                intent === 'PROFILE'
                  ? '例如，我熟悉篮球，先让我预测，再对照一行代码。'
                  : intent === 'NEXT_STEP'
                    ? '例如，只有 5 分钟，先做什么？'
                    : '这一节，你想问什么？'
              }
            />
            <div className="row spread">
              {question.length > maxLength - 80 && (
                <span className="muted small">
                  {question.length}/{maxLength}
                </span>
              )}
              <button
                className="primary"
                aria-label="发送问题"
                disabled={mutation.busy || (intent !== 'NEXT_STEP' && !question.trim())}
              >
                {mutation.busy ? '提交中…' : <ArrowUp size={20} />}
              </button>
            </div>
          </form>
          <ErrorNotice error={mutation.error} />
        </div>
      </section>
    </div>
  );
}
function TutorMessage({
  request,
  onChange,
  openActivity,
  followUp,
  memories,
}: {
  memories: Memory[] | null;
  request: TutorRequest;
  onChange: () => void;
  openActivity?: (scene: ClassroomScene) => void;
  followUp?: (text: string) => void;
}) {
  const { navigate, refresh } = useWorkspace();
  const mutation = useMutation();
  const courseReviewed =
    request.mode === 'MODEL' && request.limitations?.startsWith('课程已审订的核对依据');
  const isAdvice =
    request.sourceState === 'CURRENT' &&
    request.status === 'COMPLETED' &&
    request.proposal?.intent === 'NEXT_STEP';
  const defaultAdvice =
    isAdvice &&
    request.question === '请根据本节学习记录建议下一步，说明我可能遇到的困难和验证方法。';
  return (
    <article className="conversation-turn" data-advice={defaultAdvice} data-turn={request.id}>
      <div className="user-message">
        <p>
          {defaultAdvice ? '下一步学什么？' : request.question.replace(/^【G\d+ · [^】]+】\n/, '')}
        </p>
      </div>
      <div className="tutor-message">
        <div className="row spread">
          <strong className="answer-identity">
            {request.mode === 'EVIDENCE_ONLY' ? (
              <>
                <BookOpenCheck size={16} />
                课程讲解
              </>
            ) : (
              <>
                <Bot size={16} />
                模型导师
              </>
            )}
          </strong>
          {request.status !== 'COMPLETED' && <Status value={request.status} />}
        </div>
        {request.sourceState === 'STALE' ? (
          <div className="notice warning">
            关联快照或来源已失效，旧回答已隐藏。请用当前上下文重新提问。
          </div>
        ) : isAdvice ? null : request.answer ? (
          courseReviewed ? (
            <>
              <aside className="examined-source" aria-label="课程核对依据">
                <MentorAnswer text={request.limitations!} />
              </aside>
              <details>
                <summary>查看模型原始讲解（待核对）</summary>
                <MentorAnswer
                  text={request.answer}
                  local={request.mode === 'EVIDENCE_ONLY'}
                  followUp={followUp}
                />
              </details>
            </>
          ) : (
            <MentorAnswer
              text={request.answer}
              local={request.mode === 'EVIDENCE_ONLY'}
              followUp={followUp}
            />
          )
        ) : !terminalTutor.includes(request.status) ? (
          <Loading
            label={
              request.status === 'QUEUED'
                ? '已收到，正在排队…'
                : request.mode === 'MODEL'
                  ? '正在等待模型回复…'
                  : '正在查阅课程…'
            }
          />
        ) : request.status === 'INSUFFICIENT_EVIDENCE' ? (
          <p>暂时找不到对应内容。试试具体的泛型术语。</p>
        ) : request.status === 'CANCELLED' ? (
          <p className="muted">此请求已取消，不会展示迟到的回答。</p>
        ) : (
          <p className="muted">
            {request.errorCode?.startsWith('TUTOR_TOOL_')
              ? '模型返回的操作未通过校验，未应用任何改动。'
              : request.errorCode === 'TUTOR_CONTEXT_TOO_LARGE'
                ? '上下文超出模型窗口，请减少资料或缩短当前提问。'
                : '本次未产生回答，可从课程原文继续学习。'}
          </p>
        )}
        {request.sourceState === 'CURRENT' &&
          request.status === 'COMPLETED' &&
          request.proposal && (
            <MentorProposal
              proposal={request.proposal}
              requestId={request.id}
              memories={memories}
              openActivity={openActivity}
              followUp={followUp}
            />
          )}
        {request.sourceState !== 'STALE' && request.evidenceRefs.length > 0 && (
          <details>
            <summary>来源 · {request.evidenceRefs.length}</summary>
            <EvidenceList items={request.evidenceRefs} compact />
          </details>
        )}
        {request.mode === 'MODEL' &&
          request.limitations &&
          !courseReviewed &&
          !request.proposal && (
            <details>
              <summary>回答说明</summary>
              <p>{request.limitations}</p>
            </details>
          )}
        {request.usage.billingState === 'UNKNOWN' && (
          <div className="notice warning">
            供应商是否已消耗额度尚不确定，保留预留额度。系统不会自动重试此模型请求。
          </div>
        )}
        {request.status === 'COMPLETED' && request.sourceState === 'CURRENT' && (
          <button
            className="save-reply text-button"
            aria-label="保存为学习文档"
            disabled={mutation.busy}
            onClick={() =>
              void mutation.run(
                () =>
                  api.request<{ artifactId: string }>(
                    `/tutor/requests/${request.id}/document`,
                    'POST',
                    { title: request.question.slice(0, 120) || '导师学习文档' },
                    { idempotent: true },
                  ),
                (result) => {
                  refresh();
                  navigate('studio', result.artifactId);
                },
              )
            }
          >
            保存
          </button>
        )}
        {!terminalTutor.includes(request.status) && (
          <button
            disabled={mutation.busy}
            onClick={() =>
              void mutation.run(
                () =>
                  api.request(`/tutor/requests/${request.id}/cancel`, 'POST', {
                    expectedEpoch: request.epoch,
                  }),
                onChange,
              )
            }
          >
            <Square size={14} />
            取消这个请求
          </button>
        )}
        <ErrorNotice error={mutation.error} />
      </div>
    </article>
  );
}
function EvidenceWorkflow() {
  const { workspace, session, events, refresh, can } = useWorkspace();
  const key = `tf.run.${session.userId}.${workspace.id}`;
  const [query, setQuery] = useSessionDraft(
    `tf.workflow-question.${session.userId}.${workspace.id}`,
    'PECS 的读取与写入边界',
  );
  const [runId, setRunId] = useState(() => readSaved<string>(key, ''));
  const [poll, setPoll] = useState(0);
  const mutation = useMutation();
  const result = useResource<Run>(runId ? `/agent-runs/${runId}` : null, poll);
  const run = result.data;
  useEffect(() => {
    if (!runId) {
      const ids = events
        .map((e) => (typeof e.data.runId === 'string' ? e.data.runId : ''))
        .filter(Boolean);
      if (ids.length) setRunId(ids[ids.length - 1]);
    }
  }, [events, runId]);
  useEffect(() => {
    if (runId) writeSaved(key, runId);
  }, [runId, key]);
  usePolling(
    !!run && !terminalRun.includes(run.status) && run.status !== 'PAUSED',
    () => setPoll((value) => value + 1),
    result.loading,
    !!result.error,
  );
  const launch = () =>
    mutation.run(
      async () => {
        const preparationKey = `${key}.preparing`;
        let prepared = readSaved<{ query: string; goalId?: string; snapshotId?: string }>(
          preparationKey,
          { query },
        );
        if (prepared.query !== query) prepared = { query };
        if (!prepared.goalId) {
          const goal = await api.request<{ id: string }>(
            `/workspaces/${workspace.id}/goals`,
            'POST',
            { text: query, acceptance: ['用当前发布课程的来源形成可追溯证据摘要'] },
            { idempotent: true },
          );
          prepared.goalId = goal.id;
          writeSaved(preparationKey, prepared);
        }
        if (!prepared.snapshotId) {
          const context = await api.request<Context>(`/workspaces/${workspace.id}/context`, 'POST');
          prepared.snapshotId = context.id;
          writeSaved(preparationKey, prepared);
        }
        const run = await api.request<Run>(
          `/workspaces/${workspace.id}/evidence-runs`,
          'POST',
          { goalId: prepared.goalId, snapshotId: prepared.snapshotId, query },
          { idempotent: true },
        );
        removeSaved(preparationKey);
        return run;
      },
      (r) => {
        setRunId(r.id);
        refresh();
        setPoll((n) => n + 1);
      },
    );
  const command = (kind: string) =>
    run &&
    mutation.run(
      () =>
        api.request<Run>(`/agent-runs/${run.id}/commands`, 'POST', {
          kind,
          expectedPlanRevision: run.planRevision,
          expectedRunEpoch: run.runEpoch,
        }),
      () => {
        setPoll((n) => n + 1);
        refresh();
      },
    );
  return (
    <div className="workflow-layout">
      <section className="panel">
        <h2>
          <Workflow size={20} />
          课程证据工作流
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void launch();
          }}
        >
          <Field label="你要追溯的问题">
            <textarea
              rows={4}
              required
              maxLength={500}
              value={query}
              disabled={mutation.busy}
              onChange={(e) => setQuery(e.target.value)}
            />
          </Field>
          <button
            className="primary"
            disabled={mutation.busy || !can('LOCAL_EVIDENCE_WORKFLOW') || !query.trim()}
          >
            {mutation.busy ? '正在创建快照与任务…' : '启动证据工作流'}
          </button>
        </form>
        <ErrorNotice error={mutation.error} />
      </section>
      <section className="panel">
        <div className="row spread">
          <h2>执行状态</h2>
          {run && <Status value={run.status} />}
        </div>
        <ErrorNotice error={result.error} retry={result.reload} />
        {result.loading && !run ? (
          <Loading />
        ) : run ? (
          <>
            <dl className="run-metadata">
              <div>
                <dt>计划版本</dt>
                <dd>{run.planRevision}</dd>
              </div>
              <div>
                <dt>运行世代</dt>
                <dd>{run.runEpoch}</dd>
              </div>
              <div>
                <dt>已成功步骤</dt>
                <dd>
                  {run.steps.filter((s) => s.status === 'SUCCEEDED').length} / {run.steps.length}
                </dd>
              </div>
            </dl>
            <ol className="run-steps">
              {run.steps.map((step, index) => (
                <li key={step.id}>
                  <span className={`step-number ${step.status === 'SUCCEEDED' ? 'done' : ''}`}>
                    {index + 1}
                  </span>
                  <div>
                    <strong>{step.role}</strong>
                    <small>
                      {step.key} · 尝试 {step.attempts} 次{step.required ? ' · 必需步骤' : ''}
                    </small>
                    {step.outputRefs.length > 0 && (
                      <small>输出引用 {step.outputRefs.length} 条</small>
                    )}
                  </div>
                  <Status value={step.status} />
                </li>
              ))}
            </ol>
            <div className="row wrap">
              {run.status === 'PAUSED' ? (
                <button disabled={mutation.busy} onClick={() => void command('RESUME')}>
                  <Play size={15} />
                  继续
                </button>
              ) : (
                !terminalRun.includes(run.status) && (
                  <button disabled={mutation.busy} onClick={() => void command('PAUSE')}>
                    <CirclePause size={15} />
                    暂停
                  </button>
                )
              )}
              {!terminalRun.includes(run.status) && (
                <button disabled={mutation.busy} onClick={() => void command('CANCEL')}>
                  <Square size={15} />
                  取消任务
                </button>
              )}
              <button className="text-button" onClick={result.reload}>
                刷新服务端状态
              </button>
            </div>
            {run.limitations.map((limit) => (
              <p className="muted small" key={limit}>
                {limit}
              </p>
            ))}
            {run.status === 'COMPLETED' && (
              <p className="confirmed">任务已完成。生成的源稿可在“作品与错题集”中查看。</p>
            )}
            <p className="muted small">任务 ID：{run.id}</p>
          </>
        ) : (
          <Empty title="尚未选择证据任务">可以随时暂停或取消。</Empty>
        )}
      </section>
    </div>
  );
}
