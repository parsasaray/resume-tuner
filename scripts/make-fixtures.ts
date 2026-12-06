/**
 * Writes every fixture from docs/SPEC.md section B into tests/fixtures/.
 * Run with `npm run fixtures`. The generated files are committed.
 * The 10 MiB boundary PDFs are NOT written here: tests build them with
 * makePaddedPdf / makePaddedDocx from tests/fixtures/helpers.ts.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  FIXTURES_DIR,
  FIXTURE_TEXT,
  fixturePath,
  makeBlankPdf,
  makePng,
  makeTextDocx,
  makeTextPdf,
} from '../tests/fixtures/helpers';

async function main(): Promise<void> {
  mkdirSync(FIXTURES_DIR, { recursive: true });

  const files: Record<string, Buffer> = {
    'resume_A.pdf': await makeTextPdf(FIXTURE_TEXT.resume_A),
    'resume_A.docx': await makeTextDocx(FIXTURE_TEXT.resume_A),
    'transcript_A.pdf': await makeTextPdf(FIXTURE_TEXT.transcript_A),
    'transcript_A.docx': await makeTextDocx(FIXTURE_TEXT.transcript_A),
    'job_A.txt': Buffer.from(FIXTURE_TEXT.job_A, 'utf8'),
    'job_A.pdf': await makeTextPdf(FIXTURE_TEXT.job_A),
    'job_A.docx': await makeTextDocx(FIXTURE_TEXT.job_A),
    'job_B.txt': Buffer.from(FIXTURE_TEXT.job_B, 'utf8'),
    'job_empty.txt': Buffer.from(FIXTURE_TEXT.job_empty, 'utf8'),
    'resume_full.pdf': await makeTextPdf(FIXTURE_TEXT.resume_full),
    'invalid.txt': Buffer.from(FIXTURE_TEXT.invalid, 'utf8'),
    'empty.pdf': Buffer.alloc(0),
    'corrupt.pdf': Buffer.from('NOT A PDF', 'ascii'),
    'image.png': makePng(),
    'scanned.pdf': await makeBlankPdf(),
  };

  for (const [name, bytes] of Object.entries(files)) {
    writeFileSync(fixturePath(name), bytes);
    console.log(`wrote tests/fixtures/${name} (${bytes.length} bytes)`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
