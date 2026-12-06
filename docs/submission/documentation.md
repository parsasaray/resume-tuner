# Abstract

::: chg
Students who apply for internships and entry-level jobs must tailor a resume to each posting. Their transcript often lists courses and skills that the resume leaves out, and many students cannot tell which of them an employer will care about.

Existing help takes a few forms. Keyword-matching resume checkers, such as Jobscan and Resume Worded, compare a resume with a job posting and score how much of the wording overlaps, but they generally do not read a transcript. University career-center resume reviews give personal advice, but appointments are limited and each review covers one resume at one point in time. General-purpose AI chat assistants can rewrite resume text, but they can add claims that the student never made.

Resume Tuner is a web app that reads a resume, an unofficial transcript, and a job posting, and compares each requirement of the posting with the student's own documents. It lists the courses and skills that the transcript supports but the resume lacks, and it proposes one-line wording and project ideas. Each suggestion shows its evidence and is checked against the student's documents before it is shown. The student approves each item, and the app builds an updated resume as DOCX and PDF.
:::

# User Stories

::: chg
| ID | User story |
|---|---|
| US-1 | As a student, I want to upload my resume and see the entries the app extracted, so that I can correct them before the analysis. |
| US-2 | As a student, I want to upload my unofficial transcript and see my courses with their status, so that only credited and in-progress courses are used. |
| US-3 | As a student, I want my student ID, birth date, and home address left out of what the app stores, so that my private data is protected. |
| US-4 | As a student, I want to paste or upload a job posting and edit its requirements, so that the analysis uses the requirements that matter to me. |
| US-5 | As a student, I want to compare my resume and transcript with each requirement, so that I know which requirements are already on my resume. |
| US-6 | As a student, I want to see which courses and skills in my transcript are missing from my resume, so that I know what to add. |
| US-7 | As a student, I want one suggested line for each missing item, with its evidence, so that I can trust that nothing was invented. |
| US-8 | As a student, I want project ideas based on courses I have taken, so that I can close gaps that I cannot fix with wording. |
| US-9 | As a student, I want to accept, reject, or edit each suggestion myself, so that nothing reaches my resume without my approval. |
| US-10 | As a student, I want to preview the updated resume with the added items highlighted and edit it, so that I can check it before I use it. |
| US-11 | As a student, I want to download the updated resume as DOCX and PDF, so that I can apply with it. |
| US-12 | As a student, I want to delete all my data at any time, so that I stay in control of my documents. |
:::

# Functional Requirements

| ID | Requirement |
|---|---|
| FR-1 | [The system shall accept one resume file of type PDF or DOCX up to 10 MB per session and replace the previous resume. `validateUpload`, `POST /api/documents/resume`]{.chg} |
| FR-2 | [The system shall reject a file that has the wrong type, is too large, is empty, or cannot be read, shall return an error that states the reason, and shall leave every document already stored unchanged. `validateUpload`, `handle`]{.chg} |
| FR-3 | [The system shall extract the text of the resume and store each entry (one skill, one project, one job) separately under Education, Skills, Projects, Experience, or Other. `extractText`, `parseResume`]{.chg} |
| FR-4 | [The system shall create, edit, and delete resume entries without changing the uploaded file. `POST /api/resume-entries`, `PATCH /api/resume-entries/[id]`, `DELETE /api/resume-entries/[id]`]{.chg} |
| FR-5 | [The system shall accept one unofficial transcript file of type PDF up to 10 MB per session, validate it as in FR-2, and replace the previous transcript. `validateUpload`, `POST /api/documents/transcript`]{.chg} |
| FR-6 | [The system shall extract for each course the code, title, units, term, grade, and a status. The status shall be Not Credited when the grade is F, W, WU, or NC, In Progress when there is no grade, and Completed otherwise. `parseTranscript`, `gradeToStatus`]{.chg} |
| FR-7 | [The system shall use only Completed and In Progress courses as evidence in the analysis, and shall keep Not Credited courses stored but never use them as evidence. `matchRequirements`]{.chg} |
| FR-8 | [The system shall create, edit, and delete courses. `POST /api/courses`, `PATCH /api/courses/[id]`, `DELETE /api/courses/[id]`]{.chg} |
| FR-9 | [The system shall remove the student ID, birth date, and home address from the transcript text before anything is stored. `redactPersonalInfo`, `containsPersonalInfo`]{.chg} |
| FR-10 | [The system shall accept a job posting as pasted text of up to 20,000 characters or as a PDF, DOCX, or TXT file up to 10 MB, validate it as in FR-2, and replace the previous posting. `validateUpload`, `POST /api/documents/job`]{.chg} |
| FR-11 | [The system shall extract the job title, the company, and a list of requirements (skills, tools, coursework, qualifications, keywords). Each requirement shall be Required, or Preferred when the posting says preferred, plus, or nice to have. `parseJobPosting`]{.chg} |
| FR-12 | [The system shall create, edit, and delete requirements and shall switch a requirement between Required and Preferred. `POST /api/requirements`, `PATCH /api/requirements/[id]`, `DELETE /api/requirements/[id]`]{.chg} |
| FR-13 | [The system shall report when a posting has no requirements and shall refuse to start an analysis until at least one requirement exists. `validateInputs`]{.chg} |
| FR-14 | [The system shall start an analysis only when a resume, a transcript, and a job posting with at least one requirement are all stored, and otherwise shall answer with the error ANALYSIS_NOT_READY. `validateInputs`, `POST /api/analysis`]{.chg} |
| FR-15 | [The system shall assign every requirement exactly one status: On Resume when a resume entry shows it, Transcript Only when no resume entry but a course shows it, Not Found when neither does. `matchRequirements`, `guardMatches`]{.chg} |
| FR-16 | [The system shall match requirements to entries and courses by meaning, not only by identical words. `matchRequirements`]{.chg} |
| FR-17 | [The system shall store for every match result the requirement, the status, the evidence (the resume entry, or the course code and title), and a one-sentence reason. `guardMatches`]{.chg} |
| FR-18 | [The system shall count the requirements in each status, separately for Required and Preferred, and shall support filtering results by status. `getAnalysisDTO`]{.chg} |
| FR-19 | [The system shall report the progress of a running analysis, and shall mark an analysis Failed with an error when it fails or runs longer than 120 seconds, so that it can be started again without a new upload. `runAnalysis`, `getAnalysisDTO`, `GET /api/analysis`]{.chg} |
| FR-20 | [The system shall mark a course as missing when it supports at least one requirement and neither its code nor its title appears on the resume, and shall mark a skill as missing when its requirement has the status Transcript Only. `identifyMissingItems`]{.chg} |
| FR-21 | [The system shall store for each missing item its name, its type (Course, Skill, or Lab or Project Course), the supporting course, and the requirements it supports. A course whose title has Lab, Laboratory, Project, or Capstone is a Lab or Project Course. `identifyMissingItems`, `isLabOrProjectCourse`]{.chg} |
| FR-22 | [The system shall list requirements with the status Not Found separately as gaps and shall create no recommendation for them. `identifyMissingItems`]{.chg} |
| FR-23 | [The system shall report that the resume already covers the relevant transcript content when there is no missing item. `getAnalysisDTO`]{.chg} |
| FR-24 | [The system shall create exactly one recommendation for each missing item, with a section (Relevant Coursework under Education, Skills, or Projects) and a one-line wording. `generateRecommendations`, `sectionFor`]{.chg} |
| FR-25 | [The system shall build the wording only from facts in the resume or the transcript, shall reject wording that adds numbers, tools, or results that are not there, and shall use the posting's word when it names the same skill differently. `guardWording`, `templateWording`]{.chg} |
| FR-26 | [The system shall attach evidence to every recommendation and shall create no recommendation without evidence. `generateRecommendations`]{.chg} |
| FR-27 | [The system shall order recommendations so that those covering a Required requirement come first and, within each group, those covering more requirements come first. `rankRecommendations`]{.chg} |
| FR-28 | [The system shall create 3 to 5 project ideas, each based on at least one course of the student and at least one requirement, with a title, a description, the courses used, the requirements covered, and an effort estimate (under 1 week, 1 to 4 weeks, over 4 weeks). `generateProjectIdeas`, `guardProjectIdeas`]{.chg} |
| FR-29 | [The system shall not create a project idea that is already on the resume and shall label every project idea Suggested - Not Completed. `guardProjectIdeas`, `isSameIdea`]{.chg} |
| FR-30 | [The system shall replace only the Pending project ideas when new ideas are requested and shall never create a Rejected idea again. `regenerateProjects`, `POST /api/projects/regenerate`]{.chg} |
| FR-31 | [The system shall store a status for each recommendation (Pending by default, Accepted, Rejected) and for each project idea (Pending by default, Planned, Rejected, Completed), and shall allow a status change at any time. `PATCH /api/recommendations/[id]`, `PATCH /api/projects/[id]`]{.chg} |
| FR-32 | [The system shall set a recommendation to Accepted only when the request carries the affirmation "This accurately represents my experience". `PATCH /api/recommendations/[id]` with `affirmed`]{.chg} |
| FR-33 | [The system shall store edited recommendation wording of up to 300 characters, refuse longer wording, and use the edited wording in the updated resume. `PATCH /api/recommendations/[id]` with `wording`]{.chg} |
| FR-34 | [The system shall set a project idea to Completed only when the request carries the confirmation "I completed this project" and a description of up to 300 characters, and shall keep Planned project ideas off the resume. `PATCH /api/projects/[id]` with `confirmed`, `description`]{.chg} |
| FR-35 | [The system shall count the recommendations in each status and the project ideas in each status. `GET /api/session` (`WorkspaceDTO`)]{.chg} |
| FR-36 | [The system shall create the updated resume only when at least one recommendation is Accepted or at least one project idea is Completed, and otherwise shall answer with the error RESUME_NOT_AVAILABLE. `POST /api/updated-resume`]{.chg} |
| FR-37 | [The system shall build the updated resume from all original entries unchanged plus every Accepted recommendation and every Completed project, and shall leave out Pending, Rejected, and Planned items. Each item goes into the section from FR-24, completed projects go under Projects, a missing section is created, and an item already present is not added again. `buildUpdatedResume`]{.chg} |
| FR-38 | [The system shall return the updated resume with the added items marked and a list of the changes, and shall store edits to any text of it before download. `GET /api/updated-resume`, `PATCH /api/updated-resume`]{.chg} |
| FR-39 | [The system shall render the updated resume as a DOCX file and as a PDF file with the same content in one standard single-column layout, and shall never change the uploaded original. `renderDocx`, `renderPdf`, `GET /api/updated-resume/docx`, `GET /api/updated-resume/pdf`]{.chg} |
| FR-40 | [The system shall show the notice "Suggestions are generated by AI. You are responsible for the accuracy of your resume." on the recommendation screen and on the download screen.]{.chg} |
| FR-41 | [The system shall mark the analysis Out of Date when a document, a resume entry, a course, the job, or a requirement changes after an analysis, and shall refuse every action on the stale analysis except viewing it. `markStale`, `assertFresh`]{.chg} |
| FR-42 | [The system shall delete all uploaded files, extracted data, and results of a session on request, and automatically after 24 hours without activity. `deleteSessionData`, `DELETE /api/session`, `cleanupExpiredSessions`]{.chg} |
| FR-43 | [The system shall return every error with a code, a plain-language message of what happened, and an action the student can take next. `handle`]{.chg} |

## Decisions

::: chg
- 10 MB means 10 MiB. A file of exactly 10,485,760 bytes is accepted. A file of 10,485,761 bytes is rejected.
- 20,000 characters is inclusive. 20,000 pasted characters are accepted and 20,001 are rejected. The paste box shows a live count, for example "20,000 / 20,000 characters", so nobody has to count.
- Course status from grade: F, W, WU, and NC (any letter case) give Not Credited. No grade (blank, [no grade], IP, In Progress, -, --, N/A, TBD) gives In Progress. Any other grade gives Completed.
- Resume header: lines before the first section heading (name, contact line) are stored as section HEADER, shown as "Name and contact", and placed at the top of the updated resume. They are never used as evidence.
- Missing course rule (FR-20): a course is missing only when neither its code nor its title appears anywhere on the resume. A course supports a requirement whenever it matches it, even if a resume entry also shows that requirement.
- Recommendation section (FR-24): a Course goes to Relevant Coursework under Education, a Skill goes to Skills, a Lab or Project Course goes to Projects.
- Project ideas use only supported pairs: an idea lists a course for a requirement only when the analysis matched that course to that requirement. When fewer than three such ideas exist, the system returns the ones it has and says so. It does not add unrelated courses.
- The transcript file is parsed in memory and discarded. Only the filtered course list is stored. Resume and job posting files are kept in private storage outside the public folder until deletion.
- There is one analysis per session. A new run replaces the previous run and everything attached to it.
- A stale analysis is read-only. Accepting, rejecting, completing, regenerating, creating the updated resume, and downloading are refused until the analysis is run again.
- There are no accounts and no login. One anonymous browser session owns all data.
:::

# Design

## Business activity flow

::: chg
This is the work the student does, in order, regardless of the app.

1. Prepare the documents: find the current resume, the unofficial transcript, and the target job posting.
2. Decision: does the student have a resume, a transcript, and a posting? If not, get the missing document before going on.
3. Choose the job posting to apply to.
4. Compare the resume and the transcript with the requirements of the posting.
5. Decision: is every requirement already on the resume? If yes, go to step 10 with no change to the resume.
6. For each course or skill that the transcript shows and the resume lacks, read the suggested wording and its evidence.
7. Decision, for each suggestion: does it accurately describe my experience? If yes, accept it, with or without edits to the wording. If no, reject it.
8. Decision, for each project idea: will I do it, did I already do it, or not at all? Plan it, mark it completed with a description, or reject it.
9. Decision: is at least one suggestion accepted or one project completed? If not, return to step 6 or stop.
10. Produce the updated resume and read the preview with the added items highlighted.
11. Decision: is the text right? If not, edit the text and read the preview again.
12. Save the resume as a DOCX or PDF file.
13. Apply for the job with the updated resume.
:::

## Data flow

::: chg
| Function | Input data | Output data | Data store |
|---|---|---|---|
| `validateUpload` | file name, file size, file bytes | accepted file kind, or an error with reason | none |
| `extractText` | file buffer, file kind, document kind | plain text | none |
| `redactPersonalInfo` | transcript text | text without student ID, birth date, address | none |
| `parseResume` | resume text | resume entries with section | ResumeEntry |
| `parseTranscript` | redacted transcript text | courses with code, title, units, term, grade | Course |
| `gradeToStatus` | grade | course status (Completed, In Progress, Not Credited) | Course |
| `parseJobPosting` | posting text | job title, company, requirements with priority | JobPosting, Requirement |
| `guardExtractedResume`, `guardExtractedCourses`, `guardExtractedJob` | extracted items, source text | only the items found in the source text | none |
| `validateInputs` | session id | ready, or the error ANALYSIS_NOT_READY | reads Document, Course, Requirement |
| `matchRequirements` | AI provider, requirements, resume entries, eligible courses | guarded match results | MatchResult |
| `guardMatches` | raw matches, context | matches whose evidence exists in the documents | none |
| `identifyMissingItems` | match results, courses, resume entries | missing items, gaps | MissingItem |
| `generateRecommendations` | AI provider, missing items | recommendations with section, wording, evidence | Recommendation |
| `guardWording` | wording, allowed texts | accepted or rejected wording | none |
| `rankRecommendations` | recommendations with coverage | ordered recommendations | Recommendation |
| `generateProjectIdeas` | AI provider, context, count | project ideas | ProjectIdea |
| `guardProjectIdeas` | raw ideas, context | ideas with grounded course and requirement pairs | none |
| `buildUpdatedResume` | resume entries, Accepted recommendations, Completed projects | resume document with changes | UpdatedResume |
| `renderDocx` | resume document | DOCX file | none |
| `renderPdf` | resume document | PDF file | none |
| `markStale` | session id | analysis marked Out of Date | Analysis |
| `deleteSessionData` | session id | all rows and files of the session removed | all stores |
:::

## State transitions

::: chg
Analysis (values of the analysis status, plus the Out of Date flag):

| State | Event | Next state |
|---|---|---|
| (none) | `POST /api/analysis` with all inputs present | QUEUED |
| QUEUED | `runAnalysis` begins | COMPARING |
| COMPARING | requirements matched | IDENTIFYING_GAPS |
| IDENTIFYING_GAPS | missing items found | GENERATING_RECOMMENDATIONS |
| GENERATING_RECOMMENDATIONS | recommendations ranked | GENERATING_PROJECTS |
| GENERATING_PROJECTS | project ideas stored | COMPLETED |
| QUEUED, COMPARING, IDENTIFYING_GAPS, GENERATING_RECOMMENDATIONS, GENERATING_PROJECTS | error, invalid AI output after one retry, or more than 120 seconds | FAILED |
| FAILED | `POST /api/analysis` again | QUEUED (a new run replaces the failed one) |
| COMPLETED | `POST /api/analysis` again | QUEUED (a new run replaces the old one) |
| COMPLETED | `markStale` after a source change | COMPLETED with the Out of Date flag set |
| COMPLETED with Out of Date | `POST /api/analysis` again | QUEUED |

Recommendation:

| State | Event | Next state |
|---|---|---|
| PENDING | accepted with the affirmation | ACCEPTED |
| PENDING | rejected | REJECTED |
| ACCEPTED | rejected | REJECTED |
| ACCEPTED | set back to pending | PENDING |
| REJECTED | accepted with the affirmation | ACCEPTED |
| REJECTED | set back to pending | PENDING |

Project idea:

| State | Event | Next state |
|---|---|---|
| PENDING | planned | PLANNED |
| PENDING | rejected | REJECTED |
| PENDING | completed with confirmation and description | COMPLETED |
| PLANNED | rejected | REJECTED |
| PLANNED | completed with confirmation and description | COMPLETED |
| REJECTED | set back to pending | PENDING |
| COMPLETED | set back to pending or planned | PENDING or PLANNED |
:::

## Sequence: run an analysis

::: chg
| # | From | To | Method(parameters) | Returns |
|---|---|---|---|---|
| 1 | Browser | API route | `POST /api/analysis` (cookie `rt_session`) | `{ analysis: AnalysisDTO }` with status 202 |
| 2 | API route | Session service | `requireSession(request)` | session |
| 3 | API route | Analysis service | `startAnalysis(sessionId)` | running AnalysisDTO (the existing one if a run is active) |
| 4 | Analysis service | Analysis service | `validateInputs(sessionId)` | ready, or error ANALYSIS_NOT_READY (409) |
| 5 | Analysis service | Analysis service | `runAnalysis(analysisId)` (started without waiting) | nothing |
| 6 | Analysis service | Matcher | `matchRequirements(provider, ctx)` | `GuardedMatch[]` |
| 7 | Matcher | AI layer | `generateStructured({ provider, schema, prompt })` | validated JSON, one retry if invalid |
| 8 | Matcher | Fact guard | `guardMatches(raw, ctx)` | `GuardedMatch[]` |
| 9 | Analysis service | Missing items | `identifyMissingItems(input)` | missing items and gaps |
| 10 | Analysis service | Recommendations | `generateRecommendations(provider, input)` | recommendations with wording and evidence |
| 11 | Analysis service | Recommendations | `rankRecommendations(items)` | ordered recommendations |
| 12 | Analysis service | Projects | `generateProjectIdeas(provider, ctx, count)` | project ideas |
| 13 | Analysis service | Database | update status to COMPLETED, or FAILED with `errorCode`, `errorMessage`, `errorAction` | stored |
| 14 | Browser | API route | `GET /api/analysis` (repeated while the status is running) | `{ analysis: AnalysisDTO or null }` |
:::

## Classes

::: chg
| Class | Main fields | Relations |
|---|---|---|
| Session | id, tokenHash, lastActivityAt, createdAt | has many Document, Course, ResumeEntry; has one JobPosting, Analysis, UpdatedResume |
| Document | id, kind (resume, transcript, job), fileKind, storedName, size, createdAt | belongs to Session |
| ResumeEntry | id, section, text, createdAt | belongs to Session |
| Course | id, code, title, units, term, grade, status | belongs to Session |
| JobPosting | id, title, company, text | belongs to Session; has many Requirement |
| Requirement | id, text, priority (Required, Preferred) | belongs to JobPosting; has many MatchResult |
| Analysis | id, status, stale, errorCode, errorMessage, errorAction, createdAt | belongs to Session; has many MatchResult, MissingItem, Recommendation, ProjectIdea |
| MatchResult | id, status (On Resume, Transcript Only, Not Found), evidence, reason | belongs to Analysis and Requirement |
| MissingItem | id, name, type (Course, Skill, Lab or Project Course), supporting course | belongs to Analysis; has one Recommendation |
| Recommendation | id, section, wording, evidence, status, coversRequired, coverageCount | belongs to Analysis and MissingItem |
| ProjectIdea | id, title, description, courses, requirements, effort, status | belongs to Analysis |
| UpdatedResume | id, content, sourceSignature, createdAt | belongs to Session |
:::

## User interface

::: chg
- Documents screen: three upload areas on one page (resume, transcript, job posting that can be pasted or uploaded), each showing what is done and what is missing, with the extracted entries, courses, and requirements editable below. The Run Analysis button is disabled until every document is in, and the reason is written next to it. An upload error names the file and the reason, outlines the file in red, and offers Replace file. Accepted files stay.
- Analysis screen: a progress bar and one row per stage (Comparing qualifications, Identifying gaps, Generating recommendations, Suggesting project ideas) marked Done, In progress, or Waiting. A failed stage shows Retry. When the run finishes, the results show the summary counts, the status filter, and the evidence and reason of each requirement, with gaps listed separately.
- Recommendations screen: recommendations ranked best first, each labeled Course, Skill, or Project, with the one-line wording, its evidence, the AI notice, and the project ideas labeled Suggested - Not Completed.
- Review screen: the counts of recommendations and project ideas in each status, the controls to accept, reject, plan, or complete each item with the required checkbox, and the Create Updated Resume button, which is disabled until one item is Accepted or Completed.
- Updated resume screen: the preview with the added items highlighted, the list of changes, editable text, the layout notice, the AI notice, and the DOCX and PDF download buttons. A Delete My Data button is available on every screen.
:::

# Test Cases

Fixtures are generated by `npm run fixtures` into `tests/fixtures/`. The baseline is resume_A.pdf, transcript_A.pdf, and job_A.txt.

| ID | Requirement | Steps | Expected result |
|---|---|---|---|
| TC-001 | FR-1 | Upload resume_A.pdf on the Documents screen; click Delete My Data; upload resume_A.docx. | [Each time the Resume card on the Documents screen shows the file name as the single uploaded resume and no error.]{.chg} |
| TC-002 | FR-1, FR-2 | With resume_A.pdf accepted, try image.png, empty.pdf, corrupt.pdf, then a valid PDF over 10 MiB; then upload a valid resume of exactly 10 MiB. | [The file picker of the Resume card lists only PDF and DOCX files, so image.png cannot be picked. For empty.pdf, corrupt.pdf, and the oversized PDF, the Resume card shows a red outline and an error naming the file and the reason; the previous resume stays. The 10 MiB file is accepted and its name shows in the Resume card.]{.chg} |
| TC-003 | FR-3 | Upload resume_A.pdf and open the extracted entries list on the Documents screen. | [The list shows the groups Education, Skills, Projects, Experience, and Other. Python, Weather Dashboard, and Test Intern each appear as a separate row.]{.chg} |
| TC-004 | FR-3, FR-4 | In the entries list, edit Python to Python 3, delete IEEE Member, add a Skills entry C++. | [The list shows Python 3 and C++ under Skills and no IEEE Member row. The original file, downloaded from the Resume card, is identical to resume_A.pdf.]{.chg} |
| TC-005 | FR-5 | Upload transcript_A.pdf in the Transcript card. | [The Transcript card shows the file name and no error, and the course list shows 7 rows.]{.chg} |
| TC-006 | FR-5 | Try transcript_A.docx and image.png in the Transcript card; then upload empty.pdf, corrupt.pdf, and an oversized PDF. | [The file picker of the Transcript card lists only PDF files, so the DOCX and PNG cannot be picked. For the other three, the Transcript card shows a red outline and an error with the reason, and the earlier transcript and its course list stay.]{.chg} |
| TC-007 | FR-6 | Upload transcript_A.pdf and read the course list. | [Each row shows code, title, units, term, grade, and status: CMPE 146 Completed (A), CMPE 126 In Progress (no grade), CMPE 140 Completed (B), MATH 30 Not Credited (F), EE 90 Not Credited (W), EE 91 Not Credited (WU), EE 92 Not Credited (NC).]{.chg} |
| TC-008 | FR-7 | Use a posting that requires Calculus, Circuits, Circuits II, Circuits III; run the analysis. | [The four Not Credited courses are still listed in the course list. On the Analysis screen all four requirements show the status Not Found with no evidence.]{.chg} |
| TC-009 | FR-8 | In the course list, change the title of CMPE 146 to Embedded Software, delete EE 90, add CMPE 150, Operating Systems, 3, Fall 2026, B. | [The CMPE 146 row shows Embedded Software, the EE 90 row is gone, and a CMPE 150 row shows Operating Systems, 3, Fall 2026, B.]{.chg} |
| TC-010 | FR-8 | In the add-course form, leave the code blank and try to save; then enter CMPE 150 and save. | [With a blank code the Save button is disabled and a message next to the code field says the code is required. After CMPE 150 is entered, Save is enabled and the course appears in the list.]{.chg} |
| TC-011 | FR-9 | Upload transcript_A.pdf; read the course list, the analysis results, and the updated resume. | [The text 123456789, 2002-01-02, and 100 Example Street appears on no screen, in no API response, and in neither downloaded file.]{.chg} |
| TC-012 | FR-10 | Paste the job_A text in the posting box; then upload job_A as TXT, PDF, and DOCX. | [Each of the four inputs is accepted: the Job posting card shows the title Embedded Software Intern and no error.]{.chg} |
| TC-013 | FR-10 | Paste 20,000 characters and read the counter; paste 20,001 characters; then try image.png, an empty TXT, a corrupt PDF, and an oversized DOCX. | [With 20,000 characters the counter under the box reads "20,000 / 20,000 characters" and the posting is accepted. With 20,001 the counter reads "20,001 / 20,000 characters", the submit button is disabled, and a message next to the box names the limit. The file picker of the Job posting card lists only PDF, DOCX, and TXT, so image.png cannot be picked. For the other three files the card shows a red outline and an error with the reason. The earlier posting stays.]{.chg} |
| TC-014 | FR-11 | Paste job_A and read the posting card. | [The card shows Title Embedded Software Intern and Company Acme Devices. The requirements list shows Python, embedded development, and digital logic with the badge Required, and data structures and PCB design with the badge Preferred.]{.chg} |
| TC-015 | FR-11 | Paste: Job title: QA Intern. Company: Example Co. Required: Python. Plus: SQL. Preferred: Linux. Nice to have: Git. | [The requirements list shows Python with the badge Required, and SQL, Linux, and Git with the badge Preferred.]{.chg} |
| TC-016 | FR-12 | In the requirements list, edit PCB design to PCB layout and switch it to Required; delete digital logic; add Required C++. | [The list shows PCB layout with the badge Required, no digital logic row, and a C++ row with the badge Required.]{.chg} |
| TC-017 | FR-12, FR-13 | Delete every requirement; look at the Run Analysis button. | [The requirements list shows a message that no requirements were found. The Run Analysis button is disabled and the text next to it says a requirement is needed. It becomes enabled after a requirement is added.]{.chg} |
| TC-018 | FR-13 | Paste job_empty; then add the Required requirement Python. | [After the paste, the Job posting card shows a warning that no requirements were found and the Run Analysis button is disabled. After Python is added, with the resume and transcript present, the button is enabled.]{.chg} |
| TC-019 | FR-14 | Look at the Run Analysis button with no files, with the resume only, with the resume and transcript, and with all three. | [The button is disabled with a reason next to it in the first three cases, and enabled in the fourth.]{.chg} |
| TC-020 | FR-15, FR-16 | Run the baseline analysis. | [The Analysis screen shows: Python Required, On Resume, evidence the Skills entry Python; embedded development Required, Transcript Only, evidence CMPE 146 Embedded Systems; digital logic Required, Transcript Only, evidence CMPE 140 Digital Logic Lab; data structures Preferred, Transcript Only, evidence CMPE 126 Data Structures; PCB design Preferred, Not Found, no evidence.]{.chg} |
| TC-021 | FR-15 | Change a requirement to quantum cryptography and run the analysis again. | [The Analysis screen shows quantum cryptography with the status Not Found and the evidence area empty.]{.chg} |
| TC-022 | FR-16 | Use the requirement embedded development and the course CMPE 146 Embedded Systems; run the analysis. | [The result row for embedded development shows the status Transcript Only and the evidence CMPE 146 Embedded Systems.]{.chg} |
| TC-023 | FR-17 | Open the details of Python, embedded development, and PCB design on the Analysis screen. | [Each detail view shows the requirement, the status, and a one-sentence reason. Python and embedded development also show their evidence. PCB design shows the text that there is no supporting evidence.]{.chg} |
| TC-024 | FR-18 | Run the baseline; click each status filter. | [The summary shows Required: On Resume 1, Transcript Only 2, Not Found 0 and Preferred: On Resume 0, Transcript Only 1, Not Found 1. Each filter shows only the rows with that status.]{.chg} |
| TC-025 | FR-19 | Run the baseline and watch the Analysis screen. | [A progress bar and the four stage rows appear, each marked Done, In progress, or Waiting. When all are Done, the results open on the same screen.]{.chg} |
| TC-026 | FR-19 | Force the AI service to fail and run the analysis; click Retry; repeat with a delay longer than the timeout. | [The failed stage shows a plain-language error with a Retry button. After Retry succeeds the results appear. The uploaded documents stay in place throughout.]{.chg} |
| TC-027 | FR-20 | Run the baseline and open the missing items list. | [The list shows the courses CMPE 146, CMPE 140, and CMPE 126 and the skills embedded development, digital logic, and data structures.]{.chg} |
| TC-028 | FR-20 | Run the analysis with resume_full.pdf, transcript_A.pdf, and job_A.txt. | [None of the courses and skills that are already on the resume appear in the missing items list.]{.chg} |
| TC-029 | FR-21 | Open the missing items CMPE 140 and CMPE 146. | [CMPE 140 shows the type Lab or Project Course and CMPE 146 shows the type Course. Each shows its supporting course and its linked requirements.]{.chg} |
| TC-030 | FR-22 | Look at the gaps list on the Analysis screen. | [PCB design appears under Not Found gaps and no recommendation exists for it on the Recommendations screen.]{.chg} |
| TC-031 | FR-23 | Run the analysis with resume_full.pdf, transcript_A.pdf, and job_B.txt. | [The missing items area shows the text that the resume already covers the relevant transcript content, and the Recommendations screen lists no recommendation.]{.chg} |
| TC-032 | FR-24 | Open the Recommendations screen after the baseline. | [Exactly six recommendations appear, one for each missing item, each with a section label and a one-line wording.]{.chg} |
| TC-033 | FR-25 | Search the text of the Recommendations screen for 50%, C++, AWS, and "led a team". | [None of the four strings is found. The wording may contain the posting's term embedded development.]{.chg} |
| TC-034 | FR-26 | Use the requirement PCB design with no supporting course. | [No recommendation for PCB design appears. Every recommendation shows an evidence line with the resume entry or the course.]{.chg} |
| TC-035 | FR-27 | Add the Preferred requirement operating systems with the added course CMPE 150; run the analysis; read the order of recommendations. | [Recommendations that cover a Required requirement are listed above those that cover only Preferred requirements. Within each group, a recommendation that covers more requirements is listed first.]{.chg} |
| TC-036 | FR-28 | Read the project ideas after the baseline. | [3 to 5 ideas appear. Each shows a title, a description, the courses, the requirements, and one of the efforts Under 1 week, 1 to 4 weeks, Over 4 weeks.]{.chg} |
| TC-037 | FR-28 | Use a posting with only PCB design and a transcript with no related course. | [No idea lists an unrelated course or the requirement PCB design, and the project section shows a message that fewer than three ideas could be made.]{.chg} |
| TC-038 | FR-29 | Compare the project ideas with the Weather Dashboard project on the resume. | [No idea repeats Weather Dashboard. Every idea shows the label Suggested - Not Completed.]{.chg} |
| TC-039 | FR-30 | Reject idea 1, leave idea 2 Pending, set idea 3 Planned; click the button to ask for new ideas. | [Idea 2 is replaced by a new idea. Idea 1 does not return and still shows Rejected. Idea 3 stays and still shows Planned.]{.chg} |
| TC-040 | FR-31 | Set a recommendation to Pending, Accepted, and Rejected; set a project idea to Pending, Planned, Rejected, and Completed. | [After each change the status badge of the item shows the new status at once.]{.chg} |
| TC-041 | FR-32 | Try to accept a recommendation; then check "This accurately represents my experience" and accept. | [While the box is unchecked the Accept button is disabled. After the box is checked the button is enabled and the badge changes to Accepted.]{.chg} |
| TC-042 | FR-33 | Edit the wording to 300 characters and save; then edit it to 301 characters. | [With 300 characters the counter reads "300 / 300" and the wording is saved and appears in the updated resume. With 301 the counter reads "301 / 300", the Save button is disabled, and a message next to the field names the 300-character limit.]{.chg} |
| TC-043 | FR-34 | Try to mark a project Completed; then check "I completed this project", enter "Built a Python sensor logger.", and confirm. | [Until both the box is checked and a description is entered, the Completed button is disabled. After both, it is enabled and the badge changes to Completed. A Planned project does not appear in the updated resume.]{.chg} |
| TC-044 | FR-34 | Enter a project description of 301 characters, then of 300 characters, with the box checked. | [With 301 the counter reads "301 / 300" and the Completed button is disabled. With 300 the counter reads "300 / 300" and the button is enabled.]{.chg} |
| TC-045 | FR-35 | Set two recommendations to Accepted and one to Rejected; set one project Planned and one Completed. | [The Review screen counts show Accepted 2, Rejected 1, and the remaining recommendations as Pending, and Planned 1, Completed 1, and the remaining ideas as Pending.]{.chg} |
| TC-046 | FR-36 | Leave all recommendations Pending and projects Planned; then accept one recommendation. | [The Create Updated Resume button is disabled with a reason next to it, and becomes enabled after the acceptance.]{.chg} |
| TC-047 | FR-37 | Accept one recommendation, complete one project, reject another; create the updated resume. | [The preview shows every original entry unchanged, the accepted item in its section, and the completed project under Projects. The rejected, pending, and planned items are absent.]{.chg} |
| TC-048 | FR-37 | Accept an item whose wording already exists on the resume; create the updated resume. | [The preview shows the entry once, not twice. If the target section did not exist, the preview shows it as a new section.]{.chg} |
| TC-049 | FR-38 | Open the preview; rename the heading Skills to Technical Skills; download both files. | [Added items are highlighted and the list of changes is shown beside the preview. The heading Technical Skills appears in the DOCX and in the PDF.]{.chg} |
| TC-050 | FR-39 | Download the DOCX and the PDF; open both; compare them. | [Both files open and have the same content in one column. The Updated resume screen shows "The original resume layout is not preserved. The updated resume uses a standard single-column layout." The original upload is identical to the file the student uploaded.]{.chg} |
| TC-051 | FR-39 | With nothing approved, look at the Create Updated Resume and download buttons. | [Create Updated Resume and both download buttons are disabled with a reason next to them. A direct request to the API returns the error RESUME_NOT_AVAILABLE.]{.chg} |
| TC-052 | FR-40 | Open the Recommendations screen and the Updated resume screen. | [Both screens show the text "Suggestions are generated by AI. You are responsible for the accuracy of your resume." above the content.]{.chg} |
| TC-053 | FR-41 | Run the analysis; change the Python entry to Java; open the Analysis screen. | [The results are marked Out of Date and the text "Your source information changed. Run the analysis again to update these results." is shown. The accept, reject, complete, regenerate, create, and download buttons are disabled. After a new run, the results use Java.]{.chg} |
| TC-054 | FR-41 | Run the analysis; replace the transcript with another valid PDF. | [The results are marked Out of Date with the same text. After a new run, the results use only the courses of the replacement.]{.chg} |
| TC-055 | FR-42 | Run the analysis; click Delete My Data; reload the page. | [After the reload, the Documents screen shows empty upload areas with no files, entries, courses, results, or resume. The old data cannot be opened again.]{.chg} |
| TC-056 | FR-42 | With a controlled clock, leave the session idle for 23 h 59 min, run the cleanup, then idle for 24 h and run it again. | [After 23 h 59 min the data is still there. After 24 h the cleanup removes the session, its rows, and its files.]{.chg} |
| TC-057 | FR-43 | Trigger a wrong file type, an unreadable file, an empty posting, and a timeout. | [Each error text, shown next to the card or stage that failed, says what happened and what the student can do next.]{.chg} |
| TC-058 | all | Delete all data; upload the baseline; review the extracted data; run the analysis; accept a recommendation; complete a project; create the updated resume; open the preview; download both files; click Delete My Data. | [Each stage completes in this order. The downloaded files contain only the approved additions. After deletion, the Documents screen is empty.]{.chg} |
| TC-059 | all | Double-click Run Analysis; reload during processing; upload the same file twice; retry after a network failure. | [Only one analysis runs, no recommendation appears twice, and no stored data is lost or corrupted. No recommendation without evidence appears. Each error offers a retry that works.]{.chg} |
