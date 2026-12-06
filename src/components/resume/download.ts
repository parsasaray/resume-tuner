/**
 * Downloads a file without leaving the app: the file is fetched first, so a
 * refused download (409 out of sync, stale, nothing approved, no session)
 * throws an ApiError the page shows with ErrorNotice instead of a raw JSON page.
 * Kept in its own module so component tests can replace it.
 */
import { ApiError } from '@/lib/client/api';
import { NETWORK_ERROR } from '@/lib/errors';
import type { ApiErrorBody } from '@/lib/types';

const UNEXPECTED: ApiErrorBody = {
  code: 'UNEXPECTED',
  message: 'Something went wrong and the file was not downloaded.',
  action: 'Try again. If it keeps happening, reload the page.',
};

/** The file name from Content-Disposition (attachment; filename="x.pdf"), or the last path segment. */
export function fileNameFrom(header: string | null, url: string): string {
  const match = header?.match(/filename="([^"]+)"/i);
  return match?.[1] ?? url.split('/').pop() ?? 'download';
}

export async function startDownload(url: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'same-origin' });
  } catch {
    throw new ApiError(NETWORK_ERROR, 0);
  }
  if (!response.ok) {
    let body: ApiErrorBody | undefined;
    try {
      body = ((await response.json()) as { error?: ApiErrorBody } | null)?.error;
    } catch {
      body = undefined;
    }
    throw new ApiError(body ?? UNEXPECTED, response.status);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = fileNameFrom(response.headers.get('content-disposition'), url);
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    // Give the browser a moment to start the download before the URL is released.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
  }
}
