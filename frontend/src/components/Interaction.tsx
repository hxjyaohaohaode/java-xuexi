import { useLayoutEffect, useRef, type ReactNode, type PointerEvent } from 'react';

export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <path d="M2 10 20 2l18 8-18 9Z" fill="#17b497" />
      <path d="M2 10 20 18v20L11 33V16L2 13Z" fill="#006f65" />
      <path d="M38 10 20 18v20l9-5V16l9-3Z" fill="#099d8c" />
      <path d="m11 6 9-4 18 8-9 4Z" fill="#72dfbe" />
      <path d="M11 16v9l9 5V18Z" fill="#08535a" />
    </svg>
  );
}

// Local light on the button under a mouse. No window listeners or React re-render per frame.
export function catchLight(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== 'mouse' || !(e.target instanceof Element)) return;
  const el = e.target.closest<HTMLElement>(
    'button.primary:enabled, a.new-learning, .composer-send:enabled',
  );
  if (!el || !e.currentTarget.contains(el)) return;
  const box = el.getBoundingClientRect();
  el.style.setProperty('--glint', e.clientX - box.left + 'px');
}

export function ChoiceRail({
  label,
  children,
  className,
  nav = false,
}: {
  label: string;
  children: ReactNode;
  className: string;
  nav?: boolean;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const Tag = nav ? 'nav' : 'div';
  useLayoutEffect(() => {
    const root = rail.current!;
    const current = root.querySelector<HTMLElement>(
      ':scope > button:is([aria-current="page"], [aria-pressed="true"])',
    );
    if (!current) {
      delete root.dataset.ready;
      return;
    }
    const measure = () => {
      if (!current.offsetWidth || !current.offsetHeight) return;
      root.style.setProperty('--tx', current.offsetLeft + 'px');
      root.style.setProperty('--ty', current.offsetTop + 'px');
      root.style.setProperty('--tw', current.offsetWidth + 'px');
      root.style.setProperty('--th', current.offsetHeight + 'px');
      root.dataset.ready = 'true';
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const child of root.children) observer.observe(child);
    return () => observer.disconnect();
  }, [children]);
  return (
    <Tag
      ref={rail}
      className={'choice-rail ' + className}
      aria-label={label}
      role={nav ? undefined : 'group'}
      onKeyDown={(event) => {
        if (
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.nativeEvent.isComposing
        )
          return;
        const buttons = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > button:enabled'),
        ).filter((b) => b.offsetWidth > 0);
        const at = buttons.indexOf(event.target as HTMLButtonElement);
        if (at < 0) return;
        const dir = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
        const dest =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? buttons.length - 1
              : event.key === 'ArrowLeft'
                ? at - dir
                : event.key === 'ArrowRight'
                  ? at + dir
                  : undefined;
        if (dest === undefined) return;
        event.preventDefault();
        buttons[(dest + buttons.length) % buttons.length].focus();
      }}
    >
      {children}
    </Tag>
  );
}
