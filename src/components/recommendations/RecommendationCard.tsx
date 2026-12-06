'use client';

/**
 * One recommendation with its evidence, editable wording and status actions.
 * Used on the Recommendations screen and the Review screen.
 */
import { useId, useRef, useState } from 'react';
import { Badge, Button, CheckboxField, ErrorNotice, TextArea } from '@/components/ui';
import { api } from '@/lib/client/api';
import {
  ACCEPT_AFFIRMATION,
  MAX_WORDING_CHARS,
  MISSING_TYPE_LABELS,
  REC_SECTION_LABELS,
  type RecStatus,
  type RecommendationDTO,
} from '@/lib/types';
import { RecStatusBadge } from './badges';
import { useCardAction } from './useCardAction';

export interface RecommendationCardProps {
  recommendation: RecommendationDTO;
  /** When set, all actions are disabled and this text is shown. */
  disabledReason?: string | null;
  /** Called with the DTO returned by the API. */
  onChange: (next: RecommendationDTO) => void;
}

/** Why "Save wording" is unavailable, or null when it can be saved (FR-33). */
function wordingProblem(draft: string, saved: string): string | null {
  if (draft.trim().length === 0) return 'The wording cannot be blank.';
  if (draft.length > MAX_WORDING_CHARS) {
    const extra = draft.length - MAX_WORDING_CHARS;
    return `The wording must be ${MAX_WORDING_CHARS} characters or fewer. Remove ${extra} ${extra === 1 ? 'character' : 'characters'}.`;
  }
  if (draft.trim() === saved.trim()) return 'Edit the wording to save a change.';
  return null;
}

const STATUS_MESSAGES: Record<RecStatus, string> = {
  PENDING: 'Recommendation moved back to Pending.',
  ACCEPTED: 'Recommendation accepted.',
  REJECTED: 'Recommendation rejected.',
};

export function RecommendationCard({ recommendation, disabledReason, onChange }: RecommendationCardProps) {
  const rec = recommendation;
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState(rec.wording);
  const [savedWording, setSavedWording] = useState(rec.wording);
  const [affirmed, setAffirmed] = useState(false);
  const { busy, error, message, run } = useCardAction();

  // Keep the draft in step when a new wording arrives from the server.
  if (rec.wording !== savedWording) {
    setSavedWording(rec.wording);
    setDraft(rec.wording);
  }

  const locked = !!disabledReason;
  const saveProblem = wordingProblem(draft, rec.wording);
  // FR-33: Accept uses the stored wording, so an unsaved edit must be saved or undone first.
  const unsavedWording = draft.trim() !== rec.wording.trim();

  async function changeStatus(status: RecStatus) {
    const input = status === 'ACCEPTED' ? { status, affirmed: true } : { status };
    const ok = await run(
      status,
      async () => onChange((await api.updateRecommendation(rec.id, input)).recommendation),
      STATUS_MESSAGES[status],
    );
    if (ok) {
      setAffirmed(false);
      // The clicked button may disappear, so keep focus on this card.
      headingRef.current?.focus();
    }
  }

  async function saveWording() {
    await run(
      'wording',
      async () => onChange((await api.updateRecommendation(rec.id, { wording: draft.trim() })).recommendation),
      'Wording saved.',
    );
  }

  return (
    <article
      aria-labelledby={headingId}
      data-testid="recommendation-card"
      className="rounded-card border border-line bg-surface p-5 shadow-card"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <Badge tone="navy">{MISSING_TYPE_LABELS[rec.itemType]}</Badge>
            <RecStatusBadge status={rec.status} />
          </div>
          <h3 id={headingId} ref={headingRef} tabIndex={-1} className="text-lg font-semibold text-ink">
            {rec.itemName}
          </h3>
          <p className="text-sm text-ink-soft">Goes under: {REC_SECTION_LABELS[rec.section]}</p>
        </div>
        <p className="text-sm text-ink-soft">
          <span className="font-semibold text-ink">{rec.coversRequired ? 'Required' : 'Preferred'}</span>
          {' · '}covers {rec.coverageCount} {rec.coverageCount === 1 ? 'requirement' : 'requirements'}
        </p>
      </header>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <p className="text-sm font-semibold text-ink">Requirements covered</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-ink-soft">
            {rec.requirementTexts.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
        {/* FR-26: every recommendation shows where it comes from. */}
        <div className="rounded-lg border border-teal-700/30 bg-teal-50 px-3 py-2" data-testid="evidence">
          <p className="text-sm font-semibold text-teal-800">Evidence from your documents</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-ink">
            {rec.evidence.map((item) => (
              <li key={`${item.type}:${item.label}`}>{item.label}</li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-4">
        <TextArea
          label="Wording for your resume"
          value={draft}
          maxChars={MAX_WORDING_CHARS}
          rows={2}
          disabled={locked}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={saveWording} disabled={locked || !!saveProblem} loading={busy === 'wording'}>
            Save wording
          </Button>
          {!locked && saveProblem ? (
            <span className="text-sm text-ink-soft" data-testid="wording-reason">
              {saveProblem}
            </span>
          ) : null}
        </div>
      </div>

      {locked ? (
        <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" data-testid="disabled-reason">
          {disabledReason}
        </p>
      ) : null}

      <div className="mt-4 border-t border-line pt-4">
        {rec.status !== 'ACCEPTED' ? (
          <CheckboxField
            label={ACCEPT_AFFIRMATION}
            checked={affirmed}
            disabled={locked}
            onChange={(event) => setAffirmed(event.target.checked)}
          />
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {rec.status !== 'ACCEPTED' ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => changeStatus('ACCEPTED')}
              disabled={locked || !affirmed || unsavedWording || busy !== null}
              loading={busy === 'ACCEPTED'}
            >
              Accept
            </Button>
          ) : null}
          {rec.status !== 'REJECTED' ? (
            <Button
              size="sm"
              onClick={() => changeStatus('REJECTED')}
              disabled={locked || busy !== null}
              loading={busy === 'REJECTED'}
            >
              Reject
            </Button>
          ) : null}
          {rec.status !== 'PENDING' ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => changeStatus('PENDING')}
              disabled={locked || busy !== null}
              loading={busy === 'PENDING'}
            >
              Move back to Pending
            </Button>
          ) : null}
        </div>
        {/* FR-32: the reason Accept is off is shown in text, not only by the disabled state. */}
        {!locked && rec.status !== 'ACCEPTED' && !affirmed ? (
          <p className="mt-2 text-sm text-ink-soft" data-testid="accept-reason">
            To accept, check the box &ldquo;{ACCEPT_AFFIRMATION}&rdquo;.
          </p>
        ) : null}
        {!locked && rec.status !== 'ACCEPTED' && unsavedWording ? (
          <p className="mt-2 text-sm text-ink-soft" data-testid="accept-unsaved-reason">
            Save or undo your wording change first.
          </p>
        ) : null}
      </div>

      <ErrorNotice error={error} className="mt-3" />
      <p role="status" aria-live="polite" className="sr-only">
        {message}
      </p>
    </article>
  );
}
