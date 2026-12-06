'use client';

/**
 * A textarea that grows with its content and reads like plain resume text,
 * so the preview looks like the page while every line stays editable (FR-38).
 * Each field is one line in the downloads, so Enter is ignored and pasted
 * line breaks become spaces: the preview always shows what the files will hold.
 */
import { useEffect, useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react';
import { cx } from '@/components/ui';

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & {
  value: string;
  label: string;
  onValueChange: (next: string) => void;
  invalid?: boolean;
};

/** Line breaks (pasted or typed) become single spaces. */
export function toSingleLine(text: string): string {
  return text.replace(/[ \t]*(?:\r\n|\r|\n)+[ \t]*/g, ' ');
}

function fitHeight(element: HTMLTextAreaElement) {
  element.style.height = 'auto';
  element.style.height = `${element.scrollHeight}px`;
}

export function AutoGrowText({ value, label, onValueChange, invalid = false, className, onKeyDown, ...rest }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    if (ref.current) fitHeight(ref.current);
  }, [value]);

  // A narrower preview (rotation, zoom, resize, late fonts) wraps a line onto more rows without a
  // value change; refit then so no row is hidden. Only width changes refit, so our own height
  // change cannot loop the observer.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let lastWidth = element.getBoundingClientRect().width;
    let active = true;
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver((entries) => {
            const width = entries[entries.length - 1]?.contentRect.width ?? lastWidth;
            if (width === lastWidth) return;
            lastWidth = width;
            fitHeight(element);
          });
    observer?.observe(element);
    void document.fonts?.ready.then(() => {
      if (active) fitHeight(element);
    });
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, []);

  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label={label}
      aria-invalid={invalid || undefined}
      value={value}
      onChange={(event) => onValueChange(toSingleLine(event.target.value))}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
        onKeyDown?.(event);
      }}
      className={cx(
        'block w-full resize-none overflow-hidden rounded border border-transparent bg-transparent px-1 py-0.5',
        'hover:border-line focus:border-teal-600 focus:bg-white',
        invalid && 'border-red-700 bg-red-50',
        className,
      )}
      {...rest}
    />
  );
}
