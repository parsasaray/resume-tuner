# Resume Tuner

Resume Tuner compares a student's resume and unofficial transcript with a target job
posting. It shows which requirements the resume already covers, which ones only the
transcript supports, and which have no support at all. It then recommends courses and
skills to add, suggests project ideas, and builds an updated resume as DOCX and PDF.

Every suggestion is backed by evidence from the student's own documents, and nothing
reaches the resume until the student approves it.

CMPE 131, Software Engineering I. Team: Parsa, Nhu, Jada.

A two-minute silent tour of every screen is in [docs/demo/resume-tuner-demo.mp4](docs/demo/resume-tuner-demo.mp4), and the same screens as a PDF are in [docs/walkthrough/Resume-Tuner-walkthrough.pdf](docs/walkthrough/Resume-Tuner-walkthrough.pdf).

## Run it

You need [Node.js](https://nodejs.org) 20 or newer (it includes npm). Nothing else.

```bash
git clone https://github.com/parsasaray/resume-tuner.git
cd resume-tuner
npm install
cp .env.example .env
npm run setup
npm run dev
```

Then open http://localhost:3000. If port 3000 is busy, run `PORT=3001 npm run dev` and open that port instead.

`npm install` can take a few minutes and prints deprecation and audit warnings. They are harmless.

`npm run setup` creates the local SQLite database (`prisma/dev.db`). No database server,
account or API key is needed: without a key the app uses its built-in offline matcher.

### Optional: use Claude for the AI steps

Add a key to `.env` and restart:

```bash
ANTHROPIC_API_KEY="your key"
```

The app bar shows which AI provider is active. With either provider, AI output is treated
as a proposal: it is validated against a schema and then checked by the fact guards, which
keep only what the uploaded documents support.

## Try it with the sample files

`tests/fixtures/` holds the sample documents from the test plan:

1. Upload `resume_A.pdf` as the resume and `transcript_A.pdf` as the transcript.
2. Paste the contents of `job_A.txt` as the job posting.
3. Select **Run Analysis**.

Expected: Python is On Resume; embedded development, digital logic and data structures are
Transcript Only (through CMPE 146, CMPE 140 and CMPE 126); PCB design is Not Found. The four
failed or withdrawn courses are shown as Not Credited and are ignored.

## How it is organized

| Path | What it holds |
|---|---|
| `src/app/` | The five screens (Documents, Analysis, Recommendations, Review, Updated resume) and the API routes under `src/app/api/` |
| `src/components/` | UI kit, app shell and the components for each screen |
| `src/lib/parsing/` | DocumentParser: upload validation, PDF/DOCX/TXT text extraction, privacy filter, resume, transcript and job posting parsers |
| `src/lib/ai/` | AI providers (offline heuristic, Claude, test double), prompts, and the JSON plus Zod validation with one corrective retry |
| `src/lib/analysis/` | QualificationMatcher, the fact guards, missing items, RecommendationEngine and project ideas |
| `src/lib/resume/` | Updated resume builder and the DOCX and PDF renderers |
| `src/lib/server/` | AnalysisController, sessions, private file storage, stale tracking, retention cleanup |
| `prisma/schema.prisma` | The 12 database models |
| `tests/` | Unit, integration, component and browser tests, plus the fixtures |
| `docs/` | `SPEC.md` (requirements and test cases) and `ARCHITECTURE.md` (module contracts and API) |

## Tools and libraries

| Purpose | Tool |
|---|---|
| Language and runtime | TypeScript 5, Node.js 20+ |
| Web framework and UI | Next.js 15 (App Router), React 19, Tailwind CSS 4, SWR |
| Database | SQLite through Prisma 6 |
| Validation | Zod 3 |
| Reading documents | unpdf (PDF text), mammoth (DOCX text), jszip |
| Writing documents | docx (DOCX), pdf-lib (PDF) |
| AI | @anthropic-ai/sdk (optional; an offline matcher is built in) |
| Fonts | DM Sans and Space Grotesk, bundled through Fontsource |
| Tests | Vitest, Testing Library, jsdom, Playwright |
| Code quality | ESLint, the TypeScript compiler |
| Source control | Git and GitHub |

Exact versions are pinned in `package.json` and `package-lock.json`. `npm install` fetches all of them.

## Tests

```bash
npm run typecheck          # TypeScript
npm run lint               # ESLint
npm run test:unit          # parsers, matcher, fact guards, recommendations, exports
npm run test:integration   # API routes against a real SQLite database
npm run test:component     # React components
npx playwright install chromium   # once, before the browser tests
npm run test:e2e           # full workflow in a real browser
```

`npm run fixtures` regenerates the sample files in `tests/fixtures/`.

## Privacy

- No accounts. One anonymous browser session owns its data, identified by an http-only cookie.
- Uploaded files are stored outside the public folder under random names and are never served directly.
- The transcript file is read in memory and discarded. The student ID, birth date and home address are removed before anything is stored or sent to an AI provider.
- **Delete My Data** removes every file and record for the session at once.
- Data is deleted automatically after 24 hours without activity. `npm run cleanup` runs the same cleanup by hand.
