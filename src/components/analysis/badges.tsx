'use client';

/**
 * Text badges for analysis results. Colour supports the label but never
 * replaces it: every badge says its status in words.
 */
import { Badge, type Tone } from '@/components/ui';
import { MATCH_STATUS_LABELS, PRIORITY_LABELS, type MatchStatus, type Priority } from '@/lib/types';

export const MATCH_STATUS_TONES: Record<MatchStatus, Tone> = {
  ON_RESUME: 'teal',
  TRANSCRIPT_ONLY: 'blue',
  NOT_FOUND: 'red',
};

export function MatchStatusBadge({ status }: { status: MatchStatus }) {
  return <Badge tone={MATCH_STATUS_TONES[status]}>{MATCH_STATUS_LABELS[status]}</Badge>;
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  return <Badge tone={priority === 'REQUIRED' ? 'navy' : 'neutral'}>{PRIORITY_LABELS[priority]}</Badge>;
}
