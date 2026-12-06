'use client';

/** FR-21 and FR-23: courses and skills your transcript shows but your resume does not. */
import { Badge, Card, Notice } from '@/components/ui';
import { MISSING_TYPE_LABELS, NOTHING_MISSING_MESSAGE, type MissingItemDTO } from '@/lib/types';

export function MissingItems({ items, nothingMissing }: { items: MissingItemDTO[]; nothingMissing: boolean }) {
  return (
    <Card
      title="Missing from your resume"
      description="Each item is supported by a course on your transcript and relates to this job posting."
    >
      {nothingMissing || items.length === 0 ? (
        <Notice tone="success" role="note" data-testid="nothing-missing">
          {NOTHING_MISSING_MESSAGE}
        </Notice>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((item) => (
            <li key={item.id} data-testid="missing-item" className="py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 max-w-full font-semibold text-ink [overflow-wrap:anywhere]">{item.name}</span>
                <Badge tone="navy">{MISSING_TYPE_LABELS[item.type]}</Badge>
              </div>
              <p className="mt-1 text-sm text-ink">
                <span className="font-semibold">Supporting course: </span>
                {item.courseLabel}
              </p>
              <p className="text-sm text-ink-soft [overflow-wrap:anywhere]">
                <span className="font-semibold">Requirements supported: </span>
                {item.requirementTexts.join(', ')}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
