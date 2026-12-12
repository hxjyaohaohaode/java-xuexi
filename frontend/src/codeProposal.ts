import type { CodeIntent } from './types';

export interface SelectionSnapshot {
  intent: CodeIntent;
  source: string;
  start: number;
  end: number;
}

function boundary(s: string, position: number) {
  return position <= 0 || position >= s.length || !/[\uDC00-\uDFFF]/.test(s.charAt(position));
}

export function editorExcerpt({ source, start, end, intent }: SelectionSnapshot) {
  if (intent === 'WRITE_JAVA') return undefined;
  if (
    start < 0 ||
    start > end ||
    end > source.length ||
    end - start > 1200 ||
    !boundary(source, start) ||
    !boundary(source, end)
  )
    return null;
  const lo = Math.max(0, start - 1600);
  const hi = Math.min(source.length, end + 800);
  const excerpt = {
    before: source.slice(boundary(source, lo) ? lo : lo + 1, start),
    selection: source.slice(start, end),
    after: source.slice(end, boundary(source, hi) ? hi : hi - 1),
  };
  return Object.values(excerpt).join('').trim() ? excerpt : null;
}

export function applyCode(snapshot: SelectionSnapshot, current: string, value: string) {
  if (
    !value.trim() ||
    snapshot.source !== current ||
    snapshot.intent === 'REVIEW_JAVA' ||
    editorExcerpt(snapshot) === null
  )
    return null;
  const start = snapshot.intent === 'WRITE_JAVA' ? 0 : snapshot.start;
  const result =
    snapshot.intent === 'WRITE_JAVA'
      ? value
      : current.slice(0, start) + value + current.slice(snapshot.end);
  if (result === current || new TextEncoder().encode(result).length > 32768) return null;
  return { result, start, end: start + value.length };
}
