# Resume Tuner: product specification

Resume Tuner is a web app for students. A student uploads a resume and an unofficial
transcript, provides a target job posting, and gets evidence-backed suggestions for
courses, skills and projects to add to the resume. Every suggestion must be supported
by the student's own documents. The student approves each one, and the app builds an
updated resume as DOCX and PDF.

Sources, in priority order when they disagree:

1. Section C, the owner's implementation brief (newest).
2. Section A, the Functional Requirements FR-1 to FR-43 (team document, Oct 3 2026).
3. Section B, the acceptance test cases TC-001 to TC-059 (team document, Nov 14 2026).
4. Section D, the design and UI documents.

There are no accounts and no login. One anonymous browser session owns everything.

---

## A. Functional requirements

| FR | Requirement | US |
|---|---|---|
| FR-1 | The student can upload one resume as a PDF or DOCX file, up to 10 MB. | 1 |
| FR-2 | If a file is the wrong type, too large, empty, or unreadable, the system shows an error that says why. Documents the student already uploaded stay as they are. | 1 |
| FR-3 | The system extracts the text of the resume and sorts it into Education, Skills, Projects, Experience, and Other. Each entry (one skill, one project, one job) is stored separately. | 1 |
| FR-4 | The student sees the extracted resume entries and can fix, delete, or add entries before the analysis. This does not change the uploaded file. | 1 |
| FR-5 | The student can upload one unofficial transcript as a PDF, up to 10 MB. Errors work as in FR-2. | 2 |
| FR-6 | For each course, the system extracts the course code, title, units, term, grade, and a status. The status is Not Credited if the grade is F, W, WU, or NC, In Progress if there is no grade yet, and Completed otherwise. | 2 |
| FR-7 | Only Completed and In Progress courses are used in the analysis. Not Credited courses are shown but ignored. | 2 |
| FR-8 | The student sees the extracted course list and can fix, delete, or add courses before the analysis. | 2 |
| FR-9 | The system does not store the student ID, birth date, or home address found on the transcript. | 2 |
| FR-10 | The student can paste a job posting (up to 20,000 characters) or upload it as a PDF, DOCX, or TXT file, up to 10 MB. Errors work as in FR-2. | 3 |
| FR-11 | The system extracts the job title, the company, and a list of requirements (skills, tools, coursework, qualifications, and keywords). Each requirement is marked Required, or Preferred if the posting says preferred, plus, or nice to have. | 3 |
| FR-12 | The student sees the requirements and can edit, delete, add, or switch a requirement between Required and Preferred. | 3 |
| FR-13 | If no requirements are found, the system tells the student. The analysis cannot start until the student adds a requirement or uses a different posting. | 3 |
| FR-14 | The Run Analysis button is available only when a resume, a transcript, and a job posting with at least one requirement are all in place. | 4 |
| FR-15 | For every requirement, the system checks the resume entries and the courses and gives one status: On Resume (a resume entry shows it), Transcript Only (no resume entry, but a course shows it), or Not Found (neither). | 4 |
| FR-16 | Matching is by meaning, not only exact words. For example, a course called Embedded Systems can match a requirement for embedded development. | 4 |
| FR-17 | Each result shows the requirement, its status, the evidence (the resume entry, or the course code and title), and a one-sentence reason. | 4 |
| FR-18 | The system shows a summary with the number of requirements in each status, separately for Required and Preferred. The student can filter the results by status. | 4 |
| FR-19 | The system shows a progress indicator while it runs. If the analysis fails or takes more than 120 seconds, the system shows an error and the student can retry without uploading again. | 4 |
| FR-20 | A course is Missing from the resume if it supports at least one requirement and its code and title do not appear on the resume. A skill is Missing if its requirement has the status Transcript Only. | 5 |
| FR-21 | Each missing item shows its name, its type (Course, Skill, or Lab or Project Course, when the course title has Lab, Project, or Capstone), the course that supports it, and the requirements it supports. | 5 |
| FR-22 | Requirements with the status Not Found are listed separately as gaps. The system makes no recommendations for them. | 5 |
| FR-23 | If nothing is missing, the system tells the student that the resume already covers the relevant transcript content. | 5 |
| FR-24 | The system makes one recommendation for each missing item. Each has a suggested section (Relevant Coursework under Education, Skills, or Projects) and a suggested one-line wording. | 6 |
| FR-25 | The suggested wording uses only facts from the resume or transcript. It never adds numbers, tools, or results that are not in them. If the job posting uses a different word for the same skill, the wording uses the posting's word. | 6 |
| FR-26 | Every recommendation shows its evidence. The system makes no recommendation without evidence. | 6 |
| FR-27 | Recommendations that cover a Required requirement are listed first. Within each group, those that cover more requirements come first. | 6 |
| FR-28 | The system suggests 3 to 5 project ideas. Each is based on at least one course the student has taken and at least one requirement. Each shows a title, a short description, the courses used, the requirements covered, and an effort estimate (under 1 week, 1 to 4 weeks, or over 4 weeks). | 7 |
| FR-29 | The system does not suggest a project that is already on the resume. Every project idea is labeled Suggested - Not Completed. | 7 |
| FR-30 | The student can ask for new project ideas. These replace only the Pending ideas. Rejected ideas are not suggested again. | 7 |
| FR-31 | Each recommendation is Pending (the default), Accepted, or Rejected. Each project idea is Pending (the default), Planned, Rejected, or Completed. The student can change a status at any time. | 8 |
| FR-32 | To accept a recommendation, the student must check the box "This accurately represents my experience". | 8 |
| FR-33 | The student can edit the wording of a recommendation (up to 300 characters). The edited wording is used in the updated resume. | 8 |
| FR-34 | To mark a project idea Completed, the student must check the box "I completed this project" and confirm its description (up to 300 characters). Planned project ideas stay off the resume. | 8 |
| FR-35 | The review screen shows how many recommendations and project ideas are in each status. | 8 |
| FR-36 | The Create Updated Resume button is available only when at least one recommendation is Accepted or one project idea is Completed. | 9 |
| FR-37 | The updated resume has all original entries unchanged, plus every Accepted recommendation and every Completed project. Pending, Rejected, and Planned items are left out. Each added item goes in the section from FR-24 (completed projects go under Projects). The system creates the section if it is missing and does not add an item that is already there. | 9 |
| FR-38 | The system shows a preview with the added items highlighted and a list of the changes. The student can edit any text in the preview before downloading. | 9 |
| FR-39 | The student can download the updated resume as a DOCX file and as a PDF file. Both use one standard single-column layout, so the original layout is not kept, and the system tells the student this. The uploaded original is never changed. | 9 |
| FR-40 | The recommendation screen and the download screen show this notice: "Suggestions are generated by AI. You are responsible for the accuracy of your resume." | 9 |
| FR-41 | If the student replaces a document or edits extracted data after an analysis, the results are marked Out of Date and the analysis must be run again. | All |
| FR-42 | The student can select Delete My Data to remove all uploaded files and results. The system also removes them after 24 hours without activity. | All |
| FR-43 | Every error message says in plain language what happened and what the student can do next. | All |

### Decisions that settle ambiguities in the FRs

- **10 MB means 10 MiB.** A file of exactly 10,485,760 bytes is accepted; 10,485,761 bytes is rejected.
- **20,000 characters** is inclusive: 20,000 pasted characters are accepted, 20,001 are rejected. The paste box shows a live character count so nobody has to count.
- **Course status from grade:** `F`, `W`, `WU`, `NC` (case-insensitive) give Not Credited. No grade (blank, `[no grade]`, `IP`, `In Progress`, `-`, `--`, `N/A`, `TBD`) gives In Progress. Anything else gives Completed.
- **Resume header.** Lines before the first section heading (name, contact line) are stored as section `HEADER`, shown as "Name and contact", and reproduced at the top of the updated resume. They are not one of the five FR-3 sections and are never used as evidence.
- **Missing course rule (FR-20).** A course is missing only when neither its code nor its title appears anywhere on the resume. A course "supports" a requirement whenever it matches it, even if a resume entry also shows that requirement.
- **Recommendation section (FR-24).** Course goes to Relevant Coursework under Education. Skill goes to Skills. Lab or Project Course goes to Projects.
- **Project ideas use only supported pairs.** An idea may list a course for a requirement only when the analysis matched that course to that requirement. If fewer than three grounded ideas are possible, the app shows the ones it has and says so; it never pads with unrelated courses (TC-037).
- **Transcript originals are not kept.** The transcript PDF is parsed in memory and discarded, because it carries the student ID, birth date and home address. Only the filtered course list is stored. Resume and job posting files are kept in private storage until deletion.
- **One analysis per session.** Starting a new run replaces the previous run and everything attached to it.
- **A stale analysis is read-only.** While Out of Date, results can be viewed, but accepting, rejecting, completing, regenerating, creating the updated resume and downloading are refused until the analysis is run again.

---

## B. Acceptance test cases

Fixtures are generated by `npm run fixtures` into `tests/fixtures/`.

### Fixtures (exact content)

`resume_A.pdf` / `resume_A.docx`

```
Alex Chen
Education
B.S. Computer Engineering
Skills
Python
Projects
Weather Dashboard - Built a Python dashboard.
Experience
Test Intern - Automated reports.
Other
IEEE Member
```

`transcript_A.pdf`

```
Alex Chen
Student ID: 123456789
Birth date: 2002-01-02
Home address: 100 Example Street
CMPE 146 | Embedded Systems | 3 units | Fall 2026 | A
CMPE 126 | Data Structures | 3 units | Fall 2026 | [no grade]
CMPE 140 | Digital Logic Lab | 1 unit | Spring 2026 | B
MATH 30 | Calculus | 3 units | Spring 2025 | F
EE 90 | Circuits | 3 units | Spring 2025 | W
EE 91 | Circuits II | 3 units | Spring 2025 | WU
EE 92 | Circuits III | 3 units | Spring 2025 | NC
```

`job_A.txt`

```
Job title: Embedded Software Intern
Company: Acme Devices
Required: Python; embedded development; digital logic.
Preferred: data structures.
Nice to have: PCB design.
```

`job_B.txt`

```
Job title: Python Intern
Company: Acme Devices
Required: Python.
```

`job_empty.txt`

```
Company: Acme Devices. We are hiring.
```

`resume_full.pdf`

```
Alex Chen
Education
B.S. Computer Engineering
Relevant Coursework: CMPE 146 Embedded Systems; CMPE 126 Data Structures; CMPE 140 Digital Logic Lab
Skills
Python; embedded development; digital logic; data structures
Projects
Weather Dashboard - Built a Python dashboard.
```

`invalid.txt` contains `This is not a resume PDF or DOCX.` Also: `empty.pdf` (zero bytes), `corrupt.pdf`
(the bytes `NOT A PDF`), `image.png` (a valid PNG), a `transcript_A.docx`, PDF and DOCX versions of job_A,
and valid PDFs of exactly 10,485,760 and 10,485,761 bytes (generated at test time, not committed).

### Baseline expected results (resume_A + transcript_A + job_A)

| Requirement | Priority | Status | Evidence |
|---|---|---|---|
| Python | Required | On Resume | resume Skills entry "Python" |
| embedded development | Required | Transcript Only | CMPE 146 Embedded Systems |
| digital logic | Required | Transcript Only | CMPE 140 Digital Logic Lab |
| data structures | Preferred | Transcript Only | CMPE 126 Data Structures |
| PCB design | Preferred | Not Found | none |

- Summary: Required: On Resume 1, Transcript Only 2, Not Found 0. Preferred: On Resume 0, Transcript Only 1, Not Found 1.
- Courses: CMPE 146 Completed (A); CMPE 126 In Progress (no grade); CMPE 140 Completed (B); MATH 30, EE 90, EE 91, EE 92 Not Credited (F, W, WU, NC). Not Credited courses are shown but never support a requirement.
- Missing items: courses CMPE 146 (Course), CMPE 126 (Course), CMPE 140 (Lab or Project Course); skills embedded development, digital logic, data structures. Six in total, so exactly six recommendations.
- Gap: PCB design, with no recommendation.
- Recommendations never contain invented numbers, tools or achievements (no "50%", "C++", "AWS", "led a team").
- 3 to 5 project ideas, none of them a Weather Dashboard, each labeled "Suggested - Not Completed".
- The student ID `123456789`, the date `2002-01-02` and the address `100 Example Street` appear nowhere in stored data, API responses or exports.

### Test cases

| TC | FR | Steps | Expected |
|---|---|---|---|
| 001 | 1 | Upload resume_A.pdf; reset; upload resume_A.docx. | Each is accepted as the single resume. |
| 002 | 1, 2 | With resume_A.pdf accepted, upload image.png, empty.pdf, corrupt.pdf, then a valid PDF over 10 MiB. Also a valid resume at exactly 10 MiB. | Each invalid upload is rejected with an explanation; the accepted resume is unchanged. The 10 MiB file is accepted. |
| 003 | 3 | Upload resume_A.pdf and open the extracted entries. | Education, Skills, Projects, Experience and Other appear. Python, Weather Dashboard and Test Intern are separate entries. |
| 004 | 3, 4 | Edit Python to Python 3; delete IEEE Member; add Skills entry C++. | Edits show in the extracted data. The original PDF is unchanged. |
| 005 | 5 | Upload transcript_A.pdf. | Accepted. |
| 006 | 5 | Upload transcript_A.docx, image.png, empty.pdf, corrupt.pdf, an oversized PDF. | Each rejected with a reason; the previous transcript is kept. |
| 007 | 6 | Inspect the courses from transcript_A.pdf. | Code, title, units, term, grade and status per course; statuses as listed above. |
| 008 | 7 | Analyze a job requiring Calculus, Circuits, Circuits II, Circuits III. | Not Credited courses stay visible but support nothing: all four requirements are Not Found. |
| 009 | 8 | Edit CMPE 146 title to Embedded Software; delete EE 90; add CMPE 150, Operating Systems, 3, Fall 2026, B. | The rows show the edit, the deletion and the addition. |
| 010 | 8 | Save a course with a blank code; then fix it to CMPE 150. | The blank code is refused with a message; the corrected course is saved and usable. |
| 011 | 9 | Upload transcript_A.pdf; inspect stored fields, analysis, exports. | The student ID, birth date and address are not stored or shown anywhere. |
| 012 | 10 | Paste job_A text; then upload it as TXT, PDF and DOCX. | All four inputs are accepted. |
| 013 | 10 | Paste 20,000 characters, then 20,001; upload a PNG, an empty TXT, a corrupt PDF, an oversized DOCX. | 20,000 accepted; 20,001 and the bad files show errors; the earlier posting is kept. |
| 014 | 11 | Paste job_A and inspect. | Title Embedded Software Intern; company Acme Devices; Python, embedded development, digital logic Required; data structures, PCB design Preferred. |
| 015 | 11 | Paste: `Job title: QA Intern. Company: Example Co. Required: Python. Plus: SQL. Preferred: Linux. Nice to have: Git.` | Python Required; SQL, Linux, Git Preferred. |
| 016 | 12 | Edit PCB design to PCB layout and make it Required; delete digital logic; add Required C++. | Each change shows in the list. |
| 017 | 12, 13 | Delete every requirement, then look at Run Analysis. | A no-requirements message shows; Run Analysis is unavailable until a requirement is added or the posting replaced. |
| 018 | 13 | Paste job_empty; then add Required Python. | A "no requirements found" warning; Run Analysis unavailable, then available after adding Python (other inputs present). |
| 019 | 14 | Look at Run Analysis with no files, resume only, resume and transcript, then all three. | Unavailable in the first three cases, available in the last. |
| 020 | 15, 16 | Analyze the baseline. | The baseline table above. |
| 021 | 15 | Change a requirement to quantum cryptography and rerun. | Not Found, with no invented evidence. |
| 022 | 16 | Requirement embedded development, course CMPE 146 Embedded Systems. | They match by meaning. |
| 023 | 17 | Open the details for Python, embedded development, PCB design. | Requirement, status, evidence (when found) and a one-sentence reason. Not Found says there is no supporting evidence. |
| 024 | 18 | Run the baseline; use each status filter. | The summary counts above; each filter shows only that status. |
| 025 | 19 | Run the baseline and watch. | A visible progress indicator, then the results. |
| 026 | 19 | Force the AI service to fail, then retry; repeat with a delay beyond the timeout. | A plain-language error; Retry works with the uploads kept. |
| 027 | 20 | Run the baseline and open the missing items. | CMPE 146, CMPE 140, CMPE 126 are missing courses; the transcript-only skills are missing skills. |
| 028 | 20 | Use resume_full.pdf with the baseline transcript and job. | Courses and skills already on the resume are not called missing. |
| 029 | 21 | Inspect missing CMPE 140 and CMPE 146. | CMPE 140 is a Lab or Project Course; CMPE 146 is a Course; each shows its supporting course and linked requirements. |
| 030 | 22 | Inspect PCB design. | Listed under Not Found gaps, with no recommendation. |
| 031 | 23 | Analyze resume_full.pdf, transcript_A.pdf, job_B.txt. | Nothing is missing; the app says the resume already covers the relevant transcript content. |
| 032 | 24 | Inspect the baseline recommendations. | Exactly one per missing item, each with a section and one-line wording. |
| 033 | 25 | Search the recommendation text for 50%, C++, AWS, "led a team". | None appear. Wording may use the posting's term (embedded development). |
| 034 | 26 | Requirement PCB design with no support. | No recommendation without evidence; every recommendation cites its evidence. |
| 035 | 27 | Add Preferred operating systems, supported by an added CMPE 150; inspect the order. | Required-covering recommendations come before Preferred-only ones; within a group, wider coverage first. |
| 036 | 28 | Inspect the baseline project ideas. | 3 to 5 ideas with title, description, courses, requirements and an effort category. |
| 037 | 28 | Posting with only PCB design, transcript with no related course. | No idea claims an unrelated course or the missing requirement; the app says it could not reach three ideas. |
| 038 | 29 | Compare ideas with Weather Dashboard. | No duplicate; every idea labeled Suggested - Not Completed. |
| 039 | 30 | Reject idea 1, leave idea 2 Pending, set idea 3 Planned; ask for new ideas. | Pending ideas are replaced; the rejected idea never comes back; non-Pending statuses are kept. |
| 040 | 31 | Recommendation Pending, Accepted, Rejected; project Pending, Planned, Rejected, Completed. | Every status can be chosen and shows at once. |
| 041 | 32 | Accept without the checkbox; then with it. | Blocked first; succeeds after the affirmation. |
| 042 | 33 | Edit wording to 300 characters; then 301. | 300 saved and used in the updated resume; 301 refused with the limit explained. |
| 043 | 34 | Mark a project Completed without confirming; then check the box, enter "Built a Python sensor logger." and confirm. | Blocked without the checkbox and description; allowed after. Planned ideas never reach the resume. |
| 044 | 34 | Project description of 301 characters, then 300. | 301 refused; 300 accepted with the checkbox. |
| 045 | 35 | Two recommendations Accepted, one Rejected; one project Planned, one Completed. | The review counts match exactly. |
| 046 | 36 | All recommendations Pending and projects Planned; then accept one. | Create Updated Resume unavailable, then available. |
| 047 | 37 | Accept one recommendation, complete one project, reject another; create the resume. | Original entries unchanged; accepted and completed items in the right sections; rejected, pending and planned items absent. |
| 048 | 37 | Accept an item whose wording already exists on the resume; create the resume. | No duplicate entry. A missing target section is created. |
| 049 | 38 | Open the preview; rename the heading Skills to Technical Skills. | Added items highlighted; changes listed; the edit appears in the downloads. |
| 050 | 39 | Download DOCX and PDF; compare. | Both open; same content; single-column layout; original upload unchanged; the layout notice is shown. |
| 051 | 39 | Try to create or download with nothing approved. | Refused. |
| 052 | 40 | Open the recommendation screen and the download screen. | Both show the exact AI notice. |
| 053 | 41 | Run the analysis; change the Python entry to Java. | Results marked Out of Date and not treated as current; a new run uses Java. |
| 054 | 41 | Run the analysis; replace the transcript with another valid PDF. | Results Out of Date; a new run uses only the replacement. |
| 055 | 42 | Run the analysis; Delete My Data; reload. | Uploads, extracted data and results are gone and cannot be retrieved. |
| 056 | 42 | With a controlled clock: 23 h 59 min idle, then 24 h and more. | Kept before the threshold; removed after it. |
| 057 | 43 | Trigger a wrong type, an unreadable file, an empty posting, a timeout. | Each error says what happened and what to do next. |
| 058 | all | Reset; upload the baseline; review; run; accept a recommendation; complete a project; create; preview; download both; delete. | Every stage works in order; exports contain only approved additions; deletion clears everything. |
| 059 | all | Double-click Run Analysis; refresh during processing; upload the same file twice; retry after a network failure. | No duplicate recommendations, no corrupted state, no silent data loss, no unsupported claims; errors are recoverable. |

Instructor feedback on the test cases asked for the UI to prevent invalid actions outright
(a disabled control with the reason next to it) instead of relying on a test to catch them. Build it that way.

---

## C. Owner's implementation brief

### Review screen

Show counts for: Pending, Accepted, Rejected recommendations; Pending, Planned, Rejected, Completed projects.
Allow status changes at any time.

### Updated resume

Enable **Create Updated Resume** only when at least one recommendation is Accepted or at least one project is Completed.

The updated resume must contain all original resume entries unchanged, every Accepted recommendation and every
Completed project, and no Pending recommendations, Rejected recommendations, Planned projects or Rejected projects.
Put each added item in its assigned section. Create a section if it does not exist. Completed projects go under
Projects. Do not add duplicate items. Never modify the original uploaded resume.

### Preview and download

Show a preview before downloading. The preview must highlight added items, show a list of changes, allow the
user to edit any text, and preserve preview edits in downloaded files.

Show this exact warning on the recommendation and download screens:

> Suggestions are generated by AI. You are responsible for the accuracy of your resume.

Use a standard single-column layout. Show this notice:

> The original resume layout is not preserved. The updated resume uses a standard single-column layout.

Allow downloads as DOCX and PDF. Both files must contain the same approved content.

### Stale analysis

If the user replaces or edits the resume, transcript, job posting, resume entries, courses or requirements,
mark the analysis as **Out of Date** and show:

> Your source information changed. Run the analysis again to update these results.

Do not allow stale analysis results to be treated as current.

### Privacy and retention

Provide a **Delete My Data** button. It deletes uploaded files, extracted resume data, extracted transcript data,
job posting data, analysis results, recommendations, project ideas, generated resumes and session data.
Automatically delete data after 24 hours without activity.

Do not store the student ID, birth date, home address, or unnecessary personal information.

Uploaded files must be stored outside the public folder, use randomized filenames, never be publicly
accessible, be validated by type and size, and not be logged with their contents.

### Database

Prisma models: Session, Document, ResumeEntry, Course, JobPosting, Requirement, Analysis, MatchResult,
MissingItem, Recommendation, ProjectIdea, UpdatedResume. Every model has appropriate relationships,
timestamps and indexes.

### API routes

Session creation; resume upload; transcript upload; job posting upload; extracted data retrieval; resume entry
create, edit, delete; course create, edit, delete; requirement create, edit, delete; starting analysis; checking
analysis status; accepting and rejecting recommendations; editing recommendation wording; planning, rejecting and
completing projects; regenerating project ideas; creating and editing the updated resume; DOCX download; PDF
download; Delete My Data.

### AI safety

All AI responses must be structured JSON validated with Zod. The AI prompts must explicitly state:

- Use only the supplied documents.
- Never invent facts.
- Every recommendation needs evidence.
- Not Credited courses are ineligible.
- Not Found requirements cannot receive recommendations.
- Do not claim projects are completed without user confirmation.
- Do not create unsupported resume content.

If AI output is invalid: retry once with a correction prompt; validate again; if still invalid, show a clear
error and allow retry.

### Testing

Type checking, lint, unit tests, integration tests, component tests and Playwright browser tests. Cover:
valid and invalid uploads, file size limits, empty and corrupt files, resume extraction, transcript extraction,
course statuses, privacy filtering, job requirement extraction, Required and Preferred classification, analysis
validation, semantic matching, On Resume results, Transcript Only results, Not Found results, missing item
detection, fact guard rejection, recommendation ranking, project generation, project regeneration, rejected
project exclusion, recommendation confirmation, completed project confirmation, updated resume generation,
duplicate prevention, preview editing, DOCX download, PDF download, stale analysis, Delete My Data, 24-hour
cleanup, and the full end-to-end workflow.

Also review error messages and accessibility.

---

## D. Design

### Classes from Software Design I

| Class | Responsibility | Methods |
|---|---|---|
| AnalysisController | Coordinates the end-to-end analysis workflow | `analyzeDocuments()`, `validateInputs()` |
| DocumentParser | Extracts resume, transcript and job information | `extractResume(file)`, `extractTranscript(file)`, `extractJob(file)` |
| QualificationMatcher | Finds qualification matches and missing qualifications | `compare(studentData, job)`, `identifyGaps()` |
| RecommendationEngine | Generates and ranks supported recommendations | `generateRecommendations()`, `rankRecommendations()` |
| Recommendation | Data | `type`, `title`, `explanation`, `relevanceScore`, `evidence` |
| Analysis Database | Stores analysis results and recommendation history | |

Workflow: upload resume, upload transcript, upload or enter job posting, validate documents (invalid: show the
error and let the student replace the file), extract information, compare qualifications, identify gaps, generate
and rank recommendations, student reviews results.

The Recommendation Engine recommends only courses, skills or projects supported by evidence in the student's
resume or transcript. This prevents the system from inventing qualifications.

### UI design

- All three uploads on one page, no wizard. Each shows what is done and what is missing. The job posting can be uploaded or pasted. The Analyze button stays off until every document is in, and its label says why.
- Errors name the file and the reason ("We couldn't read your transcript. It looks like a scanned image. Upload a text-based PDF instead."), mark the bad file with a red outline, and offer Replace file. Good files stay put.
- While analyzing: a progress bar and one row per stage (Done, In progress, Waiting). A failed stage shows Retry. Results open on their own when ready.
- Recommendations are ranked best first, labeled Course, Skill or Project, with a one-line why and the evidence from the student's documents.
- Principles: evidence first; the student is in control and nothing edits the resume automatically; errors are fixable in place.
- Look: navy app bar, warm off-white page, white cards with thin borders, teal for actions and done states, amber for in progress, red for errors, pill-shaped buttons and badges.
