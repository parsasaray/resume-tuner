# Resume Tuner: architecture and module contracts

Read `docs/SPEC.md` first. This file is the contract between modules: the signatures
here are what other modules import. Do not rename or reshape them. If a signature
truly cannot work, keep the exported name and adapt internally.

## Stack

- Next.js 15 (App Router), React 19, TypeScript (strict), Tailwind CSS v4.
- Prisma 6 with SQLite. Status columns are strings; list columns hold JSON text.
- Zod 3 for every request body and every AI response.
- `unpdf` (PDF text), `mammoth` (DOCX text), `jszip`, `docx` (DOCX output), `pdf-lib` (PDF output).
- `@anthropic-ai/sdk` for the Claude provider. A built-in offline provider is the default when no API key is set.
- Vitest 3 (projects: `unit`, `integration`, `component`), Testing Library, Playwright.
- All dependencies are already installed. Do not add packages or edit `package.json`.

## Already written (import these, do not rewrite them)

| File | Contents |
|---|---|
| `prisma/schema.prisma` | All 12 models. Only the server/API owner may change it. |
| `src/lib/types.ts` | Status vocabularies, labels, exact notice strings, limits, Zod request schemas, every DTO, `ResumeDocument`, `ChangeItem`. |
| `src/lib/errors.ts` | `AppError`, `errors.*` factories (message + next action), `NETWORK_ERROR`. |
| `src/lib/config.ts` | `config` (limits, storage dir, timeouts, provider name, test mode). Server only. |
| `src/lib/db.ts` | `prisma` singleton. |
| `src/lib/ai/provider.ts` | `AiProvider` interface, raw input/output types, `AiOutputError`, `AiServiceError`. |
| `src/lib/text/normalize.ts` | `normalizeText`, `tokenize`, `contentTokens`, `stem`, `similarity`, `containsPhrase`, `containsCourseCode`, `firstSentence`, `capitalizeFirst`. |
| `src/lib/client/api.ts` | `api.*` typed fetch client, `ApiError`, `toErrorBody`, `DOWNLOAD_URLS`. |
| `src/lib/client/hooks.ts` | `useWorkspace`, `useAnalysis` (polls while running), `useUpdatedResume`, `refreshAll`, `clearAll`, `isRunning`. |
| `src/components/ui/index.tsx` | `Button`, `Card`, `PageHeader`, `EmptyState`, `Badge`, `Notice`, `ErrorNotice`, `TextField`, `TextArea`, `SelectField`, `CheckboxField`, `ConfirmDialog`, `Spinner`, `cx`. |
| `src/components/AppShell.tsx` | Brand bar, five-step nav, `StaleBanner`, `DeleteMyData`. Wrapped around every page by `src/app/layout.tsx`. |
| `src/app/globals.css` | Tailwind theme tokens (`navy-900`, `paper`, `surface`, `line`, `ink`, `ink-soft`, `teal-700`, `amber-100`, `red-50`, `highlight` ...), `.rt-input`, `.rt-added`. |

## File ownership

Each area has one owner. Never edit a file outside your area; if another area has a bug that blocks you,
describe it in your final report instead.

| Area | Owns |
|---|---|
| Parsing | `src/lib/parsing/**`, `scripts/make-fixtures.ts`, `tests/fixtures/**`, `tests/unit/parsing/**` |
| AI and matching | `src/lib/ai/**` (except `provider.ts`), `src/lib/analysis/matcher.ts`, `src/lib/analysis/factGuard.ts`, `tests/unit/ai/**`, `tests/unit/matching/**` |
| Recommendations | `src/lib/analysis/missing.ts`, `wordingGuard.ts`, `recommendations.ts`, `projects.ts`, `tests/unit/recommendations/**` |
| Resume export | `src/lib/resume/**`, `tests/unit/resume/**` |
| Server and API | `src/lib/server/**`, `src/app/api/**`, `src/instrumentation.ts`, `scripts/cleanup.ts`, `prisma/**`, `tests/integration/**` |
| UI: documents | `src/app/page.tsx`, `src/components/documents/**`, `tests/component/documents/**` |
| UI: analysis | `src/app/analysis/**`, `src/app/recommendations/**`, `src/components/analysis/**`, `src/components/recommendations/**`, `tests/component/analysis/**`, `tests/component/recommendations/**` |
| UI: review and resume | `src/app/review/**`, `src/app/resume/**`, `src/components/review/**`, `src/components/resume/**`, `tests/component/review/**`, `tests/component/resume/**` |
| End to end | `tests/e2e/**` |

---

## Module contracts

### Parsing (`src/lib/parsing/`)

```ts
// validateUpload.ts
export type FileKind = 'pdf' | 'docx' | 'txt';
/** Checks size, emptiness, extension and magic bytes. Throws AppError from errors.*; returns the detected kind. */
export function validateUpload(input: {
  docKind: DocumentKind; fileName: string; mimeType?: string | null; buffer: Buffer;
}): { fileKind: FileKind; mimeType: string };

// extractText.ts
/** Plain text with line breaks preserved. Throws errors.unreadableFile(kind) or errors.noTextFound(kind). */
export async function extractText(buffer: Buffer, fileKind: FileKind, docKind: DocumentKind): Promise<string>;

// privacy.ts
/** Removes student ID, birth date and home address lines/values. Run on ALL text before it is stored or sent to an AI. */
export function redactPersonalInfo(text: string): {
  text: string; removed: { studentId: number; birthDate: number; address: number };
};
/** True if the text still contains something that looks like a student ID, birth date or street address. */
export function containsPersonalInfo(text: string): boolean;

// resumeParser.ts
export function parseResume(text: string): ParsedResumeEntry[];        // types from ai/provider.ts
// transcriptParser.ts
export function parseTranscript(text: string): ParsedCourse[];
export function gradeToStatus(grade: string | null | undefined): CourseStatus;
export function normalizeGrade(grade: string | null | undefined): string | null;  // "[no grade]" -> null
// jobParser.ts
export function parseJobPosting(text: string): ParsedJob;
```

Rules:

- Allowed types: resume PDF or DOCX; transcript PDF only; job posting PDF, DOCX or TXT. Decide by extension AND content (`%PDF-` header; DOCX is a zip containing `word/document.xml`; TXT is valid UTF-8 with no NUL bytes). A `.pdf` holding `NOT A PDF` is `unreadableFile`. A zero-byte file is `emptyFile`. Size above `MAX_FILE_BYTES` is `fileTooLarge`. Check order: no file, empty, too large, wrong type, unreadable.
- A PDF with no extractable text (scanned image) is `noTextFound`.
- PDF extraction must rebuild real lines (group text items by their y position) so one transcript row stays one line. A big PDF (10 MiB of padding) must still parse quickly.
- `parseResume`: lines before the first heading are `HEADER`. Headings are matched loosely (Education; Skills / Technical Skills; Projects; Experience / Work Experience / Employment; anything else unknown goes to `OTHER` with its heading text kept as part of nothing, the entries just land in OTHER). One entry per line or bullet. In Skills, split a line on `;` `,` `|` `•` into separate skills. Do not split on commas elsewhere.
- `parseTranscript`: one course per row. Must handle the fixture's pipe-separated rows and also whitespace-separated rows such as `CMPE 146 Embedded Systems 3.0 A`. Code = letters + number (`CMPE 146`, `EE 90`, `MATH 30`, `CS 46B`). Units: `3 units`, `1 unit`, `3.0`. Term: `Fall 2026`. Lines that are not courses (name, IDs, headers, totals, GPA) are ignored.
- `parseJobPosting`: title from `Job title:` / `Title:` / `Position:` / `Role:` (else the first short line); company from `Company:` (stop at the first period). Requirement groups: `Required` / `Requirements` / `Must have` / `Qualifications` / `Minimum qualifications` give REQUIRED; `Preferred` / `Plus` / `Nice to have` / `Bonus` / `Desired` give PREFERRED. Split a group on `;` and, when there are no semicolons, on `,` and on bullets and newlines. Trim trailing periods. Works for one-line postings (`Required: Python. Plus: SQL. Preferred: Linux. Nice to have: Git.`) and for multi-line bulleted postings. A sentence with "preferred", "a plus" or "nice to have" inside a required list is PREFERRED. `job_empty.txt` gives zero requirements. De-duplicate case-insensitively.

### AI layer (`src/lib/ai/`)

```ts
// index.ts
export function getAiProvider(): AiProvider;          // chosen by config.aiProvider, cached per name
export function resetAiProviderCache(): void;         // tests

// structured.ts
/**
 * Calls `generate` to get raw model text, parses it as JSON and validates it with `schema`.
 * On failure, calls `generate` once more with a correction prompt that includes the validation
 * errors. Still invalid: throws AiOutputError. This is the only path AI output takes into the app.
 */
export async function generateStructured<T>(options: {
  operation: string;
  schema: z.ZodType<T>;
  generate: (attempt: 1 | 2, correction: string | null) => Promise<string>;
}): Promise<T>;

// schemas.ts   Zod schemas for every provider output (extraction, matches, wordings, project ideas)
// prompts.ts   SYSTEM_RULES plus one prompt builder per operation
// heuristicProvider.ts, anthropicProvider.ts, mockProvider.ts
```

`SYSTEM_RULES` must state, in these words or close to them:

1. Use only the supplied documents.
2. Never invent facts.
3. Every recommendation needs evidence.
4. Not Credited courses are ineligible.
5. Not Found requirements cannot receive recommendations.
6. Do not claim projects are completed without user confirmation.
7. Do not create unsupported resume content.
8. Respond with JSON only, matching the given schema.

**Heuristic provider** (default, offline, deterministic):

- Extraction delegates to `src/lib/parsing` (`parseResume`, `parseTranscript`, `parseJobPosting`).
- `matchRequirements` matches by meaning with stemmed tokens, a synonym/concept table (js = javascript, c plus plus = c++, os = operating systems, oop = object oriented, ml = machine learning, db/sql/databases, git/version control, and so on) and generic-word removal (development, systems, engineering, programming, design, experience, knowledge, skills, fundamentals, introduction, lab, project). A requirement matches a resume entry or course when all of its significant tokens are found there, or a concept links them. `embedded development` matches `Embedded Systems`; `digital logic` matches `Digital Logic Lab`; `PCB design` matches nothing in the baseline; `quantum cryptography` matches nothing. Never match on generic words alone.
- `writeRecommendationWordings` and `suggestProjectIdeas` return `[]` (the engine then uses templates).

**Anthropic provider**: written against the official `@anthropic-ai/sdk` documentation. Uses `new Anthropic()` (zero-arg),
model `config.anthropicModel` (default `claude-opus-5-5`), adaptive thinking, no `temperature`, no assistant prefill, no
forced `tool_choice`, structured outputs through `output_config.format`, checks `stop_reason` (handles `refusal` and
`max_tokens`), and maps typed SDK errors to `AiServiceError`. Every call goes through `generateStructured`. The client
is created lazily and is injectable for tests (`createAnthropicProvider(client?)`).

**Mock provider** (`AI_PROVIDER=mock`, tests): behaves like the heuristic provider, plus a scenario switch
`setMockScenario(s)` with `'normal' | 'fail-once' | 'fail-always' | 'invalid-once' | 'invalid-always' | 'slow' | 'fabricate'`.
`fabricate` returns invented evidence ids, a Not Credited course id, and wordings such as
"Improved throughput by 50% with AWS and C++; led a team" so tests can prove the guards reject them.
`invalid-*` returns malformed JSON through `generateStructured` so the retry path is exercised.

### Matching (`src/lib/analysis/matcher.ts`, `factGuard.ts`)

```ts
export interface GuardedMatch {
  requirementId: string; requirementText: string; priority: Priority;
  status: MatchStatus; reason: string;
  evidenceType: 'RESUME_ENTRY' | 'COURSE' | null;
  resumeEntryId: string | null; courseId: string | null; evidenceText: string | null;
  supportingCourseIds: string[];          // every eligible course that supports the requirement
}
export interface MatchContext {
  requirements: { id: string; text: string; priority: Priority }[];
  resumeEntries: { id: string; section: ResumeSectionKey; text: string }[];
  courses: { id: string; code: string; title: string; status: CourseStatus }[];   // ALL courses, any status
}
/** QualificationMatcher.compare: filters out Not Credited courses and HEADER entries, asks the provider, applies the guard. */
export async function matchRequirements(provider: AiProvider, ctx: MatchContext): Promise<GuardedMatch[]>;

// factGuard.ts
/** Exactly one GuardedMatch per requirement, in requirement order. */
export function guardMatches(raw: RawMatch[], ctx: MatchContext): GuardedMatch[];
export function courseLabel(course: { code: string; title: string }): string;     // "CMPE 146 Embedded Systems"
/** Keeps only extracted items whose text really occurs in the source text. */
export function guardExtractedResume(entries: ParsedResumeEntry[], sourceText: string): ParsedResumeEntry[];
export function guardExtractedCourses(courses: ParsedCourse[], sourceText: string): ParsedCourse[];
export function guardExtractedJob(job: ParsedJob, sourceText: string): ParsedJob;
```

Guard rules: unknown ids are dropped; Not Credited course ids are dropped; HEADER entries are never evidence; a
requirement missing from the provider output becomes Not Found. Status is recomputed from what survives: any resume
entry gives ON_RESUME (evidence = the best entry, Skills section preferred); else any course gives TRANSCRIPT_ONLY
(evidence = `courseLabel`); else NOT_FOUND with no evidence. `reason` is one sentence (use `firstSentence`); when the
provider's reason is empty or the status changed, write a template reason, e.g. `Your resume lists "Python" under Skills.`,
`CMPE 146 Embedded Systems on your transcript covers this, but your resume does not mention it.`,
`No resume entry or credited course shows this requirement.`

### Recommendations (`src/lib/analysis/missing.ts`, `wordingGuard.ts`, `recommendations.ts`, `projects.ts`)

```ts
// missing.ts   QualificationMatcher.identifyGaps
export interface MissingItemDraft {
  key: string;                       // stable: `${type}:${normalized name}`
  type: MissingType; name: string;
  courseId: string; courseLabel: string;
  requirementIds: string[]; requirementTexts: string[];
  coversRequired: boolean;
}
export function identifyMissingItems(input: {
  matches: GuardedMatch[];
  courses: { id: string; code: string; title: string; status: CourseStatus }[];
  resumeEntries: { section: ResumeSectionKey; text: string }[];
}): MissingItemDraft[];
export function isLabOrProjectCourse(title: string): boolean;          // Lab, Laboratory, Project, Capstone

// wordingGuard.ts   the fact guard for resume wording (FR-25)
export interface WordingGuardResult { ok: boolean; reasons: string[] }
/**
 * Rejects wording that contains: any number not present in the allowed sources; any content word (after stemming)
 * that is not in the allowed vocabulary; achievement or leadership claims; more than one line; over 300 characters.
 * Allowed vocabulary = the supporting course code and title, the supported requirement texts, the item name,
 * and a short neutral list (coursework, course, relevant, lab, work, covering, including, in, progress, completed).
 */
export function guardWording(wording: string, allowed: { texts: string[] }): WordingGuardResult;

// recommendations.ts   RecommendationEngine
export interface RecommendationDraft {
  missingKey: string; section: RecSection;
  suggestedWording: string; wordingSource: 'AI' | 'TEMPLATE';
  evidence: EvidenceDTO[];
  coversRequired: boolean; coverageCount: number; relevanceScore: number; rank: number;
}
export function sectionFor(type: MissingType): RecSection;
export function templateWording(item: MissingItemDraft, course: { code: string; title: string; status: CourseStatus }): string;
export async function generateRecommendations(provider: AiProvider, input: {
  items: MissingItemDraft[];
  courses: { id: string; code: string; title: string; status: CourseStatus }[];
  resumeEntries: { section: ResumeSectionKey; text: string }[];
}): Promise<RecommendationDraft[]>;                 // one per item, already ranked (rank starts at 1)
export function rankRecommendations<T extends { coversRequired: boolean; coverageCount: number }>(items: T[]): T[];

// projects.ts
export interface ProjectIdeaDraft {
  title: string; description: string;
  courseIds: string[]; courseLabels: string[];
  requirementIds: string[]; requirementTexts: string[];
  effort: Effort;
}
export interface ProjectContext {
  matches: GuardedMatch[];
  courses: { id: string; code: string; title: string; status: CourseStatus }[];
  resumeEntries: { section: ResumeSectionKey; text: string }[];
  avoidTitles: string[];             // rejected and kept ideas
}
export const MIN_PROJECT_IDEAS = 3; export const MAX_PROJECT_IDEAS = 5;
/** Keeps only ideas that pass every rule below. */
export function guardProjectIdeas(raw: RawProjectIdea[], ctx: ProjectContext): ProjectIdeaDraft[];
/** Provider ideas first (guarded), then template ideas until `count` is reached or no grounded idea is left. */
export async function generateProjectIdeas(provider: AiProvider, ctx: ProjectContext, count: number):
  Promise<{ ideas: ProjectIdeaDraft[]; note: string | null }>;
export function isSameIdea(a: string, b: string): boolean;             // title similarity, used for "never again"
```

Rules:

- Missing course: an eligible course in some match's `supportingCourseIds` whose code (`containsCourseCode`) and title (`containsPhrase`) are both absent from every resume entry. Type LAB_OR_PROJECT_COURSE when the title has Lab, Laboratory, Project or Capstone, else COURSE. Name = `courseLabel`.
- Missing skill: one per TRANSCRIPT_ONLY requirement. Name = the requirement text exactly as the posting words it. Supporting course = the match's evidence course.
- `sectionFor`: COURSE gives RELEVANT_COURSEWORK, SKILL gives SKILLS, LAB_OR_PROJECT_COURSE gives PROJECTS.
- Template wording (always passes the guard): course `CMPE 146 Embedded Systems`, plus ` (in progress)` when the course is In Progress; skill `Embedded development (CMPE 146 Embedded Systems coursework)`; lab `CMPE 140 Digital Logic Lab: course lab work in digital logic`.
- Provider wording is used only if `guardWording` passes; otherwise the template (`wordingSource: 'TEMPLATE'`).
- Evidence always lists the supporting course (`{ type: 'COURSE', label }`). No evidence, no recommendation.
- Rank: `coversRequired` first, then higher `coverageCount`, then SKILL before COURSE before LAB, then name. `relevanceScore` is 0 to 100 and consistent with that order.
- Project ideas: every course listed must be eligible and must support at least one listed requirement (from `supportingCourseIds`); every listed requirement must not be NOT_FOUND; at least one course and one requirement; title 4 to 80 characters, description 20 to 300 characters, written as something to build ("Build ..."), never as something already done; not `isSameIdea` with a resume Projects entry or any `avoidTitles`; no duplicates in the batch. Template ideas must offer enough variety that five regenerations of the baseline still produce new titles.
- `note` is set when fewer than `MIN_PROJECT_IDEAS` grounded ideas exist, e.g. `Only 2 project ideas could be based on your courses and this posting.` or `No project ideas could be suggested because none of your credited courses relate to this posting.`

### Resume export (`src/lib/resume/`)

```ts
// builder.ts
export function buildUpdatedResume(input: {
  resumeEntries: { id: string; section: ResumeSectionKey; text: string; position: number }[];
  acceptedRecommendations: { id: string; section: RecSection; wording: string }[];     // in rank order
  completedProjects: { id: string; title: string; completedDescription: string }[];
}): { content: ResumeDocument; changes: ChangeItem[] };
export function approvalSignature(input: {
  acceptedRecommendations: { id: string; wording: string }[];
  completedProjects: { id: string; completedDescription: string }[];
}): string;
/** Canonical plain text of a resume document; DOCX and PDF must both contain exactly these lines. */
export function resumeToLines(doc: ResumeDocument): string[];
// docx.ts / pdf.ts
export async function renderDocx(doc: ResumeDocument): Promise<Buffer>;
export async function renderPdf(doc: ResumeDocument): Promise<Buffer>;
```

Rules: original entries keep their exact text and order, section by section in the order the sections first appear
(`added: false`). Accepted course recommendations become items in Education with `group: 'Relevant Coursework'`,
skills go to Skills, PROJECTS recommendations and completed projects go to Projects (`"Title: description"`), all
`added: true` with `source`. A missing section is created (`created: true`, a CREATED_SECTION change). An item whose
normalized text already exists in the document (or, for a course, whose code or title already appears in Education)
is skipped with a SKIPPED_DUPLICATE change. Pending, Rejected and Planned items never appear. Output is one standard
single-column layout: name large, contact lines, then each heading and its items, with the group sub-label
"Relevant Coursework" before grouped items. Text outside WinAnsi must not crash the PDF (substitute safely). Long
lines wrap; long resumes paginate. The DOCX and the PDF contain the same text in the same order.

### Server (`src/lib/server/`)

Route handlers stay thin and call these services. Handlers take `(request: NextRequest, ctx)` and read the cookie
from `request`; never use `next/headers`, so integration tests can call handlers directly. Dynamic params are
`ctx: { params: Promise<{ id: string }> }` (Next 15). Every handler: `export const dynamic = 'force-dynamic'` and
`export const runtime = 'nodejs'`.

- `http.ts`: `handle(request, fn)` wraps a handler, converts `AppError`, `ZodError` and unknown errors into `{ error: { code, message, action } }`, and never logs file contents or extracted text. `readJson(request, schema)`.
- `session.ts`: cookie `rt_session` (httpOnly, sameSite lax, path `/`, random 32-byte token; only its SHA-256 is stored). `getSession(request)`, `requireSession(request)`, `createSession()`, `touch(sessionId)`, `deleteSessionData(sessionId)` (rows, files, cookie).
- `storage.ts`: files under `config.storageDir/<sessionId>/<random>.<ext>`, outside `public/`. `saveFile`, `readFile`, `deleteFile`, `deleteSessionFiles`.
- `documents.ts`: DocumentParser. Upload flow is validate, extract text, redact, extract entries through the provider with the extraction guard and the rule-based parser as fallback, then replace the previous document and its extracted rows in one transaction. On any failure nothing changes (FR-2). Transcript files are never written to disk.
- `stale.ts`: `markStale(sessionId)` sets `stale = true` on the session's analysis. Call it from every mutation of documents, resume entries, courses, job or requirements. `assertFresh(analysis)` throws `errors.analysisStale()`.
- `workspace.ts`: builds `WorkspaceDTO`, `ReadinessDTO`, `ExtractedDTO`.
- `analysis.ts`: AnalysisController. `validateInputs`, `startAnalysis(sessionId)` (returns the running analysis if one exists, so a double click cannot start two), `runAnalysis(analysisId)` (updates `status` step by step; whole run bounded by `config.analysisTimeoutMs`; failures stored as `errorCode` / `errorMessage` / `errorAction`), `getAnalysisDTO(sessionId)` (a run still marked running after the timeout is reported and stored as FAILED with the timeout error).
- `review.ts`: recommendation and project status changes with the FR-32, FR-33, FR-34 rules; `regenerateProjects`.
- `updatedResume.ts`: create or rebuild, get, save edits, render downloads. `outOfSync` compares `sourceSignature` with the current approvals.
- `retention.ts`: `cleanupExpiredSessions(now = new Date())` deletes sessions whose `lastActivityAt` is older than `config.retentionMs`, with their files. Called from `src/instrumentation.ts` on an interval, opportunistically on requests (at most once a minute), and by `scripts/cleanup.ts`.

### API routes

All responses are JSON unless noted. Errors: `{ "error": { "code", "message", "action" } }` with a matching status.

| Method and path | Body | Success |
|---|---|---|
| `POST /api/session` | | `WorkspaceDTO` (creates the session when there is none; sets the cookie) |
| `GET /api/session` | | `WorkspaceDTO` (401 `NO_SESSION` when there is none) |
| `DELETE /api/session` | | `{ deleted: true }`, cookie cleared. Works even with no session. |
| `POST /api/documents/resume` | multipart `file` | `{ document, entries }` |
| `POST /api/documents/transcript` | multipart `file` | `{ document, courses }` |
| `POST /api/documents/job` | multipart `file`, or JSON `{ text }` | `{ document, job }` |
| `GET /api/documents/resume/original` | | the stored resume file, as an attachment |
| `GET /api/extracted` | | `ExtractedDTO` |
| `POST /api/resume-entries` | `{ section, text }` | `{ entry }` (201) |
| `PATCH /api/resume-entries/[id]` | `{ section?, text? }` | `{ entry }` |
| `DELETE /api/resume-entries/[id]` | | `{ deleted: true }` |
| `POST /api/courses` | `{ code, title, units?, term?, grade? }` | `{ course }` (201) |
| `PATCH /api/courses/[id]` | partial | `{ course }` |
| `DELETE /api/courses/[id]` | | `{ deleted: true }` |
| `PATCH /api/job` | `{ title?, company? }` | `{ job }` |
| `POST /api/requirements` | `{ text, priority }` | `{ requirement }` (201) |
| `PATCH /api/requirements/[id]` | `{ text?, priority? }` | `{ requirement }` |
| `DELETE /api/requirements/[id]` | | `{ deleted: true }` |
| `POST /api/analysis` | | `{ analysis: AnalysisDTO }` (202). 409 `ANALYSIS_NOT_READY` when inputs are missing. |
| `GET /api/analysis` | | `{ analysis: AnalysisDTO or null }` |
| `GET /api/analysis/[id]` | | `{ analysis: AnalysisDTO }` |
| `PATCH /api/recommendations/[id]` | `{ status?, affirmed?, wording? }` | `{ recommendation }` |
| `PATCH /api/projects/[id]` | `{ status?, confirmed?, description? }` | `{ project }` |
| `POST /api/projects/regenerate` | | `{ projectIdeas, projectNote }` |
| `POST /api/updated-resume` | | `{ updatedResume }` (201). 409 `RESUME_NOT_AVAILABLE` when nothing is approved. |
| `GET /api/updated-resume` | | `{ updatedResume: UpdatedResumeDTO or null }` |
| `PATCH /api/updated-resume` | `{ content: ResumeDocument }` | `{ updatedResume }` |
| `GET /api/updated-resume/docx` | | file `resume-tuner-updated-resume.docx` |
| `GET /api/updated-resume/pdf` | | file `resume-tuner-updated-resume.pdf` |
| `GET /api/health` | | `{ ok: true, aiProvider }` (exists) |
| `POST /api/test/control` | `{ scenario?, analysisTimeoutMs?, runCleanupAt?, setLastActivityAt? }` | only when `config.testMode`; 404 otherwise |

Behaviour notes:

- Every route except `POST /api/session`, `DELETE /api/session` and `GET /api/health` requires a session and touches `lastActivityAt`.
- A recommendation becomes ACCEPTED only with `affirmed: true` in the same request. Setting it back to PENDING or REJECTED needs nothing. `wording` must be 1 to 300 characters after trimming.
- A project becomes COMPLETED only with `confirmed: true` and a `description` of 1 to 300 characters. PLANNED, REJECTED and PENDING need nothing. Leaving COMPLETED clears the confirmation.
- Review changes, regeneration, creating, editing and downloading the updated resume all require a COMPLETED, non-stale analysis (409 `ANALYSIS_STALE` or `ANALYSIS_RUNNING` otherwise).
- Uploads: reject a `Content-Length` far above the limit before reading the body; otherwise read the body and let `validateUpload` produce the exact error.

## UI

Five pages, matching the nav in `AppShell`:

| Path | Screen |
|---|---|
| `/` | Documents: three upload cards on one page (job posting: upload or paste, with a live character count), extracted resume entries, courses and requirements with add, edit and delete, and Run Analysis with the reason it is unavailable. |
| `/analysis` | Progress rows while running (auto-refreshing); on failure the error with Retry; when complete: the Required/Preferred summary, results filterable by status, missing items, and Not Found gaps. |
| `/recommendations` | The AI notice; ranked recommendations with evidence, editable wording, Accept (needs the checkbox) and Reject; project ideas with Plan, Reject, Complete (needs the checkbox and description) and "New project ideas". |
| `/review` | Counts per status for recommendations and projects, every item with its status still changeable, and Create Updated Resume with the reason when it is unavailable. |
| `/resume` | The AI notice and the layout notice; the preview with added items highlighted and every text editable; the list of changes; Save; Download DOCX and Download PDF. |

UI rules:

- Pages are client components using the hooks in `src/lib/client/hooks.ts` and the `api` client. After any change to source data call `refreshAll()`.
- Prevent invalid actions in the UI: a disabled control always has the reason in visible text next to it (never only in a tooltip). The server enforces the same rules.
- Show errors with `ErrorNotice` (message plus next action). Announce results of async actions in an `aria-live` region.
- Every input has a visible label. Everything works with the keyboard. Status is never shown by colour alone: always a text label.
- Use the exact strings exported from `src/lib/types.ts` (`AI_NOTICE`, `LAYOUT_NOTICE`, `STALE_MESSAGE`, `ACCEPT_AFFIRMATION`, `COMPLETE_AFFIRMATION`, `PROJECT_LABEL`, `NOTHING_MISSING_MESSAGE`, `NO_REQUIREMENTS_MESSAGE`) and the `*_LABELS` maps.
- Stable test hooks: give key elements a `data-testid` (kebab-case) so tests do not depend on layout.

## Tests

- `npm run test:unit`, `npm run test:integration`, `npm run test:component`, `npm run test:e2e`, `npm run typecheck`, `npm run lint`.
- Integration tests import route handlers and call them with `new NextRequest(...)`, carrying the session cookie between calls. They use a real SQLite file (`prisma/test-integration.db`, created by `tests/setup/integration-global.ts`) and `AI_PROVIDER=heuristic` unless a test switches provider.
- Component tests mock `@/lib/client/api` and the hooks.
- Playwright starts its own dev server on port 3100 with a separate database, the heuristic provider and `RT_TEST_MODE=1`.
- Tests must be deterministic: no network, no real AI calls, no dependence on the wall clock (pass `now` in).
