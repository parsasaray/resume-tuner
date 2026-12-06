'use client';

/** FR-17 and FR-18: every requirement with its status, evidence and reason, filterable by status. */
import { useState } from 'react';
import { Button, Card } from '@/components/ui';
import { MATCH_STATUSES, MATCH_STATUS_LABELS, type MatchResultDTO, type MatchStatus } from '@/lib/types';
import { MatchStatusBadge, PriorityBadge } from './badges';

type Filter = 'ALL' | MatchStatus;

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'ALL', label: 'All' },
  ...MATCH_STATUSES.map((status) => ({ key: status, label: MATCH_STATUS_LABELS[status] })),
];

function countFor(matches: MatchResultDTO[], filter: Filter): number {
  return filter === 'ALL' ? matches.length : matches.filter((match) => match.status === filter).length;
}

function MatchRow({ match }: { match: MatchResultDTO }) {
  return (
    <li data-testid="match-result" className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 max-w-full font-semibold text-ink [overflow-wrap:anywhere]">{match.requirementText}</span>
        <PriorityBadge priority={match.priority} />
        <MatchStatusBadge status={match.status} />
      </div>
      <p className="mt-1 text-sm text-ink">
        <span className="font-semibold">Evidence: </span>
        {match.evidenceText ?? 'None found in your documents'}
      </p>
      <p className="mt-0.5 text-sm text-ink-soft">{match.reason}</p>
    </li>
  );
}

export function MatchResults({ matches }: { matches: MatchResultDTO[] }) {
  const [filter, setFilter] = useState<Filter>('ALL');
  const shown = filter === 'ALL' ? matches : matches.filter((match) => match.status === filter);
  const filterLabel = FILTERS.find((item) => item.key === filter)?.label ?? 'All';

  return (
    <Card title="Results by requirement">
      <div role="group" aria-label="Filter results by status" className="flex flex-wrap gap-2">
        {FILTERS.map((item) => (
          <Button
            key={item.key}
            size="sm"
            variant={filter === item.key ? 'primary' : 'secondary'}
            aria-pressed={filter === item.key}
            onClick={() => setFilter(item.key)}
          >
            {item.label} ({countFor(matches, item.key)})
          </Button>
        ))}
      </div>
      <p role="status" aria-live="polite" className="mt-3 text-sm text-ink-soft">
        Showing {shown.length} of {matches.length} {matches.length === 1 ? 'requirement' : 'requirements'}
        {filter === 'ALL' ? '' : ` with status ${filterLabel}`}.
      </p>
      {shown.length > 0 ? (
        <ul className="mt-4 divide-y divide-line" data-testid="match-results">
          {shown.map((match) => (
            <MatchRow key={match.id} match={match} />
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-ink-soft">No requirements have this status.</p>
      )}
    </Card>
  );
}
