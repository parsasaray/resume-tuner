'use client';

/**
 * The frame around every screen: brand bar, the five-step path from the UI
 * design, the Out of Date banner, and the Delete My Data control.
 */
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, toErrorBody } from '@/lib/client/api';
import { clearAll, useAnalysis, useRefreshOnReturn, useWorkspace } from '@/lib/client/hooks';
import { RETENTION_HOURS, STALE_LABEL, STALE_MESSAGE, type ApiErrorBody } from '@/lib/types';
import { Badge, ConfirmDialog, ErrorNotice, Notice, cx } from './ui';

export const STEPS = [
  { href: '/', label: 'Documents' },
  { href: '/analysis', label: 'Analysis' },
  { href: '/recommendations', label: 'Recommendations' },
  { href: '/review', label: 'Review' },
  { href: '/resume', label: 'Updated resume' },
] as const;

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: 'AI: Claude',
  heuristic: 'AI: built-in offline matcher',
  mock: 'AI: test double',
};

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { workspace } = useWorkspace();
  useRefreshOnReturn();
  const { analysis } = useAnalysis();
  const stale = !!analysis?.stale;
  const mainRef = useRef<HTMLElement>(null);
  const firstPath = useRef(pathname);

  // After an in-app navigation (Run Analysis, Create Updated Resume, the step links) the control that was
  // focused is gone, so move focus to the new page's main content rather than leaving it on the body.
  useEffect(() => {
    if (firstPath.current === pathname) return;
    firstPath.current = '';
    const main = mainRef.current;
    if (main && !main.contains(document.activeElement)) main.focus({ preventScroll: false });
  }, [pathname]);

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only-focusable absolute left-3 top-3 z-50 rounded bg-white px-3 py-2 font-semibold text-navy-900"
      >
        Skip to main content
      </a>

      <header className="bg-navy-900 text-white">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <Link href="/" className="font-display text-xl font-bold tracking-tight">
            Resume Tuner
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            {workspace ? (
              <span className="text-xs text-white/75" data-testid="ai-provider">
                {PROVIDER_LABELS[workspace.aiProvider] ?? `AI: ${workspace.aiProvider}`}
              </span>
            ) : null}
            <DeleteMyData />
          </div>
        </div>
        <nav aria-label="Steps" className="border-t border-white/10">
          <ol className="mx-auto flex w-full max-w-6xl flex-wrap gap-1 px-2 py-1.5">
            {STEPS.map((step, index) => {
              const current = step.href === '/' ? pathname === '/' : pathname.startsWith(step.href);
              return (
                <li key={step.href}>
                  <Link
                    href={step.href}
                    aria-current={current ? 'step' : undefined}
                    className={cx(
                      'flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-semibold transition-colors',
                      current ? 'bg-white text-navy-900' : 'text-white/85 hover:bg-white/10',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cx(
                        'grid h-5 w-5 place-items-center rounded-full text-xs',
                        current ? 'bg-navy-900 text-white' : 'bg-white/15',
                      )}
                    >
                      {index + 1}
                    </span>
                    {step.label}
                  </Link>
                </li>
              );
            })}
          </ol>
        </nav>
      </header>

      <main id="main" ref={mainRef} tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 focus:outline-none">
        {stale && pathname !== '/' ? <StaleBanner /> : null}
        {children}
      </main>

      <footer className="border-t border-line bg-paper-dark">
        <div className="mx-auto w-full max-w-6xl px-4 py-4 text-xs text-ink-soft">
          Your files stay private to this browser session and are deleted after {RETENTION_HOURS} hours without
          activity. Resume Tuner never stores your student ID, birth date, or home address.
        </div>
      </footer>
    </div>
  );
}

/** FR-41: results that no longer match the source information are clearly marked. */
export function StaleBanner() {
  return (
    <Notice
      tone="warning"
      className="mb-6"
      data-testid="stale-banner"
      title={
        <span className="flex items-center gap-2">
          <Badge tone="amber">{STALE_LABEL}</Badge>
          {STALE_MESSAGE}
        </span>
      }
      actions={
        <Link
          href="/"
          className="rounded-full bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
        >
          Go to Documents
        </Link>
      }
    />
  );
}

/** FR-42: one control that removes every upload and result for this session. */
export function DeleteMyData() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorBody | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteMyData();
      await clearAll();
      setOpen(false);
      router.push('/');
      router.refresh();
      // Start from a clean page so no deleted data lingers in memory.
      window.location.assign('/');
    } catch (caught) {
      setError(toErrorBody(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-full border border-white/40 px-3 py-1.5 text-sm font-semibold text-white hover:bg-white/10"
      >
        Delete My Data
      </button>
      <ConfirmDialog
        open={open}
        title="Delete all of your data?"
        confirmLabel="Delete everything"
        danger
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setOpen(false)}
      >
        <p>
          This permanently removes your uploaded files, the extracted resume, transcript and job posting data, the
          analysis results, recommendations, project ideas, and any updated resume. It cannot be undone.
        </p>
        <ErrorNotice error={error} className="mt-3" />
      </ConfirmDialog>
    </>
  );
}
