/**
 * Upload validation (FR-1, FR-2, FR-5, FR-10).
 * Decides the file kind by extension AND content, in this order:
 * no file, empty, too large, wrong type, unreadable.
 */
import { errors } from '../errors';
import { MAX_FILE_BYTES, type DocumentKind } from '../types';

export type FileKind = 'pdf' | 'docx' | 'txt';

export const MIME_TYPES: Record<FileKind, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
};

/** Resume: PDF or DOCX (FR-1). Transcript: PDF only (FR-5). Job posting: PDF, DOCX or TXT (FR-10). */
export const ALLOWED_KINDS: Record<DocumentKind, readonly FileKind[]> = {
  RESUME: ['pdf', 'docx'],
  TRANSCRIPT: ['pdf'],
  JOB_POSTING: ['pdf', 'docx', 'txt'],
};

const EXTENSIONS: Record<string, FileKind> = { pdf: 'pdf', docx: 'docx', txt: 'txt' };

function kindFromMime(mimeType: string | null | undefined): FileKind | null {
  const mime = (mimeType ?? '').split(';')[0].trim().toLowerCase();
  for (const kind of Object.keys(MIME_TYPES) as FileKind[]) {
    if (MIME_TYPES[kind] === mime) return kind;
  }
  return null;
}

/** The kind the file claims to be: its extension, or its MIME type when it has no extension. */
export function claimedKind(fileName: string, mimeType?: string | null): FileKind | null {
  const match = /\.([A-Za-z0-9]+)$/.exec(fileName.trim());
  if (match) return EXTENSIONS[match[1].toLowerCase()] ?? null;
  return kindFromMime(mimeType);
}

export function looksLikePdf(buffer: Buffer): boolean {
  // The header may follow a few junk bytes; pdf.js accepts it within the first 1 KB.
  return buffer.subarray(0, 1024).includes('%PDF-');
}

export function looksLikeDocx(buffer: Buffer): boolean {
  const isZip = buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
  // Zip entry names are stored uncompressed, so the name is visible in the raw bytes.
  return isZip && buffer.includes('word/document.xml');
}

export function looksLikeText(buffer: Buffer): boolean {
  if (buffer.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
}

const CONTENT_CHECKS: Record<FileKind, (buffer: Buffer) => boolean> = {
  pdf: looksLikePdf,
  docx: looksLikeDocx,
  txt: looksLikeText,
};

/** Checks size, emptiness, extension and magic bytes. Throws AppError from errors.*; returns the detected kind. */
export function validateUpload(input: {
  docKind: DocumentKind;
  fileName: string;
  mimeType?: string | null;
  buffer: Buffer;
}): { fileKind: FileKind; mimeType: string } {
  const { docKind, fileName, mimeType, buffer } = input;
  if (!buffer || !Buffer.isBuffer(buffer)) throw errors.noFile(docKind);
  if (buffer.length === 0) throw errors.emptyFile(docKind);
  if (buffer.length > MAX_FILE_BYTES) throw errors.fileTooLarge(docKind);

  const kind = claimedKind(fileName ?? '', mimeType);
  if (!kind || !ALLOWED_KINDS[docKind].includes(kind)) throw errors.wrongFileType(docKind, fileName || undefined);

  // A ".pdf" holding "NOT A PDF" is unreadable, not the wrong type.
  if (!CONTENT_CHECKS[kind](buffer)) throw errors.unreadableFile(docKind);

  return { fileKind: kind, mimeType: MIME_TYPES[kind] };
}
