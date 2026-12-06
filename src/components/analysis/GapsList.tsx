'use client';

/** FR-22: Not Found requirements are listed apart, and nothing is recommended for them. */
import { Card } from '@/components/ui';
import type { MatchResultDTO } from '@/lib/types';
import { PriorityBadge } from './badges';

export function GapsList({ gaps }: { gaps: MatchResultDTO[] }) {
  return (
    <Card title="Not found (gaps)" data-testid="gaps">
      {gaps.length === 0 ? (
        <p className="text-sm text-ink-soft">Every requirement has support in your resume or transcript.</p>
      ) : (
        <>
          <p className="text-sm text-ink-soft" data-testid="gaps-note">
            Nothing in your resume or credited courses shows these requirements, so Resume Tuner makes no
            recommendations for them.
          </p>
          <ul className="mt-3 divide-y divide-line">
            {gaps.map((gap) => (
              <li key={gap.id} data-testid="gap-item" className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 max-w-full font-semibold text-ink [overflow-wrap:anywhere]">{gap.requirementText}</span>
                <PriorityBadge priority={gap.priority} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
