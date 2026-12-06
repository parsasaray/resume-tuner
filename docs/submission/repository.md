# Repository

**Repository link:** <{{REPO}}>

The repository is public. The `main` branch holds the submitted version.

| Item | Where |
|---|---|
| Source code | `src/` (screens in `src/app/`, API routes in `src/app/api/`, logic in `src/lib/`) |
| Database schema and migrations | `prisma/` |
| Tests | `tests/unit`, `tests/integration`, `tests/component`, `tests/e2e` |
| Sample documents | `tests/fixtures/` |
| Requirement-to-test table | `docs/TEST-COVERAGE.md` |
| Screenshots of every screen | `docs/walkthrough/Resume-Tuner-walkthrough.pdf` |

# Tools

| Tool | Version | Used for |
|---|---|---|
| Node.js | 20 or newer (developed on 26.5) | Runs the app, the build and the tests |
| npm | 10 or newer (developed on 12.0) | Installs libraries and runs scripts |
| Git and GitHub | | Version control and hosting of the repository |
| TypeScript | 5.9 | Language for all source code |
| Next.js | 15.5 | Web framework (App Router), development server and production build |
| SQLite | bundled with Prisma | Local database file, no database server needed |
| Prisma | 6.19 | Database schema, migrations and queries |
| Tailwind CSS | 4.1 | Styling |
| Vitest | 3.2 | Unit, integration and component tests |
| Playwright | 1.56 | Browser tests in Chromium |
| axe-core | 4.14 | Accessibility checks |
| ESLint | 9 | Lint checks |
| Claude Code | | AI coding assistant used during development and testing |
| pandoc | 3 | Builds these PDF documents from Markdown |

# Libraries

Every library is installed by `npm install` from `package.json`. Nothing is installed by hand.

{{LIBRARIES}}

# Build instructions

**You need:** Node.js 20 or newer (it includes npm) and Git. No database server, account or API key is needed.

**1. Get the code and install the libraries**

```
git clone {{REPO}}.git
cd resume-tuner
npm install
```

**2. Create the settings file and the database**

```
cp .env.example .env
npm run setup
```

`npm run setup` creates the local SQLite database file `prisma/dev.db`.

**3. Start the app**

```
npm run dev
```

Open <http://localhost:3000>.

**4. Try it with the sample files**

1. On the Documents screen, upload `tests/fixtures/resume_A.pdf` as the resume and `tests/fixtures/transcript_A.pdf` as the transcript.
2. Paste the contents of `tests/fixtures/job_A.txt` as the job posting.
3. Select **Run Analysis**, then follow the steps in the top bar: Analysis, Recommendations, Review, Updated resume.

**Production build (optional)**

```
npm run build
npm start
```

**Run the tests (optional)**

```
npm run typecheck
npm run lint
npm test
npx playwright install chromium
npm run test:e2e
```

`npm test` runs 1,881 unit, integration and component tests. `npm run test:e2e` runs 167 browser tests.

**AI provider (optional)**

Without a key the app uses its built-in offline matcher. To use Claude instead, add `ANTHROPIC_API_KEY="your key"` to `.env` and restart. The app bar shows which provider is active.
