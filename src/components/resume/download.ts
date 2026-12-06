/**
 * Starts a file download by navigating to the download route.
 * Kept in its own module so component tests can replace it (jsdom cannot navigate).
 */
export function startDownload(url: string): void {
  window.location.assign(url);
}
