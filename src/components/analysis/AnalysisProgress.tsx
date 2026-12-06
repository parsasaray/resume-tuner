'use client';

/** Progress bar and one row per analysis stage while the analysis runs (FR-19). */
import { Badge, Card, Spinner, type Tone } from '@/components/ui';
import type { AnalysisStepDTO } from '@/lib/types';

const STEP_TEXT: Record<AnalysisStepDTO['state'], string> = {
  DONE: 'Done',
  IN_PROGRESS: 'In progress',
  WAITING: 'Waiting',
  FAILED: 'Failed',
};
const STEP_TONE: Record<AnalysisStepDTO['state'], Tone> = {
  DONE: 'teal',
  IN_PROGRESS: 'amber',
  WAITING: 'neutral',
  FAILED: 'red',
};

/** Done steps count fully and the running step counts half, so the bar moves during a step. */
function percentDone(steps: AnalysisStepDTO[]): number {
  if (steps.length === 0) return 0;
  const done = steps.reduce(
    (sum, step) => sum + (step.state === 'DONE' ? 1 : step.state === 'IN_PROGRESS' ? 0.5 : 0),
    0,
  );
  return Math.round((done / steps.length) * 100);
}

export function AnalysisProgress({ steps, failed = false }: { steps: AnalysisStepDTO[]; failed?: boolean }) {
  const percent = percentDone(steps);
  const current = steps.find((step) => step.state === 'IN_PROGRESS');
  const rows = (
    <ol className="divide-y divide-line rounded-lg border border-line">
      {steps.map((step) => (
        <li key={step.key} data-testid="progress-row" className="flex items-center justify-between gap-3 px-4 py-3">
          <span className="flex items-center gap-2 text-sm font-semibold text-ink">
            {step.state === 'IN_PROGRESS' && !failed ? <Spinner size="sm" /> : null}
            {step.label}
          </span>
          <Badge tone={STEP_TONE[step.state]}>{STEP_TEXT[step.state]}</Badge>
        </li>
      ))}
    </ol>
  );
  if (failed) {
    // A failed run is not running: no progress bar or live updates, just the stages with the failed one marked.
    return (
      <Card title="Analysis stages" description="The stage marked Failed did not finish. Retry runs the analysis again.">
        <div data-testid="analysis-stages">{rows}</div>
      </Card>
    );
  }
  return (
    <Card
      title="Analyzing your documents"
      description="This usually takes a few seconds. Results open here when ready."
    >
      <div
        role="progressbar"
        aria-label="Analysis progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-3 w-full overflow-hidden rounded-full bg-paper-dark"
      >
        <div className="h-full rounded-full bg-teal-700 transition-all" style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-2 text-sm text-ink-soft">{percent}% done</p>

      <div role="status" aria-live="polite" data-testid="analysis-progress" className="mt-4">
        <p className="sr-only">{current ? `${current.label}: in progress.` : 'Starting the analysis.'}</p>
        {rows}
      </div>
    </Card>
  );
}
