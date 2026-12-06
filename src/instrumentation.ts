/**
 * Next.js startup hook. In the Node.js runtime only, starts the FR-42
 * retention sweep: once at start, then every 10 minutes. It never throws, so a
 * database problem cannot stop the server from starting.
 */
export async function register(): Promise<void> {
  // The import must sit inside this positive check: Next.js also compiles this
  // file for the Edge runtime, and only this form lets it drop the Node-only code there.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      const { startRetentionTimer } = await import('./lib/server/retention');
      startRetentionTimer();
    } catch (error) {
      console.error(
        '[instrumentation] retention sweep not started:',
        error instanceof Error ? error.name : typeof error,
      );
    }
  }
}
