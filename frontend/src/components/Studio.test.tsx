import { createRef } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { CodeBlock, CodeEditor, Syntax } from './Code';
import { ChoiceRail } from './Interaction';
import { answerParts, MentorAnswer, ReviewAdvice } from './MentorAnswer';
import { MentorProposal } from './MentorProposal';
import { TestWorkspace, testWorkspace } from '../test/workspace';

it('preserves whitespace, generics, HTML-like strings and unfinished comments in Java', () => {
  const code = 'class A<T> {\n\tString s="<img src=x>"; // 42\n\tT n; /* x\n ';
  const { container } = render(<Syntax source={code} />);
  expect(container.textContent).toBe(code);
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelectorAll('.syn-comment')).toHaveLength(2);
  expect(container.querySelector('.syn-keyword')).toHaveTextContent('class');
  expect(container.querySelector('.syn-number')).toBeNull();
});
it('keeps Python strings separate from comments and degrades large sources to literal text', () => {
  const code = 'def f(y):\n    print("#", 20) # 22\n';
  const { container, rerender } = render(<Syntax source={code} language="python" />);
  expect(container.textContent).toBe(code);
  expect(container.querySelector('.syn-comment')?.textContent).toBe('# 22');
  const big = 'return 1;\n'.repeat(4000);
  rerender(<Syntax source={big} />);
  expect(container.textContent).toBe(big);
  expect(container.childElementCount).toBe(0);
});
it('copies the actual insertion without surrounding code and toggles wrapping independently', async () => {
  const user = userEvent.setup();
  render(
    <>
      <CodeBlock source="get(0)" insert start="list." end=";" />
      <CodeBlock source="other" />
    </>,
  );
  expect(document.querySelector('mark')?.textContent).toBe('get(0)');
  await user.click(screen.getAllByRole('button', { name: '自动换行' })[0]);
  expect(screen.getAllByRole('button', { name: '自动换行' })[1]).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await user.click(screen.getAllByRole('button', { name: '复制代码' })[0]);
  expect(await navigator.clipboard.readText()).toBe('get(0)');
  expect(screen.getByText('已复制')).toBeVisible();
});
it('shows an actionable fallback on clipboard refusal and resets it on a source change', async () => {
  const user = userEvent.setup();
  const spy = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
  try {
    const { rerender } = render(<CodeBlock source="draft" />);
    await user.click(screen.getByRole('button', { name: '复制代码' }));
    expect(screen.getByText('请手动选择复制')).toBeVisible();
    rerender(<CodeBlock source="new" />);
    expect(screen.queryByText('请手动选择复制')).toBeNull();
  } finally {
    spy.mockRestore();
  }
});
it('preserves native editor refs and temporarily reveals native text for composition', () => {
  const ref = createRef<HTMLTextAreaElement>();
  const { container, rerender } = render(
    <label>
      代码
      <CodeEditor ref={ref} value="class Test" onChange={() => {}} />
    </label>,
  );
  const input = screen.getByRole('textbox', { name: '代码' });
  expect(ref.current).toBe(input);
  expect(container.querySelector('.editor-frame')).toHaveStyle({ '--caret-row': '0' });
  expect(container.querySelector('.editor-mirror')).toHaveTextContent('class Test');
  fireEvent.compositionStart(input);
  expect(container.querySelector('.editor-frame')).toHaveAttribute('data-plain', 'true');
  fireEvent.compositionEnd(input);
  expect(container.querySelector('.editor-frame')).toHaveAttribute('data-plain', 'false');
  rerender(
    <label>
      代码
      <CodeEditor ref={ref} value={'x\n'.repeat(1300)} onChange={() => {}} />
    </label>,
  );
  expect(container.querySelector('.line-numbers')).toBeNull();
  expect(ref.current?.value).toBe('x\n'.repeat(1300));
});
it('follows programmatic diagnostic and backwards selections without a keyboard event', () => {
  const ref = createRef<HTMLTextAreaElement>();
  const { container } = render(
    <CodeEditor ref={ref} value={'one\ntwo\nthree\nfour'} onChange={() => {}} />,
  );
  const input = ref.current!;
  const frame = container.querySelector('.editor-frame');
  input.setSelectionRange(8, 13);
  input.dispatchEvent(new Event('select'));
  expect(frame).toHaveStyle({ '--caret-row': '2' });
  input.setSelectionRange(4, 13, 'backward');
  input.dispatchEvent(new Event('selectionchange'));
  expect(frame).toHaveStyle({ '--caret-row': '1' });
});
it('isolates model prose, steps and fenced code without executing HTML or tool-shaped text', async () => {
  const user = userEvent.setup();
  const ask = vi.fn();
  const input =
    '## 先预测\n1. **比较** `List<T>`\n2. 再练\n```java\nList<T> x;\n\n// a\n```\n<script>danger()</script>\n{"tool":"apply"}';
  const { container } = render(<MentorAnswer text={input} followUp={ask} />);
  expect(screen.getByRole('heading')).toHaveTextContent('先预测');
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(container.querySelector('pre code')?.textContent).toBe('List<T> x;\n\n// a');
  expect(container.querySelector('script')).toBeNull();
  expect(ask).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '追问这段代码' }));
  expect(ask).toHaveBeenCalledWith(expect.stringContaining('List<T> x;\n\n// a'));
  expect(container.querySelector('details p')?.textContent).toBe(input);
});
it('groups the complete course counterexample while keeping the reason outside the code', () => {
  const code =
    'List<Double> data = new ArrayList<>();\ndata.add(1.0);\nList<? extends Number> source = data;\nNumber n = source.get(0);  // 可以读取\nsource.add(Integer.valueOf("1"));  // 编译不通过';
  const parts = answerParts('课程核对 · 先比较\n\n' + code + '\n\nsource 的元素类型未知。');
  expect(parts.map((p) => p.kind)).toEqual(['text', 'code', 'text']);
  expect(parts[1].lines.join('\n')).toEqual(code);
  expect(answerParts('~~~python\nprint("hello")')[0].lines).toEqual(['print("hello")']);
});
it('shows the reason before the course counterexample without reordering a model answer', async () => {
  const user = userEvent.setup();
  const code =
    'List<Double> data = new ArrayList<>();\nList<? extends Number> source = data;\nsource.add(1); // 编译不通过';
  const text = '课程核对 · 先比较\n\n' + code + '\n\n元素类型未知。';
  const { container, rerender } = render(<ReviewAdvice course text={text} />);
  const first = container.querySelector('p');
  expect(first).toHaveTextContent('元素类型未知。');
  expect(first).toBeVisible();
  expect(container.querySelector('pre')).not.toBeVisible();
  await user.click(screen.getByText('查看反例'));
  expect(container.querySelector('pre')).toBeVisible();
  expect(container.querySelector('pre code')?.textContent).toBe(code);
  rerender(<ReviewAdvice course={false} text={text} />);
  expect(screen.queryByText('查看反例')).not.toBeInTheDocument();
  expect(container.querySelector('p')).toHaveTextContent('课程核对 · 先比较');
  expect(container.querySelector('pre code')?.textContent).toBe(code);
});
it('labels demo sources only when rendering the local evidence format', () => {
  const code = 'static <T> void copy(List<T> a) { a.clear(); }';
  const note =
    '演示预置学习内容；origin=demo-authored-code-reviewed；未执行双人正式发布审核。目标Java版本17。';
  const raw = note + '\n\n复制签名可写 ' + code + '。接着比较类型。';
  const { container, rerender } = render(<MentorAnswer text={raw} local />);
  expect(container.querySelector('pre code')?.textContent).toBe(code);
  expect(container.querySelector('details p')?.textContent).toBe(raw.slice(note.length));
  expect(screen.getByText(/Java 17 · 演示课程/)).not.toBeVisible();
  fireEvent.click(screen.getByText('查看回复原文'));
  expect(screen.getByText(/Java 17 · 演示课程/)).toBeVisible();
  rerender(<MentorAnswer text={raw} />);
  expect(screen.queryByText(/Java 17 · 演示课程/)).toBeNull();
});
it('displays measured counts separately and retains a free-form basis without inventing counts', () => {
  const base = {
    requestId: 'r',
    memories: null,
    proposal: {
      intent: 'NEXT_STEP' as const,
      origin: 'COURSE' as const,
      conceptId: 'g',
      value: 'practice',
      basis: '本节已判分 2 次，独立答对 1 个题组。请再试一次。',
    },
  };
  const show = (basis: string) => (
    <TestWorkspace value={testWorkspace()}>
      <MentorProposal {...base} proposal={{ ...base.proposal, basis }} />
    </TestWorkspace>
  );
  const { rerender } = render(show(base.proposal.basis));
  const stats = screen.getByRole('group', { name: '本节学习依据' });
  expect(stats.textContent).toBe('本节已判分 2 次，独立答对 1 个题组。');
  rerender(show('先结合课程资料判断。'));
  expect(screen.queryByRole('group', { name: '本节学习依据' })).toBeNull();
  expect(screen.getByText('先结合课程资料判断。')).toBeVisible();
});
it('moves keyboard focus locally, skips disabled choices and only activates on explicit confirmation', async () => {
  const user = userEvent.setup();
  const go = vi.fn();
  render(
    <ChoiceRail label="切换" className="rail">
      <button aria-pressed>甲</button>
      <button disabled>乙</button>
      <button onClick={go}>丙</button>
    </ChoiceRail>,
  );
  const buttons = within(screen.getByRole('group')).getAllByRole('button');
  for (const button of buttons) Object.defineProperty(button, 'offsetWidth', { value: 42 });
  buttons[0].focus();
  await user.keyboard('{ArrowRight}');
  expect(buttons[2]).toHaveFocus();
  expect(go).not.toHaveBeenCalled();
  await user.keyboard('{Enter}{Home}');
  expect(go).toHaveBeenCalledOnce();
  expect(buttons[0]).toHaveFocus();
  await user.keyboard('{ArrowLeft}');
  expect(buttons[2]).toHaveFocus();
});
