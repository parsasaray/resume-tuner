'use client';

/**
 * Updated resume screen (FR-37 to FR-40): the notices, the editable preview,
 * the list of changes, Save, and the DOCX and PDF downloads.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button, EmptyState, ErrorNotice, Notice, PageHeader, Spinner } from '@/components/ui';
import { toErrorBody } from '@/lib/client/api';
import { useAnalysis, useUpdatedResume } from '@/lib/client/hooks';
import { AI_NOTICE, LAYOUT_NOTICE } from '@/lib/types';
import { ResumeEditor } from './ResumeEditor';

const LINK_BUTTON =
  'inline-flex items-center rounded-full bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800';

export function UpdatedResumeScreen() {
  const { updatedResume, error, isLoading, refresh } = useUpdatedResume();
  const { analysis } = useAnalysis();

  let body: ReactNode;
  if (isLoading) {
    body = <Spinner label="Loading your updated resume" />;
  } else if (error) {
    body = (
      <ErrorNotice error={toErrorBody(error)} actions={<Button onClick={() => void refresh()}>Try again</Button>} />
    );
  } else if (!updatedResume) {
    body = (
      <EmptyState
        title="No updated resume yet"
        action={
          <Link href="/review" className={LINK_BUTTON}>
            Go to Review
          </Link>
        }
      >
        Accept at least one recommendation or complete a project idea, then select Create Updated Resume on the Review
        screen.
      </EmptyState>
    );
  } else {
    body = <ResumeEditor updatedResume={updatedResume} analysis={analysis} />;
  }

  return (
    <div>
      <PageHeader
        title="Updated resume"
        description="Check the preview, edit any line, then download your resume as DOCX or PDF."
      />
      <div className="mb-6 space-y-3">
        {/* FR-40 and FR-39: exact notices from the specification. */}
        <Notice role="note" tone="info" data-testid="ai-notice">
          {AI_NOTICE}
        </Notice>
        <Notice role="note" tone="info" data-testid="layout-notice">
          {LAYOUT_NOTICE}
        </Notice>
      </div>
      {body}
    </div>
  );
}
