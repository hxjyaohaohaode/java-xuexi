import { expect, it } from 'vitest';
import { applyCode, editorExcerpt, type SelectionSnapshot } from './codeProposal';

const start: SelectionSnapshot = { source: 'x.g();', start: 3, end: 3, intent: 'COMPLETE_JAVA' };

it('preserves both sides of a cursor, and only replaces the selected span', () => {
  expect(editorExcerpt(start)).toEqual({ before: 'x.g', selection: '', after: '();' });
  expect(applyCode(start, start.source, 'et')).toEqual({ result: 'x.get();', start: 3, end: 5 });
  expect(applyCode({ ...start, start: 2 }, start.source, 'size')?.result).toBe('x.size();');
});
it('never edits a newer draft, a review or an invalid range', () => {
  expect(applyCode(start, 'x.g();\n', 'et')).toBeNull();
  expect(applyCode({ ...start, intent: 'REVIEW_JAVA' }, start.source, 'et')).toBeNull();
  expect(applyCode({ ...start, start: 6 }, start.source, 'et')).toBeNull();
  expect(applyCode({ ...start, start: -1 }, start.source, 'et')).toBeNull();
});
it('keeps excerpts bounded and preserves Unicode on both edges', () => {
  const source =
    '⚖️球'.repeat(8) + '🏀' + 'x'.repeat(1599) + 'here' + 'z'.repeat(799) + '🏀' + 'END';
  const i = source.indexOf('here');
  const excerpt = editorExcerpt({ ...start, source, start: i, end: i + 4 });
  expect(excerpt).toEqual({ before: 'x'.repeat(1599), selection: 'here', after: 'z'.repeat(799) });
  expect(editorExcerpt({ ...start, source: '🏀', start: 1, end: 1 })).toBeNull();
  expect(editorExcerpt({ ...start, source, start: 1, end: 1202 })).toBeNull();
});
it('respects the byte cap and omits the original draft for whole-program requests', () => {
  const draft = { ...start, intent: 'WRITE_JAVA' as const };
  expect(editorExcerpt(draft)).toBeUndefined();
  expect(applyCode(draft, start.source, '球'.repeat(11000))).toBeNull();
  expect(applyCode(draft, start.source, 'class Main {}')?.result).toBe('class Main {}');
  expect(applyCode(draft, start.source, start.source)).toBeNull();
});
