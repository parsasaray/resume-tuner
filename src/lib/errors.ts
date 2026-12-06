/**
 * Every error the app can show (FR-43): each one says in plain language what
 * happened (`message`) and what the student can do next (`action`).
 * Safe to import from client code.
 */
import {
  ACCEPT_AFFIRMATION,
  ANALYSIS_TIMEOUT_SECONDS,
  COMPLETE_AFFIRMATION,
  MAX_JOB_TEXT_CHARS,
  MAX_WORDING_CHARS,
  STALE_MESSAGE,
  type ApiErrorBody,
  type DocumentKind,
} from './types';

export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly action: string;

  constructor(code: string, status: number, message: string, action: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.action = action;
  }

  toBody(): ApiErrorBody {
    return { code: this.code, message: this.message, action: this.action };
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError || (typeof value === 'object' && value !== null && (value as { name?: string }).name === 'AppError');
}

const DOC_NAME: Record<DocumentKind, string> = {
  RESUME: 'resume',
  TRANSCRIPT: 'transcript',
  JOB_POSTING: 'job posting',
};
const ALLOWED_TYPES: Record<DocumentKind, string> = {
  RESUME: 'a PDF or DOCX file',
  TRANSCRIPT: 'a PDF file',
  JOB_POSTING: 'a PDF, DOCX, or TXT file',
};

/**
 * Refused download or save while the approvals differ from the ones the updated
 * resume was built from: its stored content may hold items that are no longer approved.
 */
export const RESUME_OUT_OF_SYNC_MESSAGE = 'Your approvals changed since this updated resume was created.';
export const RESUME_OUT_OF_SYNC_ACTION = 'Select Rebuild from current approvals, then download again.';

export const errors = {
  noFile: (kind: DocumentKind) =>
    new AppError('NO_FILE', 400, `No ${DOC_NAME[kind]} file was received.`, `Choose ${ALLOWED_TYPES[kind]} and upload it again.`),

  wrongFileType: (kind: DocumentKind, fileName?: string) =>
    new AppError(
      'WRONG_FILE_TYPE',
      415,
      `${fileName ? `"${fileName}"` : 'This file'} is not a supported file type for the ${DOC_NAME[kind]}.`,
      `Upload the ${DOC_NAME[kind]} as ${ALLOWED_TYPES[kind]}. Your previous ${DOC_NAME[kind]} was kept.`,
    ),

  fileTooLarge: (kind: DocumentKind) =>
    new AppError(
      'FILE_TOO_LARGE',
      413,
      `This ${DOC_NAME[kind]} file is larger than the 10 MB limit.`,
      `Upload a file that is 10 MB or smaller. Your previous ${DOC_NAME[kind]} was kept.`,
    ),

  emptyFile: (kind: DocumentKind) =>
    new AppError(
      'EMPTY_FILE',
      400,
      `This ${DOC_NAME[kind]} file is empty.`,
      `Choose a file that has content and upload it again. Your previous ${DOC_NAME[kind]} was kept.`,
    ),

  unreadableFile: (kind: DocumentKind) =>
    new AppError(
      'UNREADABLE_FILE',
      422,
      `We couldn't read this ${DOC_NAME[kind]} file. It may be damaged, password-protected, or not really ${ALLOWED_TYPES[kind]}.`,
      `Open the file on your computer to check it, then upload a working copy. Your previous ${DOC_NAME[kind]} was kept.`,
    ),

  noTextFound: (kind: DocumentKind) =>
    new AppError(
      'NO_TEXT_FOUND',
      422,
      `We couldn't find any text in this ${DOC_NAME[kind]}. It looks like a scanned image.`,
      `Upload a text-based file instead. Your previous ${DOC_NAME[kind]} was kept.`,
    ),

  jobTextEmpty: () =>
    new AppError('JOB_TEXT_EMPTY', 400, 'The job posting text is empty.', 'Paste the text of the job posting, or upload it as a file.'),

  jobTextTooLong: (length: number) =>
    new AppError(
      'JOB_TEXT_TOO_LONG',
      400,
      `The pasted job posting has ${length.toLocaleString('en-US')} characters, which is over the ${MAX_JOB_TEXT_CHARS.toLocaleString('en-US')}-character limit.`,
      `Shorten the text to ${MAX_JOB_TEXT_CHARS.toLocaleString('en-US')} characters or fewer, or upload the posting as a file. Your previous job posting was kept.`,
    ),

  validation: (message: string, action = 'Correct the highlighted value and save again.') =>
    new AppError('VALIDATION', 400, message, action),

  notFound: (what: string) =>
    new AppError('NOT_FOUND', 404, `That ${what} no longer exists.`, 'Reload the page to see the current information.'),

  noSession: () =>
    new AppError(
      'NO_SESSION',
      401,
      'Your session was not found. It may have been deleted, or it expired after 24 hours without activity.',
      'Reload the page to start again and upload your documents.',
    ),

  analysisNotReady: (missing: string) =>
    new AppError('ANALYSIS_NOT_READY', 409, `The analysis can't start yet: ${missing}`, 'Add what is missing, then run the analysis.'),

  analysisNotFound: () =>
    new AppError('ANALYSIS_NOT_FOUND', 404, 'There are no analysis results yet.', 'Run the analysis from the Documents step.'),

  analysisStale: () => new AppError('ANALYSIS_STALE', 409, STALE_MESSAGE, 'Run the analysis again, then repeat this action.'),

  analysisRunning: () =>
    new AppError('ANALYSIS_RUNNING', 409, 'The analysis is still running.', 'Wait for it to finish, then try again.'),

  analysisFailed: () =>
    new AppError(
      'ANALYSIS_FAILED',
      502,
      'The analysis could not be completed because the AI service returned an error.',
      'Select Retry to run it again. Your uploaded documents are still here.',
    ),

  /**
   * limitMs is the configured limit (ANALYSIS_TIMEOUT_MS), so the message states the limit actually applied.
   * The test-control override only shortens runs in tests and keeps the configured wording.
   */
  analysisTimeout: (limitMs: number = ANALYSIS_TIMEOUT_SECONDS * 1000) =>
    new AppError(
      'ANALYSIS_TIMEOUT',
      504,
      `The analysis took longer than ${describeLimit(limitMs)} and was stopped.`,
      'Select Retry to run it again. Your uploaded documents are still here.',
    ),

  aiInvalidOutput: () =>
    new AppError(
      'AI_INVALID_OUTPUT',
      502,
      'The AI service returned results we could not verify, so nothing was saved.',
      'Select Retry to run it again. Your uploaded documents are still here.',
    ),

  affirmationRequired: () =>
    new AppError(
      'AFFIRMATION_REQUIRED',
      400,
      'A recommendation can only be accepted after you confirm it is accurate.',
      `Check the box "${ACCEPT_AFFIRMATION}", then accept it.`,
    ),

  completionConfirmationRequired: () =>
    new AppError(
      'COMPLETION_CONFIRMATION_REQUIRED',
      400,
      'A project can only be marked Completed after you confirm that you finished it.',
      `Check the box "${COMPLETE_AFFIRMATION}" and enter a description, then confirm.`,
    ),

  descriptionRequired: () =>
    new AppError(
      'DESCRIPTION_REQUIRED',
      400,
      'A completed project needs a description.',
      `Enter a description of up to ${MAX_WORDING_CHARS} characters, then confirm.`,
    ),

  textTooLong: (what: string, length: number) =>
    new AppError(
      'TEXT_TOO_LONG',
      400,
      `The ${what} has ${length} characters, which is over the ${MAX_WORDING_CHARS}-character limit.`,
      `Shorten it to ${MAX_WORDING_CHARS} characters or fewer and save again.`,
    ),

  textBlank: (what: string) =>
    new AppError('TEXT_BLANK', 400, `The ${what} cannot be blank.`, 'Enter some text and save again.'),

  resumeNotAvailable: () =>
    new AppError(
      'RESUME_NOT_AVAILABLE',
      409,
      "An updated resume can't be created yet because nothing has been approved.",
      'Accept at least one recommendation or mark one project idea as Completed first.',
    ),

  noUpdatedResume: () =>
    new AppError(
      'NO_UPDATED_RESUME',
      404,
      'There is no updated resume to show yet.',
      'Select Create Updated Resume on the Review step first.',
    ),

  resumeOutOfSync: () =>
    new AppError('RESUME_OUT_OF_SYNC', 409, RESUME_OUT_OF_SYNC_MESSAGE, RESUME_OUT_OF_SYNC_ACTION),

  noProjectBasis: () =>
    new AppError(
      'NO_PROJECT_BASIS',
      409,
      'No new project ideas can be suggested because none of your courses relate to this posting.',
      'Add related courses or requirements, then run the analysis again.',
    ),

  requestTooLarge: () =>
    new AppError('REQUEST_TOO_LARGE', 413, 'This upload is larger than the 10 MB limit.', 'Upload a file that is 10 MB or smaller.'),

  badRequest: (message = 'The request could not be understood.') =>
    new AppError('BAD_REQUEST', 400, message, 'Reload the page and try again.'),

  internal: () =>
    new AppError(
      'INTERNAL',
      500,
      'Something went wrong on our side and the action was not completed.',
      'Try again. If it keeps happening, reload the page.',
    ),
};

/** Shown by the client when the server cannot be reached at all. */
export const NETWORK_ERROR: ApiErrorBody = {
  code: 'NETWORK',
  message: "We couldn't reach Resume Tuner.",
  action: 'Check your connection and try again. Nothing you uploaded was lost.',
};

/** "120 seconds", "1 second", or "300 milliseconds" for a limit under one second. */
function describeLimit(limitMs: number): string {
  if (limitMs < 1000) return `${Math.max(1, Math.round(limitMs))} milliseconds`;
  const seconds = Math.round(limitMs / 1000);
  return seconds === 1 ? '1 second' : `${seconds} seconds`;
}
