// Starts the app for the Playwright tests on a fresh, throwaway database.
// The database file is deleted and recreated, so no destructive Prisma command is needed.
import { execSync, spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

const port = process.env.PORT ?? '3100';
const dbUrl = process.env.DATABASE_URL ?? 'file:./test-e2e.db';
const db = `prisma/${dbUrl.replace(/^file:\.\//, '')}`;
const storage = process.env.STORAGE_DIR ?? '.tmp/e2e-storage';

rmSync(db, { force: true });
rmSync(`${db}-journal`, { force: true });
rmSync(storage, { recursive: true, force: true });
execSync('npx prisma db push --skip-generate', { stdio: 'inherit' });

const server = spawn('npx', ['next', 'dev', '-p', port], { stdio: 'inherit' });
const stop = () => server.kill('SIGTERM');
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
server.on('exit', (code) => process.exit(code ?? 0));
