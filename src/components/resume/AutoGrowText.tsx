'use client';

/**
 * A textarea that grows with its content and reads like plain resume text,
 * so the preview looks like the page while every line stays editable (FR-38).
 */
import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react';
import { cx } from '@/components/ui';

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & {
  value: string;
  label: string;
  onValueChange: (next: string) => void;
  invalid?: boolean;
};

export function AutoGrowText({ value, label, onValueChange, invalid = false, className, ...rest }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      rows={1}
      aria-label={label}
      aria-invalid={invalid || undefined}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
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
