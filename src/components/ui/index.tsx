'use client';

/**
 * Resume Tuner UI kit. Pages compose these instead of restyling raw elements,
 * so every screen shares one look and one set of accessibility behaviours.
 */
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import type { ApiErrorBody } from '@/lib/types';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------ */
/* Button                                                              */
/* ------------------------------------------------------------------ */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary:
    'bg-teal-700 text-white hover:bg-teal-800 disabled:bg-paper-dark disabled:text-ink-faint aria-disabled:bg-paper-dark aria-disabled:text-ink-faint',
  secondary:
    'bg-white text-ink border border-line-strong hover:bg-paper disabled:bg-paper-dark disabled:text-ink-faint aria-disabled:bg-paper-dark aria-disabled:text-ink-faint',
  ghost: 'text-teal-800 hover:bg-teal-50 disabled:text-ink-faint aria-disabled:text-ink-faint',
  danger:
    'bg-white text-red-800 border border-red-700 hover:bg-red-50 disabled:text-ink-faint disabled:border-line aria-disabled:text-ink-faint aria-disabled:border-line',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  /** Shows a spinner and blocks clicks while an action is in flight. */
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading = false, disabled, className, children, type = 'button', onClick, ...rest },
  ref,
) {
  // While loading the button stays focusable (aria-disabled, not the native attribute) so keyboard focus
  // is not dropped on the body; clicks and form submits are ignored instead.
  const busy = loading && !disabled;
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      aria-disabled={busy || undefined}
      aria-busy={loading || undefined}
      onClick={(event) => {
        if (busy) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-colors',
        'disabled:cursor-not-allowed aria-disabled:cursor-wait',
        size === 'sm' ? 'px-3 py-1 text-sm' : 'px-4 py-2 text-sm',
        BUTTON_STYLES[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner size="sm" /> : null}
      {children}
    </button>
  );
});

/* ------------------------------------------------------------------ */
/* Spinner                                                             */
/* ------------------------------------------------------------------ */

export function Spinner({ size = 'md', label }: { size?: 'sm' | 'md'; label?: string }) {
  return (
    <span role={label ? 'status' : undefined} className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className={cx(
          'inline-block animate-spin rounded-full border-2 border-current border-r-transparent',
          size === 'sm' ? 'h-3.5 w-3.5' : 'h-5 w-5',
        )}
      />
      {label ? <span>{label}</span> : null}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Card and page furniture                                             */
/* ------------------------------------------------------------------ */

export function Card({
  title,
  description,
  actions,
  children,
  className,
  headingLevel = 2,
  ...rest
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  headingLevel?: 2 | 3;
} & Omit<React.HTMLAttributes<HTMLElement>, 'title'>) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className={cx('rounded-card border border-line bg-surface p-5 shadow-card', className)} {...rest}>
      {title || actions ? (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title ? <Heading className="text-lg font-semibold text-ink">{title}</Heading> : null}
            {description ? <p className="mt-1 text-sm text-ink-soft">{description}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 max-w-3xl">
        <h1 className="text-3xl font-bold text-navy-900">{title}</h1>
        {description ? <p className="mt-2 text-ink-soft">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-card border border-dashed border-line-strong bg-surface px-6 py-10 text-center">
      <p className="font-display text-lg font-semibold text-ink">{title}</p>
      {children ? <div className="mx-auto mt-2 max-w-xl text-sm text-ink-soft">{children}</div> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Badge                                                               */
/* ------------------------------------------------------------------ */

export type Tone = 'neutral' | 'teal' | 'amber' | 'red' | 'blue' | 'navy';

const BADGE_STYLES: Record<Tone, string> = {
  neutral: 'bg-paper-dark text-ink-soft',
  teal: 'bg-teal-100 text-teal-800',
  amber: 'bg-amber-100 text-amber-800',
  red: 'bg-red-100 text-red-800',
  blue: 'bg-blue-100 text-blue-800',
  navy: 'bg-navy-900 text-white',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold',
        BADGE_STYLES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Notice and error display                                            */
/* ------------------------------------------------------------------ */

type NoticeTone = 'info' | 'success' | 'warning' | 'error';

const NOTICE_STYLES: Record<NoticeTone, string> = {
  info: 'border-blue-800/30 bg-blue-50 text-ink',
  success: 'border-teal-700/40 bg-teal-50 text-ink',
  warning: 'border-amber-700/50 bg-amber-50 text-ink',
  error: 'border-red-700/50 bg-red-50 text-ink',
};
const NOTICE_TITLE: Record<NoticeTone, string> = {
  info: 'text-blue-800',
  success: 'text-teal-800',
  warning: 'text-amber-800',
  error: 'text-red-800',
};

export function Notice({
  tone = 'info',
  title,
  children,
  actions,
  className,
  role,
  ...rest
}: {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
  /** Defaults to "alert" for errors and "status" otherwise. Pass "note" for static text. */
  role?: 'alert' | 'status' | 'note';
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'title' | 'role'>) {
  return (
    <div
      role={role ?? (tone === 'error' ? 'alert' : 'status')}
      className={cx('rounded-lg border px-4 py-3 text-sm', NOTICE_STYLES[tone], className)}
      {...rest}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {title ? <p className={cx('font-semibold', NOTICE_TITLE[tone])}>{title}</p> : null}
          {children ? <div className={title ? 'mt-0.5' : undefined}>{children}</div> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}

/** Shows an API error as "what happened" plus "what to do next" (FR-43). */
export function ErrorNotice({
  error,
  actions,
  className,
}: {
  error: ApiErrorBody | null | undefined;
  actions?: ReactNode;
  className?: string;
}) {
  if (!error) return null;
  return (
    <Notice tone="error" title={error.message} actions={actions} className={className} data-testid="error-notice">
      {error.action}
    </Notice>
  );
}

/* ------------------------------------------------------------------ */
/* Form fields                                                         */
/* ------------------------------------------------------------------ */

interface FieldShellProps {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  /** Visually hide the label (it stays available to screen readers). */
  hideLabel?: boolean;
  className?: string;
}

function FieldShell({
  id,
  label,
  hint,
  error,
  hideLabel,
  className,
  children,
}: FieldShellProps & { id: string; children: ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={id} className={cx('mb-1 block text-sm font-semibold text-ink', hideLabel && 'sr-only')}>
        {label}
      </label>
      {children}
      {hint && !error ? (
        <p id={`${id}-hint`} className="mt-1 text-xs text-ink-soft">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs font-semibold text-red-800">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function describedBy(id: string, hint: ReactNode, error?: string | null): string | undefined {
  if (error) return `${id}-error`;
  if (hint) return `${id}-hint`;
  return undefined;
}

export type TextFieldProps = FieldShellProps & Omit<InputHTMLAttributes<HTMLInputElement>, 'className'>;

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, hint, error, hideLabel, className, id, ...rest },
  ref,
) {
  const auto = useId();
  const fieldId = id ?? auto;
  return (
    <FieldShell id={fieldId} label={label} hint={hint} error={error} hideLabel={hideLabel} className={className}>
      <input
        ref={ref}
        id={fieldId}
        className="rt-input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, hint, error)}
        {...rest}
      />
    </FieldShell>
  );
});

export type TextAreaProps = FieldShellProps &
  Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'> & {
    /** Shows "n / max" under the field and marks it invalid when over. */
    maxChars?: number;
  };

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { label, hint, error, hideLabel, className, id, maxChars, value, ...rest },
  ref,
) {
  const auto = useId();
  const fieldId = id ?? auto;
  const length = typeof value === 'string' ? value.length : 0;
  const over = maxChars !== undefined && length > maxChars;
  const counter =
    maxChars !== undefined ? (
      <span className={cx(over && 'font-semibold text-red-800')} data-testid="char-count">
        {length.toLocaleString('en-US')} / {maxChars.toLocaleString('en-US')} characters
      </span>
    ) : null;
  return (
    <FieldShell
      id={fieldId}
      label={label}
      hint={
        hint || counter ? (
          <>
            {hint}
            {hint && counter ? ' · ' : null}
            {counter}
          </>
        ) : undefined
      }
      error={error}
      hideLabel={hideLabel}
      className={className}
    >
      <textarea
        ref={ref}
        id={fieldId}
        className="rt-input"
        value={value}
        aria-invalid={error || over ? true : undefined}
        aria-describedby={describedBy(fieldId, hint || counter, error)}
        {...rest}
      />
    </FieldShell>
  );
});

export type SelectFieldProps = FieldShellProps &
  Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className'> & {
    options: { value: string; label: string }[];
  };

export const SelectField = forwardRef<HTMLSelectElement, SelectFieldProps>(function SelectField(
  { label, hint, error, hideLabel, className, id, options, ...rest },
  ref,
) {
  const auto = useId();
  const fieldId = id ?? auto;
  return (
    <FieldShell id={fieldId} label={label} hint={hint} error={error} hideLabel={hideLabel} className={className}>
      <select
        ref={ref}
        id={fieldId}
        className="rt-input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, hint, error)}
        {...rest}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
});

export function CheckboxField({
  label,
  className,
  id,
  ...rest
}: { label: ReactNode; className?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'>) {
  const auto = useId();
  const fieldId = id ?? auto;
  return (
    <div className={cx('flex items-start gap-2', className)}>
      <input id={fieldId} type="checkbox" className="mt-1 h-4 w-4 accent-teal-700" {...rest} />
      <label htmlFor={fieldId} className="text-sm text-ink">
        {label}
      </label>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Confirm dialog                                                      */
/* ------------------------------------------------------------------ */

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      className="m-auto w-[min(32rem,92vw)] rounded-card border border-line bg-surface p-0 text-ink shadow-xl"
    >
      {open ? (
        <div className="p-6">
          <h2 id={titleId} className="text-xl font-semibold text-navy-900">
            {title}
          </h2>
          {children ? <div className="mt-3 text-sm text-ink-soft">{children}</div> : null}
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <Button onClick={onCancel} disabled={busy}>
              {cancelLabel}
            </Button>
            <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={busy}>
              {confirmLabel}
            </Button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
