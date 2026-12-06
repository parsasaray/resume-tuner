'use client';

/** Status badges for recommendations and project ideas (FR-31). Always a text label. */
import { Badge, type Tone } from '@/components/ui';
import { PROJECT_STATUS_LABELS, REC_STATUS_LABELS, type ProjectStatus, type RecStatus } from '@/lib/types';

const REC_TONES: Record<RecStatus, Tone> = { PENDING: 'neutral', ACCEPTED: 'teal', REJECTED: 'red' };
const PROJECT_TONES: Record<ProjectStatus, Tone> = {
  PENDING: 'neutral',
  PLANNED: 'blue',
  REJECTED: 'red',
  COMPLETED: 'teal',
};

export function RecStatusBadge({ status }: { status: RecStatus }) {
  return (
    <Badge tone={REC_TONES[status]}>
      <span className="sr-only">Status: </span>
      {REC_STATUS_LABELS[status]}
    </Badge>
  );
}

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  return (
    <Badge tone={PROJECT_TONES[status]}>
      <span className="sr-only">Status: </span>
      {PROJECT_STATUS_LABELS[status]}
    </Badge>
  );
}
