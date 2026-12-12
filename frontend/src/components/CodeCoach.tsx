import { CodeBlock } from './Code';
import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  WandSparkles,
  Undo2,
  X,
  Keyboard,
  FileCode2,
  ScanSearch,
  TextCursorInput,
  ArrowUpRight,
} from 'lucide-react';
import { api } from '../api';
import { useWorkspace } from '../context';
import { useMutation, usePolling, useResource, useSessionDraft } from '../hooks';
import { readSaved, writeSaved, removeSaved } from '../state';
import { applyCode, editorExcerpt, type SelectionSnapshot } from '../codeProposal';
import { ReviewAdvice } from './MentorAnswer';
import { ErrorNotice, Loading } from './ui';
import type { CodeIntent, Context, Conversation, TutorMode, TutorRequest } from '../types';

const labels = { COMPLETE_JAVA: '光标补全', WRITE_JAVA: '写完整示例', REVIEW_JAVA: '审阅代码' };
const goals = {
  COMPLETE_JAVA: '根据前后文补全光标或选区的 Java 代码',
  WRITE_JAVA: '围绕本节写一个可验证的 Java 示例',
  REVIEW_JAVA: '指出片段中最值得核对的一处类型关系',
};
type Receipt = SelectionSnapshot & { id: string; mode: TutorMode };
type Undo = { before: string; after: string; start: number; end: number };
type Props = {
  editor: RefObject<HTMLTextAreaElement | null>;
  conceptId: string;
  scope: string;
  source: string;
  change: (code: string) => void;
  busy: boolean;
  onFilePreview: (visible: boolean) => void;
  onDiscuss?: (s: string) => void;
};

export function CodeCoach({
  editor,
  conceptId,
  scope,
  source,
  change,
  busy,
  onFilePreview,
  onDiscuss,
}: Props) {
  const { workspace, can, refresh, tick } = useWorkspace();
  const key = 'tf.code-coach.' + scope;
  const [receipt, setReceipt] = useSessionDraft<Receipt | null>(key, null);
  const [undo, setUndo] = useSessionDraft<Undo | null>(key + '.undo', null);
  const [intent, setIntent] = useState<CodeIntent>(receipt?.intent || 'COMPLETE_JAVA');
  const [mode, setMode] = useState<TutorMode>('EVIDENCE_ONLY');
  const [goalsByTask, setGoals] = useSessionDraft<Partial<Record<CodeIntent, string>>>(
    key + '.goals',
    {},
  );
  const goal = goalsByTask[intent] || '';
  const [warning, setWarning] = useState('');
  const [open, setOpen] = useState(false);
  const [dismissed, dismiss] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const applyButton = useRef<HTMLButtonElement>(null);
  const requestButton = useRef<HTMLButtonElement>(null);
  const [line, setLine] = useState(() =>
    receipt ? receipt.source.slice(0, receipt.start).split('\n').length : 1,
  );
  const [keys, setKeys] = useState(false);

  const [poll, setPoll] = useState(0);
  const mutation = useMutation();
  const result = useResource<TutorRequest>(
    receipt ? '/tutor/requests/' + receipt.id : null,
    poll + tick,
  );
  const active = result.data?.id === receipt?.id ? result.data : null;
  const pending =
    !!active && ['QUEUED', 'RETRIEVING', 'GENERATING', 'VALIDATING'].includes(active.status);
  usePolling(pending, () => setPoll((n) => n + 1), result.loading, !!result.error, 1100);
  const frozen = pending || mutation.busy || (!!receipt && !active && !result.error);
  const proposal =
    active &&
    active.workspaceId === workspace.id &&
    active.sourceState === 'CURRENT' &&
    active.status === 'COMPLETED' &&
    active.proposal?.conceptId === conceptId &&
    active.proposal.intent === receipt?.intent &&
    active.mode === receipt.mode
      ? active.proposal
      : null;
  const courseFallback = proposal?.origin === 'COURSE' && receipt?.mode === 'MODEL';
  const patch = receipt && proposal ? applyCode(receipt, source, proposal.value) : null;
  const frame = useRef(0);
  function replace(value: string, start: number, end: number) {
    change(value);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      if (editor.current?.value === value) {
        editor.current.focus({ preventScroll: true });
        editor.current.setSelectionRange(start, end);
        editor.current.scrollIntoView?.({ block: 'nearest' });
      }
    });
  }
  function request() {
    if (!editor.current || busy || frozen) return;
    dismiss(true);
    setKeys(false);
    // Keyboard activation must keep Escape and Alt+Enter scoped to this editor.
    requestButton.current?.focus({ preventScroll: true });
    setLine(source.slice(0, editor.current.selectionStart).split('\n').length);
    const selection = {
      intent,
      source,
      start: editor.current.selectionStart,
      end: editor.current.selectionEnd,
    };
    const fragment = editorExcerpt(selection);
    if (fragment === null) {
      setWarning('请在代码中放置光标，或选择不超过 1,200 个字符的片段。');
      return;
    }
    setWarning('');
    const question = mode === 'MODEL' && goal.trim() ? goal.trim() : goals[intent];
    const focus = { conceptId, scene: 'lab', intent, includeHistory: false, editor: fragment };
    void mutation.run(
      async () => {
        const conversationKey = key + '.conversation';
        let id = readSaved(conversationKey, '');
        if (!id) {
          const conversation = await api.request<Conversation>(
            '/tutor/conversations',
            'POST',
            { workspaceId: workspace.id, releaseId: workspace.releaseId, title: '课堂代码指导' },
            { idempotent: true },
          );
          id = conversation.id;
          writeSaved(conversationKey, id);
        }
        const prepKey = key + '.pending';
        const stamp = JSON.stringify({ id, mode, question, focus });
        let prepared = readSaved(prepKey, { stamp: '', snapshotId: '' });
        if (prepared.stamp !== stamp) {
          const snapshot = await api.request<Context>(
            '/workspaces/' + workspace.id + '/context',
            'POST',
            { artifactIds: [] },
          );
          prepared = { stamp, snapshotId: snapshot.id };
          writeSaved(prepKey, prepared);
        }
        const request = await api.request<TutorRequest>(
          '/tutor/requests',
          'POST',
          {
            conversationId: id,
            snapshotId: prepared.snapshotId,
            mode,
            question,
            hintLevel: 3,
            focus,
          },
          { idempotent: true },
        );
        removeSaved(prepKey);
        const next = { ...selection, id: request.id, mode };
        writeSaved(key, next);
        return next;
      },
      (next) => {
        setReceipt(next);
        dismiss(false);
        refresh();
      },
    );
  }
  const matches = receipt?.intent === intent && receipt.mode === mode;
  const preview = open && matches && !dismissed && !!active && !frozen;
  const filePreview = preview && receipt?.intent === 'WRITE_JAVA' && !!proposal;
  useEffect(() => {
    onFilePreview(filePreview);
    return () => onFilePreview(false);
  }, [filePreview, onFilePreview]);
  const hide = () => {
    dismiss(true);
    requestAnimationFrame(() => editor.current?.focus({ preventScroll: true }));
  };
  function selectTask(task: CodeIntent) {
    setIntent(task);
    setOpen(true);
    setKeys(false);
    setWarning('');
    dismiss(true);
  }
  useEffect(() => {
    const input = editor.current;
    if (!input) return;
    const shortcut = (e: KeyboardEvent) => {
      if (e.isComposing || e.repeat || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (keys) setKeys(false);
        else if (preview) hide();
        else {
          setOpen(false);
          input.focus({ preventScroll: true });
        }
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey || busy || frozen) return;
      if (e.key === 'Enter' && preview && applyButton.current) {
        e.preventDefault();
        applyButton.current.click();
        return;
      }
      const task =
        e.code === 'Slash' && !e.shiftKey
          ? 'COMPLETE_JAVA'
          : e.shiftKey && e.code === 'KeyR'
            ? 'REVIEW_JAVA'
            : e.shiftKey && e.code === 'KeyN'
              ? 'WRITE_JAVA'
              : null;
      if (!task) return;
      e.preventDefault();
      selectTask(task);
      requestAnimationFrame(() => requestButton.current?.focus());
    };
    const surface = input.closest('.ide-surface') as HTMLElement | null;
    surface?.addEventListener('keydown', shortcut);
    return () => surface?.removeEventListener('keydown', shortcut);
  });
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useEffect(() => {
    if (!preview || !open || !panel.current) return;
    const rect = panel.current.getBoundingClientRect();
    if (
      rect.top < window.innerHeight &&
      rect.bottom > 0 &&
      (rect.bottom > window.innerHeight - 56 || rect.top < 52) &&
      document.activeElement?.closest('.ide-surface')
    ) {
      panel.current.scrollIntoView?.({ block: 'center' });
    }
  }, [preview, open, receipt?.id]);
  return (
    <div className="code-coach" role="group" aria-label="课堂代码助手">
      <div className="ide-bar">
        {undo && source === undo.after && (
          <button
            type="button"
            title="撤销应用"
            aria-label="撤销应用"
            disabled={busy || frozen}
            onClick={() => {
              replace(undo.before, undo.start, undo.end);
              setUndo(null);
              setWarning('已撤销');
            }}
          >
            <Undo2 size={15} />
            <span>撤销应用</span>
          </button>
        )}
        <button
          type="button"
          aria-label="编辑快捷键"
          title="编辑快捷键"
          aria-expanded={keys}
          onClick={() => setKeys(!keys)}
        >
          <Keyboard size={17} />
        </button>
        <button
          type="button"
          aria-label="代码助手"
          aria-expanded={open}
          onClick={() => {
            setKeys(false);
            setOpen(!open);
          }}
        >
          <WandSparkles size={15} />
          {frozen ? '处理中…' : '代码助手'}
        </button>
      </div>
      {keys && (
        <div className="ide-keys" role="region" aria-label="快捷键列表">
          {[
            'Alt + /|光标补全',
            'Alt + Shift + R|审阅代码',
            'Alt + Shift + N|写完整示例',
            'Alt + Enter|应用预览',
            'Ctrl / ⌘ + Enter|运行或编译',
            'Esc|关闭',
          ].map((line) => {
            const [key, name] = line.split('|');
            return (
              <div key={key}>
                {name}
                <kbd>{key}</kbd>
              </div>
            );
          })}
        </div>
      )}
      {open && (
        <div className="ide-controls">
          <div className="coach-options">
            <div className="ide-intents">
              {Object.entries(labels).map(([key, label], i) => {
                const Icon = [TextCursorInput, FileCode2, ScanSearch][i];
                return (
                  <button
                    key={key}
                    type="button"
                    title={label}
                    aria-label={label}
                    disabled={frozen}
                    aria-pressed={intent === key}
                    onClick={() => selectTask(key as CodeIntent)}
                  >
                    <Icon size={15} />
                    <span>{['补全', '编写', '审阅'][i]}</span>
                  </button>
                );
              })}
            </div>
            <select
              aria-label="代码建议来源"
              value={mode}
              disabled={frozen}
              onChange={(e) => {
                setMode(e.target.value as TutorMode);
                dismiss(true);
              }}
            >
              <option value="EVIDENCE_ONLY">课程</option>
              <option value="MODEL" disabled={!can('TUTOR_MODEL')}>
                模型导师
              </option>
            </select>
            <button
              ref={requestButton}
              className="ide-request"
              type="button"
              aria-disabled={busy || frozen}
              onClick={request}
              aria-label="获取建议"
            >
              {mutation.busy ? '提交中' : '获取建议'}
              <ArrowUpRight size={14} />
            </button>
          </div>
          {mode === 'MODEL' && (
            <input
              aria-label="代码要求"
              placeholder={goals[intent]}
              value={goal}
              maxLength={600}
              disabled={frozen}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (!e.altKey && !e.repeat) request();
                }
              }}
              onChange={(e) => setGoals({ ...goalsByTask, [intent]: e.target.value })}
            />
          )}
          {pending && (
            <button
              type="button"
              disabled={mutation.busy}
              onClick={() =>
                void mutation.run(
                  () =>
                    api.request('/tutor/requests/' + active.id + '/cancel', 'POST', {
                      expectedEpoch: active.epoch,
                    }),
                  result.reload,
                )
              }
            >
              取消请求
            </button>
          )}
          {warning && (
            <span role="status" className="ide-notice">
              {warning}
            </span>
          )}
          <ErrorNotice error={mutation.error} />
          {result.error ? (
            <div role="alert" className="notice error">
              <span>建议读取失败，原稿已保留。</span>
              <button type="button" onClick={result.reload}>
                重新读取建议
              </button>
            </div>
          ) : null}
          {(pending || (result.loading && !active)) && <Loading label="正在核对本节代码…" />}
          {receipt && active && preview && (
            <div
              ref={panel}
              className="coach-result"
              data-kind={receipt.intent}
              role="region"
              aria-label={labels[receipt.intent] + '建议'}
              aria-live="polite"
            >
              <div className="suggestion-title">
                <strong>
                  {receipt.intent === 'WRITE_JAVA'
                    ? courseFallback
                      ? 'Main.java · 课程示例'
                      : 'Main.java · 预览'
                    : (courseFallback ? '课程核对' : labels[receipt.intent]) + ' · 光标行 ' + line}
                </strong>
                <button type="button" onClick={hide} aria-label="关闭建议" title="关闭建议 · Esc">
                  <X size={16} />
                </button>
              </div>
              {active.sourceState === 'STALE' ? (
                <p>来源已更新，请重新获取建议。</p>
              ) : proposal ? null : (
                <p>
                  {active.answer ||
                    (active.status === 'CANCELLED' ? '已取消。' : '未得到可用建议，原稿已保留。')}
                </p>
              )}
              {active.usage.billingState === 'UNKNOWN' && (
                <p>模型用量尚未确认，系统不会自动重试。</p>
              )}
              {proposal && (
                <>
                  {receipt.intent === 'REVIEW_JAVA' ? (
                    <div className="review-text">
                      <ReviewAdvice
                        key={receipt.id}
                        text={proposal.value}
                        course={proposal.origin === 'COURSE'}
                      />
                    </div>
                  ) : (
                    <>
                      {receipt.intent === 'COMPLETE_JAVA' && receipt.start !== receipt.end && (
                        <small>替换选区内的 {receipt.end - receipt.start} 个字符</small>
                      )}
                      <CodeBlock
                        source={proposal.value}
                        label="应用后的代码预览"
                        compact
                        insert={receipt.intent === 'COMPLETE_JAVA'}
                        start={receipt.source
                          .slice(0, receipt.start)
                          .split('\n')
                          .pop()
                          ?.slice(-100)}
                        end={receipt.source.slice(receipt.end).split('\n')[0].slice(0, 100)}
                      />
                      {receipt.source !== source ? (
                        <p>生成后原稿已变化。请按新代码重新获取建议。</p>
                      ) : !patch ? (
                        <p>建议与原文相同或超出 32 KiB，无法应用。</p>
                      ) : (
                        <button
                          type="button"
                          ref={applyButton}
                          title="应用建议 · Alt + Enter"
                          disabled={busy || frozen || result.loading || !!result.error}
                          onClick={() => {
                            if (!patch || editor.current?.value !== receipt.source) return;
                            setUndo({
                              before: source,
                              after: patch.result,
                              start: receipt.start,
                              end: receipt.end,
                            });
                            replace(patch.result, patch.start, patch.end);
                            setReceipt(null);
                            setWarning('');
                          }}
                        >
                          {receipt.intent === 'WRITE_JAVA'
                            ? '替换全文'
                            : receipt.start === receipt.end
                              ? '插入光标处'
                              : '替换原选区'}
                        </button>
                      )}
                    </>
                  )}
                  {onDiscuss && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        dismiss(true);
                        onDiscuss(
                          '我正在核对这条' +
                            labels[receipt.intent] +
                            '建议。请用本节规则检查它，给我一个可验证的反例。\n' +
                            (receipt.intent === 'COMPLETE_JAVA' && patch
                              ? patch.result.slice(Math.max(0, patch.start - 500), patch.end + 300)
                              : proposal.value
                            ).slice(0, 1200),
                        );
                      }}
                    >
                      继续追问
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
