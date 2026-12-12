import { memo, useLayoutEffect, useRef, useState, type ComponentPropsWithRef } from 'react';
import { Check, Copy, WrapText, CircleAlert, CodeXml } from 'lucide-react';

const java = new Set(
  'abstract assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for if implements import instanceof int interface long native new null package private protected public record return sealed short static strictfp super switch synchronized this throw throws transient true try var void volatile while yield permits'.split(
    ' ',
  ),
);
const python = new Set(
  'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield'.split(
    ' ',
  ),
);
// Consume strings and comments before identifiers. Never turn source, even pasted markup, into HTML.
const javaLex =
  /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"""[\s\S]*?(?:"""|$)|"(?:\\[^\n]|[^"\\\n])*"?|'(?:\\[^\n]|[^'\\\n])*'?|@?[$\w]+(?:\.\d+)?|[<>?=:+*/!&|%-]+/g;
const pythonLex =
  /#[^\n]*|"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\[^\n]|[^"\\\n])*"?|'(?:\\[^\n]|[^'\\\n])*'?|@?[\w]+(?:\.\d+)?|[<>?=:+*/!&|%-]+/g;
type Props = { source: string; language?: string };
export const Syntax = memo(function Syntax({ source, language = 'java' }: Props) {
  const py = /^(python3?|py)$/i.test(language);
  if ((!py && !/^java$/i.test(language)) || source.length > 32768) return <>{source}</>;
  const tokens = [];
  let pos = 0;
  for (const match of source.matchAll(py ? pythonLex : javaLex)) {
    if (tokens.length > 4000) return <>{source}</>;
    const word = match[0],
      i = match.index;
    const kind =
      word.startsWith('//') || word.startsWith('/*') || word.startsWith('#')
        ? 'comment'
        : /^['"]/.test(word)
          ? 'string'
          : /^\d/.test(word)
            ? 'number'
            : (py ? python : java).has(word)
              ? 'keyword'
              : /^[A-Z@]/.test(word)
                ? 'type'
                : source[i + word.length] === '('
                  ? 'call'
                  : /^[^\w$]/.test(word)
                    ? 'operator'
                    : '';
    if (!kind) continue;
    if (i > pos) tokens.push(source.slice(pos, i));
    tokens.push(
      <span className={'syn-' + kind} key={i}>
        {word}
      </span>,
    );
    pos = i + word.length;
  }
  return (
    <>
      {tokens}
      {source.slice(pos)}
    </>
  );
});

function Clipboard({ text }: { text: string }) {
  const [status, setStatus] = useState<'idle' | 'copying' | 'ok' | 'failed'>('idle');
  useLayoutEffect(() => {
    if (status !== 'ok' && status !== 'failed') return;
    const id = setTimeout(() => setStatus('idle'), status === 'ok' ? 1800 : 4500);
    return () => clearTimeout(id);
  }, [status]);
  return (
    <button
      type="button"
      aria-label="复制代码"
      disabled={status === 'copying'}
      onClick={async () => {
        try {
          setStatus('copying');
          await navigator.clipboard.writeText(text);
          setStatus('ok');
        } catch {
          setStatus('failed');
        }
      }}
    >
      {status === 'ok' ? (
        <Check size={15} />
      ) : status === 'failed' ? (
        <CircleAlert size={15} />
      ) : (
        <Copy size={15} />
      )}
      <span aria-live="polite">
        {status === 'ok'
          ? '已复制'
          : status === 'failed'
            ? '请手动选择复制'
            : status === 'copying'
              ? '复制中'
              : '复制'}
      </span>
    </button>
  );
}

export function CodeBlock({
  source,
  language = 'java',
  label,
  compact = false,
  className = '',
  start = '',
  end = '',
  insert = false,
}: Props & {
  label?: string;
  compact?: boolean;
  className?: string;
  start?: string;
  end?: string;
  insert?: boolean;
}) {
  const [wrap, setWrap] = useState(compact);
  const name = /^java$/i.test(language)
    ? 'Java'
    : /^(python3?|py)$/i.test(language)
      ? 'Python'
      : language || '代码';
  return (
    <div className="source-block" data-wrap={wrap}>
      <div className="source-actions">
        <span>
          <CodeXml size={15} />
          {name}
          {insert ? ' · 修改处' : ''}
        </span>
        <button
          type="button"
          title="自动换行"
          aria-label="自动换行"
          aria-pressed={wrap}
          onClick={() => setWrap((v) => !v)}
        >
          <WrapText size={15} />
        </button>
        <Clipboard key={source} text={source} />
      </div>
      <pre aria-label={label || name + ' 代码'} tabIndex={0} className={className}>
        <code>
          {insert ? (
            <>
              <Syntax source={start} />
              <mark>
                <Syntax source={source} />
              </mark>
              <Syntax source={end} />
            </>
          ) : (
            <Syntax source={source} language={language} />
          )}
        </code>
      </pre>
    </div>
  );
}

// Leave the platform textarea in charge of IME, selection, undo, paste and keyboard traversal.
export function CodeEditor({
  value,
  language = 'java',
  ref,
  ...props
}: Omit<ComponentPropsWithRef<'textarea'>, 'value' | 'className'> & {
  value: string;
  language?: string;
}) {
  const frame = useRef<HTMLSpanElement>(null);
  const [composing, setComposing] = useState(false);
  const trackLine = () => {
    const root = frame.current;
    const input = root?.querySelector('textarea');
    if (!root || !input) return;
    const caret =
      input.selectionDirection === 'backward' ? input.selectionStart : input.selectionEnd;
    const line = input.value.slice(0, caret).split('\n').length - 1;
    root.style.setProperty('--caret-row', String(line));
  };
  const sync = () => {
    const root = frame.current;
    if (!root) return;
    const input = root.querySelector('textarea')!;
    const mirror = root.querySelector<HTMLElement>('.editor-mirror')!;
    mirror.style.width = input.clientWidth + 'px';
    mirror.style.height = input.clientHeight + 'px';
    mirror.scrollTop = input.scrollTop;
    mirror.scrollLeft = input.scrollLeft;
    root.style.setProperty('--gutter-y', -input.scrollTop + 'px');
  };
  useLayoutEffect(() => {
    sync();
    const input = frame.current!.querySelector('textarea')!;
    // setSelectionRange can move a diagnostic or a completion without a React onSelect.
    input.addEventListener('selectionchange', trackLine);
    input.addEventListener('select', trackLine);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    observer?.observe(input);
    return () => {
      input.removeEventListener('selectionchange', trackLine);
      input.removeEventListener('select', trackLine);
      observer?.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    sync();
    trackLine();
  }, [value, language, composing]);
  const rows = value.split('\n').length;
  const plain = composing || rows > 1200 || value.length > 32768;
  return (
    <span ref={frame} className="editor-frame" data-plain={plain} data-wide={rows >= 1000}>
      {!plain && (
        <span className="line-numbers" aria-hidden="true">
          {Array.from({ length: rows }, (_, i) => i + 1).join('\n')}
        </span>
      )}
      <span className="editor-mirror" aria-hidden="true">
        {!plain && (
          <>
            <Syntax source={value} language={language} />
            {value.endsWith('\n') && '\u200b'}
          </>
        )}
      </span>
      <textarea
        {...props}
        ref={ref}
        value={value}
        wrap="off"
        autoCapitalize="off"
        autoCorrect="off"
        className="code-editor"
        onScroll={sync}
        onSelect={(event) => {
          trackLine();
          props.onSelect?.(event);
        }}
        onFocus={(event) => {
          trackLine();
          props.onFocus?.(event);
        }}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
    </span>
  );
}
