'use client';

/** FR-18: how many requirements are in each status, separately for Required and Preferred. */
import { Card } from '@/components/ui';
import { MATCH_STATUSES, MATCH_STATUS_LABELS, type SummaryCountsDTO } from '@/lib/types';

export function SummaryTable({ summary }: { summary: SummaryCountsDTO }) {
  const rows = [
    { key: 'required', label: 'Required', counts: summary.required },
    { key: 'preferred', label: 'Preferred', counts: summary.preferred },
  ] as const;
  return (
    <Card title="Summary">
      <div className="relative overflow-x-auto">
        <table className="w-full text-left text-sm" data-testid="summary-table">
          <caption className="sr-only">Number of requirements in each status, by priority</caption>
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="py-2 pr-4 font-semibold text-ink-soft">
                Priority
              </th>
              {MATCH_STATUSES.map((status) => (
                <th key={status} scope="col" className="px-4 py-2 font-semibold text-ink-soft">
                  {MATCH_STATUS_LABELS[status]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-b border-line last:border-0" data-testid={`summary-${row.key}`}>
                <th scope="row" className="py-2 pr-4 font-semibold text-ink">
                  {row.label}
                </th>
                {MATCH_STATUSES.map((status) => (
                  <td key={status} className="px-4 py-2 font-display text-lg text-ink" data-testid={`count-${status}`}>
                    {row.counts[status]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
