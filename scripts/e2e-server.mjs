// Starts the app for the Playwright tests on a fresh, throwaway database.
// The database file is deleted and recreated, so no destructive Prisma command is needed.
//
// By default the app is built and served in production mode (next build + next start): pages are
// compiled once, so no test depends on the dev server compiling or recompiling a route mid-test
// (a dev recompile can answer a request with a half-written manifest). E2E_DEV=1 uses `next dev`
// instead, which is quicker to start while writing a new test.
import { execSync, spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

const port = process.env.PORT ?? '3100';
const dbUrl = process.env.DATABASE_URL ?? 'file:./test-e2e.db';
const db = `prisma/${dbUrl.replace(/^file:\.\//, '')}`;
const storage = process.env.STORAGE_DIR ?? '.tmp/e2e-storage';
const dev = process.env.E2E_DEV === '1';

rmSync(db, { force: true });
rmSync(`${db}-journal`, { force: true });
rmSync(storage, { recursive: true, force: true });
execSync('npx prisma db push --skip-generate', { stdio: 'inherit' });
if (!dev) execSync('npx next build', { stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production' } });

const server = spawn('npx', ['next', dev ? 'dev' : 'start', '-p', port], { stdio: 'inherit' });
const stop = () => server.kill('SIGTERM');
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
server.on('exit', (code) => process.exit(code ?? 0));
