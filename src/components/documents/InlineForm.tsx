'use client';

/**
 * A small add/edit form used by every editor on the Documents screen. It keeps
 * what the student typed when the API refuses it and shows the error next to it.
 */
import type { FormEvent, ReactNode } from 'react';
import type { ApiErrorBody } from '@/lib/types';
import { Button, ErrorNotice, cx } from '@/components/ui';

export function InlineForm({
  label,
  submitLabel,
  busy,
  error,
  onSubmit,
  onCancel,
  children,
  className,
  testId,
}: {
  /** Accessible name of the form, e.g. "Add a Skills entry". */
  label: string;
  submitLabel: string;
  busy: boolean;
  error: ApiErrorBody | null;
  onSubmit: () => void;
  onCancel: () => void;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit();
  }

  return (
    <form
      aria-label={label}
      onSubmit={handleSubmit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onCancel();
      }}
      className={cx('rounded-lg border border-line bg-paper p-4', className)}
      data-testid={testId}
    >
      <div className="grid gap-3">{children}</div>
      <ErrorNotice error={error} className="mt-3" />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm" loading={busy}>
          {submitLabel}
        </Button>
        <Button size="sm" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
