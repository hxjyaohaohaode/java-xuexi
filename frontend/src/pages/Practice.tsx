import { CodeEditor } from '../components/Code';
import { useEffect, useState } from 'react';
import { ArrowRight, BookMarked, CheckCircle2 } from 'lucide-react';
import { api } from '../api';
import { useWorkspace } from '../context';
import { useMutation, usePolling, useResource, useSessionDraft } from '../hooks';
import { starterSource } from '../components/Compiler';
import { readSaved, writeSaved } from '../state';
import { Badge, Empty, ErrorNotice, Field, Loading, Status } from '../components/ui';
import type { Artifact, Attempt, Concept, Exercise, Page } from '../types';
import { exerciseAnswerKind, validTextAnswer } from '../answers';
import { TextAnswer } from '../components/TextAnswer';

const reviewFocus: Record<string, string> = {
  GENERIC_CHECK_STAGE: '编译期与运行期',
  STATIC_TYPE_PARAMETER: '静态成员与类类型参数',
  INTERFACE_SUBSTITUTION: '接口类型参数替换',
  METHOD_TYPE_SCOPE: '方法类型参数的作用域',
  INFERENCE_CONSTRAINT: '类型推断的约束条件',
  GENERIC_INVARIANCE: '泛型不变性',
  BOUND_MEMBERS: '上界允许访问的成员',
  INTERSECTION_ORDER: '类与接口的边界顺序',
  WILDCARD_MUTABILITY: '未知类型与可变性',
  EXTENDS_WRITE: '上界通配符的写入限制',
  SUPER_READ_WRITE: '下界通配符的读写条件',
  PECS_DIRECTION: '复制时源与目标的方向',
  WILDCARD_CAPTURE: '捕获未知类型',
  ERASURE_BRIDGE: '擦除与桥接方法',
  REIFIABLE_ARRAY: '可具体化类型与数组',
  RAW_HEAP_POLLUTION: '原始类型与堆污染',
  GENERIC_RUNTIME_CHECKS: '运行时可用的类型信息',
  PARAMETERIZED_CLASS_IDENTITY: '参数化类型与运行时类',
  RECURSIVE_BOUND: '递归上界',
  WILDCARD_NULL: '未知元素类型与 null',
  PECS_ARGUMENT: '写入目标可接受的实参',
  SUPER_READ: '下界通配符的读取类型',
  BOUND_ORDER: '多重边界的声明顺序',
  CAPTURE_RELATION: '通配符捕获与类型关联',
  ERASURE_BOUND: '擦除时的左边界',
  SAFEVARARGS_NOT_PROOF: '可变参数的安全条件',
  GENERIC_METHOD_DECLARATION: '泛型方法声明',
  GENERIC_INTERFACE_CONTRACT: '泛型接口的实现约束',
  INFERENCE_BOUND: '类型推断与上界',
  INSTANCEOF_VERSION_BOUNDARY: 'Java 17 的 instanceof 规则',
};

export function Practice() {
  const { workspace, selection, tick, events, session, navigate } = useWorkspace();
  const [conceptId, setConceptId] = useState(selection);
  const [exerciseId, setExerciseId] = useState('');
  const concepts = useResource<{ items: Concept[] }>(`/concepts?releaseId=${workspace.releaseId}`);
  const exercises = useResource<Page<Exercise>>(
    `/exercises?releaseId=${workspace.releaseId}&limit=100${conceptId ? `&conceptId=${conceptId}` : ''}`,
  );
  const [attemptIds, setAttemptIds] = useState<string[]>(() =>
    readSaved(`tf.attempts.${session.userId}.${workspace.id}`, []),
  );
  const persistedAttempts = useResource<Attempt[]>(`/workspaces/${workspace.id}/attempts`, tick);
  useEffect(() => {
    if (persistedAttempts.data)
      setAttemptIds((p) =>
        [
          ...new Set([
            ...p,
            ...persistedAttempts
              .data!.slice()
              .reverse()
              .map((a) => a.id),
          ]),
        ].slice(-100),
      );
  }, [persistedAttempts.data]);
  useEffect(() => {
    setConceptId(selection);
    setExerciseId('');
  }, [selection]);
  useEffect(() => {
    const ids = events
      .map((e) => (typeof e.data.attemptId === 'string' ? e.data.attemptId : ''))
      .filter(Boolean);
    if (ids.length)
      setAttemptIds((previous) => {
        const next = [...new Set([...previous, ...ids])].slice(-40);
        writeSaved(`tf.attempts.${session.userId}.${workspace.id}`, next);
        return next;
      });
  }, [events, session.userId, workspace.id]);
  const selected =
    exercises.data?.items.find((e) => e.id === exerciseId) || exercises.data?.items[0];
  const remember = (a: Attempt) =>
    setAttemptIds((previous) => {
      const next = [...new Set([...previous, a.id])].slice(-40);
      writeSaved(`tf.attempts.${session.userId}.${workspace.id}`, next);
      return next;
    });
  return (
    <>
      <h1 className="practice-heading">练习与反馈</h1>
      <div className="practice-layout">
        <aside className="practice-list">
          {selected && (
            <label className="question-switch">
              <span>切换题目</span>
              <select value={selected.id} onChange={(e) => setExerciseId(e.target.value)}>
                {exercises.data?.items.map((ex, i) => (
                  <option key={ex.id} value={ex.id}>
                    {i + 1} / {exercises.data?.items.length} · {ex.prompt.slice(0, 58)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Field label="按概念筛选">
            <select
              value={conceptId}
              onChange={(e) => {
                setConceptId(e.target.value);
                setExerciseId('');
              }}
            >
              <option value="">全部概念</option>
              {concepts.data?.items.map((c) => (
                <option value={c.id} key={c.id}>
                  {c.code} · {c.title}
                </option>
              ))}
            </select>
          </Field>
          <ErrorNotice error={concepts.error} retry={concepts.reload} />
          <ErrorNotice error={exercises.error} retry={exercises.reload} />
          {exercises.loading ? (
            <Loading />
          ) : (
            exercises.data?.items.map((exercise, i) => (
              <button
                title={exercise.prompt}
                className={`exercise-nav ${exercise.id === selected?.id ? 'selected' : ''}`}
                aria-current={exercise.id === selected?.id ? 'true' : undefined}
                key={exercise.id}
                onClick={() => setExerciseId(exercise.id)}
              >
                <span>{String(i + 1).padStart(2, '0')}</span>
                <div>
                  {exercise.prompt.slice(0, 84)}
                  {exercise.prompt.length > 84 ? '…' : ''}
                </div>
              </button>
            ))
          )}
        </aside>
        <section>
          {selected ? (
            <Question
              key={`${selected.id}:${selected.revision}`}
              exercise={selected}
              onAttempt={remember}
            />
          ) : (
            !exercises.loading && (
              <Empty title="这个范围还没有练习">切换概念或查看全部已发布练习。</Empty>
            )
          )}
        </section>
      </div>
      <section
        className="recent-attempts"
        aria-label="作答记录"
        aria-busy={persistedAttempts.loading}
      >
        <div className="row spread">
          {attemptIds.length > 0 && <h2>最近作答</h2>}
          <button className="text-button" onClick={() => navigate('progress')}>
            复习安排 <ArrowRight size={15} />
          </button>
        </div>
        <ErrorNotice error={persistedAttempts.error} retry={persistedAttempts.reload} />
        {attemptIds.length ? (
          <div className="attempt-history">
            {[...attemptIds]
              .reverse()
              .slice(0, 8)
              .map((id) => (
                <AttemptHistory
                  key={id}
                  id={id}
                  tick={tick}
                  onPractice={(id) => {
                    setConceptId('');
                    setExerciseId(id);
                  }}
                />
              ))}
          </div>
        ) : null}
      </section>
    </>
  );
}
export function Question({
  exercise,
  onAttempt,
  feedbackActions,
  onDiscussHint,
}: {
  exercise: Exercise;
  onAttempt: (attempt: Attempt) => void;
  feedbackActions?: (attempt: Attempt) => React.ReactNode;
  onDiscussHint?: (hint: string) => void;
}) {
  const { workspace, session, refresh, navigate, can } = useWorkspace();
  const [options, setOptions] = useSessionDraft<string[]>(
    `tf.answer.${session.userId}.${workspace.id}.${exercise.id}.${exercise.revision}`,
    [],
  );
  const [source, setSource] = useSessionDraft(
    `tf.answer-code.${session.userId}.${workspace.id}.${exercise.id}.${exercise.revision}`,
    starterSource,
  );
  const [textAnswer, setTextAnswer] = useSessionDraft(
    `tf.answer-text.${session.userId}.${workspace.id}.${exercise.id}.${exercise.revision}`,
    '',
  );
  const answerKind = exerciseAnswerKind(exercise);
  const [hintLevel, setHintLevel] = useSessionDraft(
    `tf.hint-level.${session.userId}.${workspace.id}.${exercise.id}.${exercise.revision}`,
    0,
  );
  const [hint, setHint] = useSessionDraft(
    `tf.hint.${session.userId}.${workspace.id}.${exercise.id}.${exercise.revision}`,
    '',
  );
  const [attempt, setAttempt] = useSessionDraft<Attempt | null>(
    `tf.answer-result.${session.userId}.${workspace.id}.${exercise.id}.${exercise.revision}`,
    null,
  );
  const mutation = useMutation();
  const notebook = useMutation();
  const hints = useMutation();
  const [poll, setPoll] = useState(0);
  const pending = !!attempt && ['PENDING', 'QUEUED', 'RUNNING'].includes(attempt.status);
  const result = useResource<Attempt>(pending ? `/attempts/${attempt!.id}` : null, poll);
  useEffect(() => {
    if (result.data && result.data.id === attempt?.id && result.data.status !== attempt.status) {
      setAttempt(result.data);
      onAttempt(result.data);
      refresh();
    }
  }, [result.data, attempt]);
  usePolling(pending, () => setPoll((value) => value + 1), result.loading, !!result.error);
  const sourceBytes = new TextEncoder().encode(source).byteLength;
  const submit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void mutation.run(
      () =>
        api.request<Attempt>(
          '/attempts',
          'POST',
          {
            workspaceId: workspace.id,
            releaseId: workspace.releaseId,
            exerciseId: exercise.id,
            exerciseRevision: exercise.revision,
            answer:
              answerKind === 'CODE'
                ? { kind: 'CODE', source }
                : answerKind === 'TEXT'
                  ? { kind: 'TEXT', value: textAnswer }
                  : { kind: 'CHOICE', optionIds: options },
          },
          { idempotent: true },
        ),
      (a) => {
        setAttempt(a);
        onAttempt(a);
        refresh();
      },
    );
  };
  const build = () =>
    attempt &&
    notebook.run(
      () =>
        api.request<Artifact>(
          `/workspaces/${workspace.id}/notebook-drafts`,
          'POST',
          { attemptIds: [attempt.id], title: `错题回看 · ${exercise.prompt.slice(0, 35)}` },
          { idempotent: true },
        ),
      (artifact) => {
        refresh();
        navigate('studio', artifact.id);
      },
    );
  return (
    <article className="question-card">
      <div className="row spread">
        <Badge>
          {answerKind === 'TEXT'
            ? '文本题'
            : answerKind === 'CODE'
              ? '代码题'
              : exercise.kind === 'SINGLE'
                ? '单选题'
                : '选择题'}
        </Badge>
        <small className="muted">难度 {exercise.difficulty}</small>
      </div>
      <h2 className="question-prompt">{exercise.prompt}</h2>
      {can('EXERCISE_HINTS') && (
        <section className="exercise-hints" aria-label="分级提示">
          <div className="row spread wrap">
            <span className="muted small">查看后记为受助练习</span>
            <button
              className="text-button"
              disabled={hints.busy || mutation.busy || pending || hintLevel >= 3}
              onClick={() => {
                const level = Math.min(hintLevel + 1, 3);
                void hints.run(
                  () =>
                    api.request<{ level: number; text: string }>(
                      `/exercises/${exercise.id}/hints`,
                      'POST',
                      {
                        workspaceId: workspace.id,
                        releaseId: workspace.releaseId,
                        exerciseRevision: exercise.revision,
                        level,
                      },
                      { idempotent: true },
                    ),
                  (value) => {
                    setHintLevel(value.level);
                    setHint(value.text);
                    refresh();
                  },
                );
              }}
            >
              {hints.busy
                ? '正在读取提示…'
                : hintLevel >= 3
                  ? '已查看全部提示'
                  : `查看第 ${hintLevel + 1} 级提示`}
            </button>
          </div>
          {hint && (
            <p className="notice hint-content" role="status">
              {hint}
            </p>
          )}
          {hint && hintLevel > 0 && onDiscussHint && (
            <button
              className="text-button"
              onClick={() =>
                onDiscussHint(
                  '这道题是「' +
                    exercise.prompt +
                    '」。我已查看第 ' +
                    hintLevel +
                    ' 级提示「' +
                    hint +
                    '」。请解释提示中的条件，让我自己完成作答。',
                )
              }
            >
              把这条提示带给导师
            </button>
          )}
          <ErrorNotice error={hints.error} />
        </section>
      )}
      {answerKind === 'TEXT' ? (
        can('TEXT_GRADING') && exercise.textPolicy ? (
          <form onSubmit={submit}>
            <TextAnswer
              policy={exercise.textPolicy}
              value={textAnswer}
              onChange={(value) => {
                setTextAnswer(value);
                setAttempt(null);
              }}
              disabled={mutation.busy || pending}
            />
            <ErrorNotice error={mutation.error} />
            <div className="row spread wrap">
              <button
                className="primary"
                disabled={
                  mutation.busy || pending || !validTextAnswer(textAnswer, exercise.textPolicy)
                }
              >
                {mutation.busy ? '正在提交…' : '提交文本作答'} <ArrowRight size={16} />
              </button>
            </div>
          </form>
        ) : (
          <Empty title="文本判分规则尚不可用">
            需要启用文本判分能力并发布完整核验规则。你的输入会保留在当前草稿中。
          </Empty>
        )
      ) : answerKind === 'CHOICE' ? (
        <form onSubmit={submit}>
          <fieldset disabled={mutation.busy || pending} className="answer-options">
            <legend className="sr-only">选择你的答案</legend>
            {exercise.options.map((option) => (
              <label
                className={`answer-option ${options.includes(option.id) ? 'selected' : ''}`}
                key={option.id}
              >
                <input
                  type={exercise.kind === 'SINGLE' ? 'radio' : 'checkbox'}
                  name={`answer-${exercise.id}`}
                  value={option.id}
                  checked={options.includes(option.id)}
                  onChange={(e) => {
                    setOptions((old) =>
                      exercise.kind === 'SINGLE'
                        ? [option.id]
                        : e.target.checked
                          ? [...old, option.id]
                          : old.filter((o) => o !== option.id),
                    );
                    setAttempt(null);
                  }}
                />
                <span className="option-label">{option.id}</span>
                <span>{option.text}</span>
              </label>
            ))}
          </fieldset>
          <ErrorNotice error={mutation.error} />
          <div className="row spread">
            <button className="primary" disabled={mutation.busy || pending || options.length === 0}>
              {mutation.busy ? '正在提交…' : '提交作答'}
              <ArrowRight size={16} />
            </button>
          </div>
        </form>
      ) : answerKind === 'CODE' ? (
        can('CODE_GRADING') ? (
          <form onSubmit={submit}>
            <Field
              label="代码作答 · Main.java"
              hint="按题目要求提交完整源码。编译通过后仍需满足题目专属正反例检查。"
            >
              <CodeEditor
                rows={17}

                spellCheck={false}
                required
                maxLength={32768}
                value={source}
                disabled={mutation.busy || pending}
                onChange={(e) => {
                  setSource(e.target.value);
                  setAttempt(null);
                }}
              />
            </Field>
            <div className="row spread wrap">
              <span className="muted small">{sourceBytes.toLocaleString()} / 32,768 字节</span>
              <button
                className="primary"
                disabled={mutation.busy || pending || sourceBytes > 32768 || !source.trim()}
              >
                {mutation.busy ? '正在提交…' : pending ? '正在验证…' : '提交代码作答'}
              </button>
            </div>
            {sourceBytes > 32768 && <p className="field-error">源码超过 32 KiB，请缩短后提交。</p>}
            <ErrorNotice error={mutation.error} />
          </form>
        ) : (
          <Empty title="代码判分服务尚未配置">
            这道题需要独立编译服务和题目专属检查。服务启用后才能提交。
          </Empty>
        )
      ) : (
        <Empty title="当前题型尚未接入判分">请查看其他已开放题目。</Empty>
      )}
      <ErrorNotice error={result.error} retry={result.reload} />
      {attempt && (
        <section
          className={`feedback ${attempt.status === 'GRADED' && attempt.score === attempt.maximum ? 'correct' : ''}`}
          aria-live="polite"
        >
          <div className="row spread">
            <h3>
              <CheckCircle2 size={20} />
              服务端反馈
            </h3>
            <Status value={attempt.status} />
          </div>
          {attempt.status === 'GRADED' && attempt.score !== null && (
            <p className="score">
              {attempt.score}
              <span> / {attempt.maximum}</span>
            </p>
          )}
          <p className="preserve-text">{attempt.feedback}</p>
          {attempt.status === 'GRADED' && (
            <>
              {attempt.misconceptionCodes.some((code) => Object.hasOwn(reviewFocus, code)) && (
                <div className="row wrap">
                  {attempt.misconceptionCodes
                    .filter((code) => Object.hasOwn(reviewFocus, code))
                    .map((code) => (
                      <Badge key={code} tone="warn">
                        回看 · {reviewFocus[code]}
                      </Badge>
                    ))}
                </div>
              )}
              <p className="muted small">
                {attempt.hintLevel > 0
                  ? '这次使用过提示或已有作答反馈，属于受助或复练记录，不会新增独立样本。'
                  : '已记录这次独立作答。'}
              </p>
            </>
          )}
          {attempt.status === 'GRADED' && feedbackActions?.(attempt)}
          {attempt.status === 'GRADED' && (
            <details className="muted small">
              <summary>查看判分信息</summary>
              <p>判分版本 {attempt.graderVersion}</p>
              {!!attempt.misconceptionCodes.length && (
                <p>关联考点 {attempt.misconceptionCodes.join('、')}</p>
              )}
            </details>
          )}
          {pending && <Loading label="作答已保存，正在排队核验；离开页面不会取消此任务。" />}
          {attempt.status === 'FAILED' && (
            <p className="notice warning">
              本次未能完成验证，没有把基础设施故障计为答错。你可以保留代码并重试。
            </p>
          )}
          {attempt.status === 'GRADED' &&
            (attempt.score !== attempt.maximum || attempt.hintLevel > 0) && (
              <button onClick={() => void build()} disabled={notebook.busy}>
                <BookMarked size={16} />
                {notebook.busy ? '正在构建…' : '加入可复练错题集'}
              </button>
            )}
          <ErrorNotice error={notebook.error} />
        </section>
      )}
    </article>
  );
}
function AttemptHistory({
  id,
  tick,
  onPractice,
}: {
  id: string;
  tick: number;
  onPractice: (id: string) => void;
}) {
  const { workspace, refresh, navigate } = useWorkspace();
  const attempt = useResource<Attempt>(`/attempts/${id}`, tick);
  const mutation = useMutation();
  const a = attempt.data;
  if (attempt.error) return <ErrorNotice error={attempt.error} retry={attempt.reload} />;
  if (!a) return null;
  if (a.workspaceId !== workspace.id) return null;
  const build = () =>
    mutation.run(
      () =>
        api.request<Artifact>(
          `/workspaces/${workspace.id}/notebook-drafts`,
          'POST',
          { attemptIds: [a.id], title: '泛型错题 · 证据回看' },
          { idempotent: true },
        ),
      (artifact) => {
        refresh();
        navigate('studio', artifact.id);
      },
    );
  return (
    <div className="history-row">
      <div>
        <strong>
          {a.status === 'GRADED' ? (
            `${a.score === a.maximum ? '判断正确' : '需要回看'} · ${a.score}/${a.maximum}`
          ) : (
            <Status value={a.status} />
          )}
        </strong>
        <p className="muted small">
          {new Date(a.createdAt).toLocaleString('zh-CN')} · {a.hintLevel > 0 ? '复练' : '独立作答'}
        </p>
      </div>
      <div className="row wrap">
        <button className="text-button" onClick={() => onPractice(a.exerciseId)}>
          再次练习
        </button>
        {a.status === 'GRADED' && (a.score !== a.maximum || a.hintLevel > 0) && (
          <button onClick={() => void build()} disabled={mutation.busy}>
            构建错题集
          </button>
        )}
      </div>
      <ErrorNotice error={mutation.error} />
    </div>
  );
}
