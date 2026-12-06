'use client';

/**
 * The Recommendations screen: the AI notice (FR-40), ranked recommendations
 * and project ideas, and "New project ideas" (FR-30).
 */
import { useState } from 'react';
import { PillLink } from '@/components/analysis/PillLink';
import { Button, Card, EmptyState, ErrorNotice, Notice, PageHeader, Spinner } from '@/components/ui';
import { api, toErrorBody } from '@/lib/client/api';
import { isRunning, useAnalysis } from '@/lib/client/hooks';
import {
  AI_NOTICE,
  NOTHING_MISSING_MESSAGE,
  STALE_MESSAGE,
  type AnalysisDTO,
  type ApiErrorBody,
  type ProjectIdeaDTO,
  type RecommendationDTO,
} from '@/lib/types';
import { ProjectIdeaCard } from './ProjectIdeaCard';
import { RecommendationCard } from './RecommendationCard';

const DESCRIPTION =
  'Each suggestion comes from your own resume or transcript. Nothing is added to your resume until you accept it.';

function replaceById<T extends { id: string }>(list: T[], next: T): T[] {
  return list.map((item) => (item.id === next.id ? next : item));
}

export function RecommendationsScreen() {
  const { analysis, error, isLoading, refresh } = useAnalysis();
  const loadError = error && error.code !== 'NO_SESSION' ? toErrorBody(error) : null;

  return (
    <div>
      <PageHeader title="Recommendations" description={DESCRIPTION} />
      <Notice tone="info" role="note" className="mb-6" data-testid="ai-notice">
        {AI_NOTICE}
      </Notice>
      <Body analysis={analysis} isLoading={isLoading} loadError={loadError} onReload={() => void refresh()} />
    </div>
  );
}

function Body({
  analysis,
  isLoading,
  loadError,
  onReload,
}: {
  analysis: AnalysisDTO | null;
  isLoading: boolean;
  loadError: ApiErrorBody | null;
  onReload: () => void;
}) {
  if (isLoading && !analysis) return <Spinner label="Loading recommendations" />;
  if (loadError && !analysis) {
    return <ErrorNotice error={loadError} actions={<Button onClick={onReload}>Try again</Button>} />;
  }
  if (!analysis) {
    return (
      <EmptyState title="No recommendations yet" action={<PillLink href="/">Go to Documents</PillLink>}>
        Recommendations appear after you run the analysis on the Documents page.
      </EmptyState>
    );
  }
  if (isRunning(analysis)) {
    return (
      <Notice
        tone="warning"
        title="The analysis is still running"
        actions={<PillLink href="/analysis">See progress</PillLink>}
      >
        Recommendations appear here when it finishes.
      </Notice>
    );
  }
  if (analysis.status === 'FAILED') {
    return (
      <ErrorNotice
        error={{
          code: analysis.error?.code ?? 'ANALYSIS_FAILED',
          message: analysis.error?.message ?? 'The analysis did not finish, so there are no recommendations.',
          action: 'Go to the Analysis page and select Retry. Your uploaded documents are still there.',
        }}
        actions={<PillLink href="/analysis">Go to Analysis</PillLink>}
      />
    );
  }
  return <Results analysis={analysis} />;
}

function Results({ analysis }: { analysis: AnalysisDTO }) {
  const { set, refresh } = useAnalysis();
  // A stale analysis is read-only (SPEC decision; FR-41).
  const disabledReason = analysis.stale ? STALE_MESSAGE : null;
  const recommendations = [...analysis.recommendations].sort((a, b) => a.rank - b.rank);

  // Show the returned DTO at once, then refetch so counts elsewhere stay right.
  async function onRecommendationChange(next: RecommendationDTO) {
    await set({ ...analysis, recommendations: replaceById(analysis.recommendations, next) });
    void refresh();
  }
  async function onProjectChange(next: ProjectIdeaDTO) {
    await set({ ...analysis, projectIdeas: replaceById(analysis.projectIdeas, next) });
    void refresh();
  }

  return (
    <div className="space-y-8">
      <section aria-labelledby="recs-heading">
        <h2 id="recs-heading" className="mb-1 text-xl font-semibold text-navy-900">
          Suggested additions
        </h2>
        <p className="mb-4 text-sm text-ink-soft">
          Ranked best first: items that cover Required requirements come first, then those that cover more requirements.
        </p>
        {recommendations.length === 0 ? (
          <Notice tone="success" role="note" data-testid="no-recommendations">
            {analysis.nothingMissing ? NOTHING_MISSING_MESSAGE : 'There are no recommendations for this analysis.'}
          </Notice>
        ) : (
          <ol className="space-y-4" data-testid="recommendation-list">
            {recommendations.map((rec) => (
              <li key={rec.id}>
                <RecommendationCard
                  recommendation={rec}
                  disabledReason={disabledReason}
                  onChange={onRecommendationChange}
                />
              </li>
            ))}
          </ol>
        )}
      </section>

      <ProjectsSection analysis={analysis} disabledReason={disabledReason} onProjectChange={onProjectChange} />

      <div className="flex flex-wrap items-center justify-end gap-3">
        <p className="text-sm text-ink-soft">
          When you are done, check your choices before creating the updated resume.
        </p>
        <PillLink href="/review">Go to Review</PillLink>
      </div>
    </div>
  );
}

function ProjectsSection({
  analysis,
  disabledReason,
  onProjectChange,
}: {
  analysis: AnalysisDTO;
  disabledReason: string | null;
  onProjectChange: (next: ProjectIdeaDTO) => void;
}) {
  const { set, refresh } = useAnalysis();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const [message, setMessage] = useState('');

  // FR-30: only Pending ideas are replaced; rejected ideas never come back (the server enforces both).
  async function regenerate() {
    setBusy(true);
    setError(null);
    setMessage('');
    try {
      const result = await api.regenerateProjects();
      await set({ ...analysis, projectIdeas: result.projectIdeas, projectNote: result.projectNote });
      setMessage('New project ideas are ready.');
      void refresh();
    } catch (caught) {
      setError(toErrorBody(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      aria-labelledby="projects-heading"
      title={<span id="projects-heading">Project ideas</span>}
      description="Ideas to build, each based on a course you took and a requirement in the posting."
      actions={
        <Button onClick={regenerate} loading={busy} disabled={!!disabledReason}>
          New project ideas
        </Button>
      }
    >
      <p className="text-sm text-ink-soft" data-testid="regenerate-help">
        New project ideas replace only the ideas that are still Pending. Rejected ideas are not suggested again.
      </p>
      {disabledReason ? (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{disabledReason}</p>
      ) : null}
      <ErrorNotice error={error} className="mt-3" />
      <p role="status" aria-live="polite" className="sr-only">
        {message}
      </p>
      {analysis.projectNote ? (
        <Notice tone="info" role="note" className="mt-3" data-testid="project-note">
          {analysis.projectNote}
        </Notice>
      ) : null}
      {analysis.projectIdeas.length === 0 ? (
        <p className="mt-4 text-sm text-ink-soft">There are no project ideas yet.</p>
      ) : (
        <ul className="mt-4 space-y-4" data-testid="project-list">
          {analysis.projectIdeas.map((project) => (
            <li key={project.id}>
              <ProjectIdeaCard project={project} disabledReason={disabledReason} onChange={onProjectChange} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
