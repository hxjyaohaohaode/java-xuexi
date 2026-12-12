import { Fragment, type ReactNode } from 'react';
import { MessageCircleQuestion } from 'lucide-react';
import { CodeBlock } from './Code';

type Part = {
  kind: 'text' | 'code' | 'steps' | 'bullets' | 'heading';
  lines: string[];
  language?: string;
  first?: number;
};
function looksLikeJava(s: string) {
  const line = s.trim();
  if (line.startsWith('//') || line.startsWith('/*')) return true;
  const statement = line.split('//', 1)[0].trimEnd();
  return (
    /^[A-Za-z_$@]/.test(statement) &&
    /[;{}]$/.test(statement) &&
    /[=()<>]|^(?:return|break|continue|import|package|class|interface|public|private|protected|int|boolean|long|String)\b/.test(
      statement,
    )
  );
}
// A small, closed set of display elements. Only typed server proposals can offer mutations.
export function answerParts(text: string) {
  const out: Part[] = [];
  const rows = text.replace(/\r\n?/g, '\n').split('\n');
  if (rows.length > 600 || text.length > 32768) return [{ kind: 'text', lines: [text] } as Part];
  for (let i = 0; i < rows.length; i++) {
    const line = rows[i],
      trimmed = line.trim();
    if (!trimmed) continue;
    const fence = /^(```|~~~)([\w+#.-]{0,22})\s*$/.exec(trimmed);
    if (fence) {
      const lines = [];
      while (++i < rows.length && rows[i].trim() !== fence[1]) lines.push(rows[i]);
      out.push({ kind: 'code', lines, language: fence[2] || '' });
      continue;
    }
    if (looksLikeJava(line)) {
      const lines = [line];
      while (
        i + 1 < rows.length &&
        (looksLikeJava(rows[i + 1]) || /^\s*[{}];?\s*$/.test(rows[i + 1]))
      )
        lines.push(rows[++i]);
      out.push({ kind: 'code', lines, language: 'java' });
      continue;
    }
    const heading = /^#{1,4}\s+(.+)/.exec(trimmed);
    if (heading) {
      out.push({ kind: 'heading', lines: [heading[1]] });
      continue;
    }
    const item = /^(?:[-*+]|\d{1,4}[.)、])\s+(.+)/.exec(trimmed);
    const first = item ? Number.parseInt(trimmed, 10) : NaN;
    const kind = !item ? 'text' : Number.isNaN(first) ? 'bullets' : 'steps';
    const last = out.at(-1);
    const content = item ? item[1] : line;
    if (
      last?.kind === kind &&
      rows[i - 1]?.trim() &&
      (kind !== 'steps' || (last.first ?? 1) + last.lines.length === first)
    )
      last.lines.push(content);
    else out.push({ kind, lines: [content], first: kind === 'steps' ? first : undefined });
  }
  return out;
}
function inline(line: string) {
  const chunks: ReactNode[] = [];
  let end = 0;
  for (const match of line.matchAll(/`([^`\n]{1,512})`|\*\*([^*\n]{1,512})\*\*/g)) {
    chunks.push(
      line.slice(end, match.index),
      match[1] ? (
        <code key={match.index}>{match[1]}</code>
      ) : (
        <strong key={match.index}>{match[2]}</strong>
      ),
    );
    end = match.index + match[0].length;
  }
  chunks.push(line.slice(end));
  return chunks;
}
// Published excerpts sometimes place an entire method in the middle of a Chinese paragraph.
// Only separate a self-contained signature/body; keep the exact source available for comparison.
function excerptLines(text: string) {
  return text
    .split('\n')
    .flatMap((line) => {
      const method =
        /(?:public |private |protected )?static (?:<[\w ,?]+> )?[\w<>?,.]+ \w+\([^()\n]{1,420}\) *\{[^{}\n]{1,720}\}/.exec(
          line,
        );
      return method
        ? [
            line.slice(0, method.index),
            method[0],
            line.slice(method.index + method[0].length).replace(/^。\s*/, ''),
          ]
        : [line];
    })
    .join('\n');
}
// Only the course's three-part counterexample has a guaranteed conclusion after the code.
// Keep free-form model responses in their original order.
export function ReviewAdvice({ text, course }: { text: string; course: boolean }) {
  if (course && /^课程核对\s*·/.test(text)) {
    const parts = answerParts(text.replace(/^课程核对\s*·\s*/, ''));
    const [intro, example, reason] = parts;
    if (
      parts.length === 3 &&
      intro.kind === 'text' &&
      example.kind === 'code' &&
      reason.kind === 'text'
    ) {
      return (
        <div className="mentor-answer review-advice">
          <p>{inline(reason.lines.join('\n'))}</p>
          <details>
            <summary>查看反例</summary>
            <p>{inline(intro.lines.join('\n'))}</p>
            <CodeBlock source={example.lines.join('\n')} language={example.language} compact />
          </details>
        </div>
      );
    }
  }
  return <MentorAnswer compact text={text} />;
}

export function MentorAnswer({
  text,
  compact,
  followUp,
  local = false,
}: {
  text: string;
  followUp?: (question: string) => void;
  local?: boolean;
  compact?: boolean;
}) {
  const source = local
    ? text
        .replace(/^本地证据整理（未调用语言模型）\s*/, '')
        .replace(/^先读第一条来源的标题，找出问题涉及的概念。\s*/, '')
    : text;
  const preview =
    local &&
    /^演示预置学习内容；origin=demo-authored-code-reviewed；未执行双人正式发布审核。目标Java版本17。$/m.test(
      source,
    );
  const body = preview
    ? source.replace(
        /^演示预置学习内容；origin=demo-authored-code-reviewed；未执行双人正式发布审核。目标Java版本17。$/gm,
        '',
      )
    : source;
  const parts = answerParts(
    local && !body.includes('```') && !body.includes('~~~') ? excerptLines(body) : body,
  );
  return (
    <div className="mentor-answer preserve-text">
      {parts.map(({ kind, lines, language, first }, i) => {
        const body = lines.join('\n');
        if (kind === 'code')
          return (
            <Fragment key={i}>
              <CodeBlock source={body} language={language} compact />
              {followUp && body.trim() && body.length < 1600 && (
                <button
                  className="text-button ask-why"
                  type="button"
                  onClick={() =>
                    followUp('请逐行解释下面这段代码，再让我预测只改一处会怎样。\n\n' + body)
                  }
                >
                  <MessageCircleQuestion size={14} />
                  追问这段代码
                </button>
              )}
            </Fragment>
          );
        if (kind === 'heading') return <h4 key={i}>{inline(body)}</h4>;
        if (kind === 'text') return <p key={i}>{inline(body)}</p>;
        const List = kind === 'steps' ? 'ol' : 'ul';
        return (
          <List start={first} key={i}>
            {lines.map((s, j) => (
              <li key={j}>{inline(s)}</li>
            ))}
          </List>
        );
      })}
      {!compact && (
        <details className="answer-original">
          <summary>查看回复原文</summary>
          {preview && <small className="evidence-origin">Java 17 · 演示课程，未完成双人审核</small>}
          <p className="preserve-text">{local ? body : text}</p>
        </details>
      )}
    </div>
  );
}
