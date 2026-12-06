'use client';

/**
 * FR-35: how many recommendations and project ideas are in each status.
 * Every number sits next to its text label, so nothing depends on colour.
 */
import { Card } from '@/components/ui';
import {
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  REC_STATUSES,
  REC_STATUS_LABELS,
  type ReviewCountsDTO,
} from '@/lib/types';

function CountTile({ label, value, testId }: { label: string; value: number; testId: string }) {
  return (
    <div className="rounded-lg border border-line bg-paper px-4 py-3" data-testid={testId}>
      <dt className="text-sm text-ink-soft">{label}</dt>
      <dd className="font-display text-2xl font-bold text-navy-900">{value}</dd>
    </div>
  );
}

export function ReviewCounts({ counts }: { counts: ReviewCountsDTO }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card title="Recommendations" headingLevel={2}>
        <dl className="grid grid-cols-3 gap-3">
          {REC_STATUSES.map((status) => (
            <CountTile
              key={status}
              label={REC_STATUS_LABELS[status]}
              value={counts.recommendations[status] ?? 0}
              testId={`count-rec-${status.toLowerCase()}`}
            />
          ))}
        </dl>
      </Card>
      <Card title="Project ideas" headingLevel={2}>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {PROJECT_STATUSES.map((status) => (
            <CountTile
              key={status}
              label={PROJECT_STATUS_LABELS[status]}
              value={counts.projects[status] ?? 0}
              testId={`count-proj-${status.toLowerCase()}`}
            />
          ))}
        </dl>
      </Card>
    </div>
  );
}
