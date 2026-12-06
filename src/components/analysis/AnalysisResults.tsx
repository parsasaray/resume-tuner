'use client';

/** The completed analysis: summary, results by requirement, missing items and gaps. */
import type { AnalysisDTO } from '@/lib/types';
import { GapsList } from './GapsList';
import { MatchResults } from './MatchResults';
import { MissingItems } from './MissingItems';
import { PillLink } from './PillLink';
import { SummaryTable } from './SummaryTable';

export function AnalysisResults({ analysis }: { analysis: AnalysisDTO }) {
  return (
    <div className="space-y-6" data-testid="analysis-results">
      <SummaryTable summary={analysis.summary} />
      <MatchResults matches={analysis.matches} />
      <MissingItems items={analysis.missingItems} nothingMissing={analysis.nothingMissing} />
      <GapsList gaps={analysis.gaps} />
      <div className="flex flex-wrap items-center justify-end gap-3">
        <p className="text-sm text-ink-soft">Next, review the suggested wording for each missing item.</p>
        <PillLink href="/recommendations">Go to Recommendations</PillLink>
      </div>
    </div>
  );
}
