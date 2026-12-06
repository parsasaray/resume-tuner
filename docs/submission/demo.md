# Demo

**Links**

- **Repository:** <{{REPO}}>
- **Screenshots of every screen, in order:** <{{REPO}}/blob/main/docs/walkthrough/Resume-Tuner-walkthrough.pdf>
{{VIDEO}}

**Run the demo on your own computer** (Node.js 20 or newer and Git are the only things needed)

```
git clone {{REPO}}.git
cd resume-tuner
npm install
cp .env.example .env
npm run setup
npm run dev
```

Then open <http://localhost:3000> and follow these steps with the sample files in `tests/fixtures/`:

1. **Documents:** upload `resume_A.pdf` as the resume and `transcript_A.pdf` as the transcript. Paste the contents of `job_A.txt` as the job posting. Select **Run Analysis**.
2. **Analysis:** Python is On Resume. Embedded development, digital logic and data structures are Transcript Only (through CMPE 146, CMPE 140 and CMPE 126). PCB design is Not Found.
3. **Recommendations:** six recommendations, required ones first, each with its evidence. Five project ideas labeled "Suggested - Not Completed".
4. **Review:** accept, edit or reject each item. Accept needs the confirmation checkbox.
5. **Updated resume:** select **Create updated resume**, edit the preview, then download it as DOCX or PDF.
6. Change a document on the Documents screen: the old results are marked Out of Date and become read-only.
7. **Delete my data** in the top bar removes everything.

# Essential requirements not implemented

**None.** All 43 functional requirements (FR-1 to FR-43) are implemented. Each one is covered by automated tests, listed in `docs/TEST-COVERAGE.md` in the repository. The test run for this submission passed 1,881 unit, integration and component tests and 167 browser tests.

The points below are not missing requirements, but limits a grader should know about.

| Item | Status | Why |
|---|---|---|
| AI provider (Claude) | Implemented, but not run with a real key | The team had no API key. Without a key the app uses its built-in offline matcher, which is what the demo and all tests use. Output from either provider goes through the same schema checks and fact guards. |
| Hosting | Not deployed; the app runs on the user's own computer | The package asks for a repository and build instructions. The app uses a local SQLite file and needs no server setup. |
| Accounts and login | Not built, by design | The requirements call for one anonymous browser session. Data is removed after 24 hours without use, or at once with Delete my data. |
| Original transcript file | Not stored, by design | Privacy requirement: only the course rows are kept, and the student ID, birth date and address are removed. |
| Scanned (image-only) PDFs | Not readable | The app has no text recognition. It reports that it could not read text from the file and asks for a different file. |
