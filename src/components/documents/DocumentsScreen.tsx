'use client';

/**
 * Documents screen ("/"): screens 1 and 2 of the UI design. Three uploads on one page,
 * the extracted data to review and fix, and Run Analysis.
 */
import { toErrorBody } from '@/lib/client/api';
import { useWorkspace } from '@/lib/client/hooks';
import type { WorkspaceDTO } from '@/lib/types';
import { Button, EmptyState, ErrorNotice, PageHeader, Spinner } from '@/components/ui';
import { AnnouncerProvider } from './announce';
import { CoursesEditor } from './CoursesEditor';
import { JobEditor } from './JobEditor';
import { ResumeEntriesEditor } from './ResumeEntriesEditor';
import { RunAnalysisPanel } from './RunAnalysisPanel';
import { FileUploadCard, JobPostingCard } from './UploadCards';

export function DocumentsScreen() {
  const { workspace, error, isLoading, refresh } = useWorkspace();

  return (
    <AnnouncerProvider>
      <PageHeader
        title="Your documents"
        description="Add your resume, your unofficial transcript and the job posting. Check what we read from each one, then run the analysis."
      />
      {workspace ? (
        <DocumentsContent workspace={workspace} />
      ) : isLoading || !error ? (
        <div className="py-10" data-testid="workspace-loading">
          <Spinner label="Loading your documents" />
        </div>
      ) : (
        <ErrorNotice
          error={toErrorBody(error)}
          actions={
            <Button size="sm" onClick={() => void refresh()}>
              Try again
            </Button>
          }
        />
      )}
    </AnnouncerProvider>
  );
}

function DocumentsContent({ workspace }: { workspace: WorkspaceDTO }) {
  const { documents, job } = workspace;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8 [&>*]:min-w-0">
      <section aria-label="Uploads" className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-3 [&>*]:min-w-0">
        <FileUploadCard kind="RESUME" document={documents.resume} />
        <FileUploadCard kind="TRANSCRIPT" document={documents.transcript} />
        <JobPostingCard document={documents.job} />
      </section>

      {documents.resume ? (
        <ResumeEntriesEditor entries={workspace.resumeEntries} />
      ) : (
        <EmptyState title="Resume entries">Upload your resume to see and fix the entries we read from it.</EmptyState>
      )}

      {documents.transcript ? (
        <CoursesEditor courses={workspace.courses} />
      ) : (
        <EmptyState title="Courses">Upload your unofficial transcript to see and fix your course list.</EmptyState>
      )}

      {job ? (
        <JobEditor job={job} />
      ) : (
        <EmptyState title="Job requirements">Add the job posting to see and fix its requirements.</EmptyState>
      )}

      <RunAnalysisPanel readiness={workspace.readiness} analysis={workspace.analysis} />
    </div>
  );
}
