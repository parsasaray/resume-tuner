'use client';

/** FR-38: the list of what Resume Tuner changed in the updated resume. */
import { Card } from '@/components/ui';
import type { ChangeItem } from '@/lib/types';

export function describeChange(change: ChangeItem): string {
  switch (change.kind) {
    case 'ADDED_ITEM':
      return `Added to ${change.section}: ${change.text}`;
    case 'CREATED_SECTION':
      return `Created the ${change.section} section`;
    case 'SKIPPED_DUPLICATE':
      return `Skipped, already on your resume: ${change.text}`;
  }
}

export function ChangeList({ changes }: { changes: ChangeItem[] }) {
  return (
    <Card title="List of changes" description="Compared with your original resume entries.">
      {changes.length === 0 ? (
        <p className="text-sm text-ink-soft">No changes were made.</p>
      ) : (
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink" data-testid="change-list">
          {changes.map((change, index) => (
            <li key={`${change.kind}-${index}`} className="[overflow-wrap:anywhere]">{describeChange(change)}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}
