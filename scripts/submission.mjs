// Builds the four course submission PDFs into docs/submission/.
// Usage: node scripts/submission.mjs   (optional: TEAM=07 MEMBERS="A, B, C" for the title pages)
// Needs pandoc on the PATH and the Playwright browser (npx playwright install chromium).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const ROOT = process.cwd();
const SRC = path.join(ROOT, 'docs/submission');
const OUT = process.env.SUBMISSION_OUT ?? SRC;
const TEAM = process.env.TEAM ?? '';
const MEMBERS = (process.env.MEMBERS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const DEV_OWNER = process.env.DEV_OWNER ?? MEMBERS[0] ?? 'Team';
const DOCS_OWNER = process.env.DOCS_OWNER ?? (MEMBERS.length ? MEMBERS.join(', ') : 'Team');
const PREFIX = TEAM ? `Team ${TEAM} ` : '';
const VIDEO_URL = process.env.VIDEO_URL ?? 'https://github.com/parsasaray/resume-tuner/blob/main/docs/demo/resume-tuner-demo.mp4';
const REPO = 'https://github.com/parsasaray/resume-tuner';
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;

const PURPOSE = {
  next: 'Web framework: pages, API routes and the server',
  react: 'User interface components',
  'react-dom': 'Renders React in the browser',
  typescript: 'Typed JavaScript for all source code',
  tailwindcss: 'Styling',
  '@tailwindcss/postcss': 'Tailwind build plugin',
  '@prisma/client': 'Database access (SQLite)',
  prisma: 'Database schema and migrations',
  zod: 'Validates request bodies and AI output',
  swr: 'Loads and refreshes data in the browser',
  unpdf: 'Reads text from PDF uploads',
  mammoth: 'Reads text from DOCX uploads',
  jszip: 'Reads DOCX page headers',
  docx: 'Writes the updated resume as DOCX',
  'pdf-lib': 'Writes the updated resume as PDF',
  '@anthropic-ai/sdk': 'Optional AI provider (Claude); off unless an API key is set',
  '@fontsource-variable/dm-sans': 'Body font, bundled locally',
  '@fontsource-variable/space-grotesk': 'Heading font, bundled locally',
  vitest: 'Unit, integration and component tests',
  '@playwright/test': 'Browser (end-to-end) tests',
  '@axe-core/playwright': 'Accessibility checks in the browser tests',
  '@testing-library/react': 'Component tests',
  '@testing-library/jest-dom': 'Component test assertions',
  '@testing-library/user-event': 'Simulated typing and clicking in component tests',
  jsdom: 'Browser-like environment for component tests',
  '@vitejs/plugin-react': 'React support for the test runner',
  'vite-tsconfig-paths': 'Path aliases for the test runner',
  eslint: 'Lint checks',
  'eslint-config-next': 'Lint rules for Next.js',
  '@eslint/eslintrc': 'Lint configuration helper',
  tsx: 'Runs the TypeScript scripts (fixtures, cleanup)',
  '@types/node': 'Type definitions',
  '@types/react': 'Type definitions',
  '@types/react-dom': 'Type definitions',
};

function libraryTable() {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const rows = [];
  for (const [kind, deps] of [['Runtime', pkg.dependencies], ['Development', pkg.devDependencies]]) {
    for (const [name, version] of Object.entries(deps)) {
      rows.push(`| \`${name}\` | ${version.replace(/^[\^~]/, '')} | ${kind} | ${PURPOSE[name] ?? ''} |`);
    }
  }
  return ['| Library | Version | Kind | Used for |', '|---|---|---|---|', ...rows].join('\n');
}

function fill(md) {
  return md
    .replaceAll('{{REPO}}', REPO)
    .replaceAll('{{TEAM}}', TEAM)
    .replaceAll('{{MEMBERS}}', MEMBERS.join(', '))
    .replaceAll('{{DEV_OWNER}}', DEV_OWNER)
    .replaceAll('{{DOCS_OWNER}}', DOCS_OWNER)
    .replaceAll('{{LIBRARIES}}', libraryTable())
    .replaceAll('{{VIDEO}}', VIDEO_URL ? `- **Demo video (90 seconds, no sound, every screen in order):** <${VIDEO_URL}>` : '');
}

function toHtml(md) {
  return execFileSync('pandoc', ['-f', 'markdown', '-t', 'html', '--columns=100000'], { input: md, encoding: 'utf8' });
}

const CSS = `
  @page { size: Letter; }
  * { box-sizing: border-box; }
  body { font-family: 'Times New Roman', Times, serif; font-size: 12pt; line-height: 1.5; color: #111; margin: 0; }
  body.double { line-height: 2; }
  .title { height: 8.6in; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; page-break-after: always; line-height: 1.6; }
  .title .course { font-size: 13pt; margin: 0 0 1.2in; }
  .title h1 { font-size: 30pt; margin: 0 0 .15in; page-break-before: auto; }
  .title .sub { font-size: 18pt; margin: 0 0 1.1in; }
  .title .team { font-size: 14pt; font-weight: bold; margin: 0 0 .1in; }
  .title .members { font-size: 13pt; margin: 0 0 .9in; }
  .title .date { font-size: 12pt; margin: 0; }
  .title .legend { font-size: 11pt; margin: .5in 0 0; }
  h1 { font-size: 18pt; margin: 0 0 .15in; page-break-before: always; }
  h2 { font-size: 14pt; margin: .3in 0 .08in; page-break-after: avoid; }
  h3 { font-size: 12pt; margin: .2in 0 .05in; page-break-after: avoid; }
  p { margin: 0 0 .12in; }
  ul, ol { margin: 0 0 .12in; padding-left: .3in; }
  table { border-collapse: collapse; width: 100%; margin: .08in 0 .2in; font-size: 10.5pt; }
  th, td { border: 1px solid #555; padding: 4px 6px; vertical-align: top; text-align: left; overflow-wrap: anywhere; }
  th { background: #e8e8e8; }
  tr { page-break-inside: avoid; }
  code { font-family: Menlo, Consolas, monospace; font-size: 9.5pt; overflow-wrap: anywhere; }
  pre { background: #f3f3f3; border: 1px solid #ccc; padding: 8px 10px; line-height: 1.4; white-space: pre-wrap; }
  pre code { font-size: 10pt; }
  a { color: #0b3d91; overflow-wrap: anywhere; }
  .chg { background: #fff59d; }
  div.chg { padding: 2px 4px; }
  div.chg th { background: #f3e36b; }
`;

function page({ docTitle, body, double, legend }) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head>
<body class="${double ? 'double' : ''}">
<section class="title">
  <p class="course">CMPE 131: Software Engineering I<br>San Jos&eacute; State University, Fall 2026</p>
  <h1>Resume Tuner</h1>
  <p class="sub">${docTitle}</p>
  ${TEAM ? `<p class="team">Team ${TEAM}</p>` : ''}
  ${MEMBERS.length ? `<p class="members">${MEMBERS.join('<br>')}</p>` : ''}
  <p class="date">December 5, 2026</p>
  ${legend ? '<p class="legend"><span class="chg">Yellow highlight</span> marks text that is new or changed since the earlier graded submissions.</p>' : ''}
</section>
${body}
</body></html>`;
}

const DOCS = [
  { key: 'documentation', file: 'documentation.md', out: `${PREFIX}Resume Tuner Documentation.pdf`, title: 'Documentation', double: true, legend: true },
  { key: 'demo', file: 'demo.md', out: `${PREFIX}Resume Tuner Demo.pdf`, title: 'Demo' },
  { key: 'repository', file: 'repository.md', out: `${PREFIX}Resume Tuner Repository.pdf`, title: 'Repository' },
  { key: 'backlog', file: 'backlog.md', out: `${PREFIX}Resume Tuner Backlog.pdf`, title: 'Project Backlog' },
];

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
for (const doc of DOCS) {
  if (ONLY && !ONLY.includes(doc.key)) continue;
  const source = path.join(SRC, doc.file);
  if (!existsSync(source)) {
    console.log('skipped (no source yet):', doc.file);
    continue;
  }
  const html = page({ docTitle: doc.title, body: toHtml(fill(readFileSync(source, 'utf8'))), double: doc.double, legend: doc.legend });
  const tab = await browser.newPage();
  await tab.setContent(html, { waitUntil: 'load' });
  const target = path.join(OUT, doc.out);
  await tab.pdf({
    path: target,
    format: 'Letter',
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate:
      '<div style="font-family:Times,serif;font-size:9pt;width:100%;text-align:center;">Resume Tuner &middot; ' +
      doc.title +
      ' &middot; Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
    margin: { top: '1in', bottom: '1in', left: '1in', right: '1in' },
  });
  await tab.close();
  console.log('built', target);
}
await browser.close();
