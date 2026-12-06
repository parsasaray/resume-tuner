-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "tokenHash" TEXT NOT NULL,
    "lastActivityAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Document" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "originalName" TEXT,
    "storedName" TEXT,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Document_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ResumeEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'EXTRACTED',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ResumeEntry_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Course" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "units" REAL,
    "term" TEXT,
    "grade" TEXT,
    "status" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'EXTRACTED',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Course_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "JobPosting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "title" TEXT,
    "company" TEXT,
    "rawText" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "JobPosting_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Requirement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "jobPostingId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "priority" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'EXTRACTED',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Requirement_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Requirement_jobPostingId_fkey" FOREIGN KEY ("jobPostingId") REFERENCES "JobPosting" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Analysis" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "stale" BOOLEAN NOT NULL DEFAULT false,
    "staleAt" DATETIME,
    "provider" TEXT NOT NULL,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "errorAction" TEXT,
    "nothingMissing" BOOLEAN NOT NULL DEFAULT false,
    "projectNote" TEXT,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Analysis_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MatchResult" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "analysisId" TEXT NOT NULL,
    "requirementId" TEXT,
    "requirementText" TEXT NOT NULL,
    "priority" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "evidenceType" TEXT,
    "resumeEntryId" TEXT,
    "courseId" TEXT,
    "evidenceText" TEXT,
    "supportingCourseIds" TEXT NOT NULL DEFAULT '[]',
    "position" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MatchResult_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MatchResult_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "Requirement" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "MatchResult_resumeEntryId_fkey" FOREIGN KEY ("resumeEntryId") REFERENCES "ResumeEntry" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "MatchResult_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MissingItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "analysisId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "courseId" TEXT,
    "courseLabel" TEXT NOT NULL,
    "requirementIds" TEXT NOT NULL DEFAULT '[]',
    "requirementTexts" TEXT NOT NULL DEFAULT '[]',
    "coversRequired" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MissingItem_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MissingItem_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Recommendation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "analysisId" TEXT NOT NULL,
    "missingItemId" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "suggestedWording" TEXT NOT NULL,
    "wording" TEXT NOT NULL,
    "evidence" TEXT NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "affirmedAt" DATETIME,
    "coversRequired" BOOLEAN NOT NULL DEFAULT false,
    "coverageCount" INTEGER NOT NULL DEFAULT 0,
    "relevanceScore" INTEGER NOT NULL DEFAULT 0,
    "rank" INTEGER NOT NULL,
    "wordingSource" TEXT NOT NULL DEFAULT 'TEMPLATE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Recommendation_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Recommendation_missingItemId_fkey" FOREIGN KEY ("missingItemId") REFERENCES "MissingItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ProjectIdea" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "analysisId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "courseIds" TEXT NOT NULL DEFAULT '[]',
    "courseLabels" TEXT NOT NULL DEFAULT '[]',
    "requirementIds" TEXT NOT NULL DEFAULT '[]',
    "requirementTexts" TEXT NOT NULL DEFAULT '[]',
    "effort" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "completedDescription" TEXT,
    "confirmedAt" DATETIME,
    "batch" INTEGER NOT NULL DEFAULT 1,
    "position" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ProjectIdea_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "UpdatedResume" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "analysisId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "changes" TEXT NOT NULL DEFAULT '[]',
    "sourceSignature" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "UpdatedResume_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "UpdatedResume_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "Analysis" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_lastActivityAt_idx" ON "Session"("lastActivityAt");

-- CreateIndex
CREATE INDEX "Document_sessionId_idx" ON "Document"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "Document_sessionId_kind_key" ON "Document"("sessionId", "kind");

-- CreateIndex
CREATE INDEX "ResumeEntry_sessionId_section_position_idx" ON "ResumeEntry"("sessionId", "section", "position");

-- CreateIndex
CREATE INDEX "Course_sessionId_position_idx" ON "Course"("sessionId", "position");

-- CreateIndex
CREATE INDEX "Course_sessionId_status_idx" ON "Course"("sessionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "JobPosting_sessionId_key" ON "JobPosting"("sessionId");

-- CreateIndex
CREATE INDEX "Requirement_jobPostingId_position_idx" ON "Requirement"("jobPostingId", "position");

-- CreateIndex
CREATE INDEX "Requirement_sessionId_idx" ON "Requirement"("sessionId");

-- CreateIndex
CREATE INDEX "Analysis_sessionId_createdAt_idx" ON "Analysis"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "Analysis_status_idx" ON "Analysis"("status");

-- CreateIndex
CREATE INDEX "MatchResult_analysisId_status_idx" ON "MatchResult"("analysisId", "status");

-- CreateIndex
CREATE INDEX "MatchResult_analysisId_position_idx" ON "MatchResult"("analysisId", "position");

-- CreateIndex
CREATE INDEX "MissingItem_analysisId_position_idx" ON "MissingItem"("analysisId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "Recommendation_missingItemId_key" ON "Recommendation"("missingItemId");

-- CreateIndex
CREATE INDEX "Recommendation_analysisId_rank_idx" ON "Recommendation"("analysisId", "rank");

-- CreateIndex
CREATE INDEX "Recommendation_analysisId_status_idx" ON "Recommendation"("analysisId", "status");

-- CreateIndex
CREATE INDEX "ProjectIdea_analysisId_status_idx" ON "ProjectIdea"("analysisId", "status");

-- CreateIndex
CREATE INDEX "ProjectIdea_analysisId_position_idx" ON "ProjectIdea"("analysisId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "UpdatedResume_analysisId_key" ON "UpdatedResume"("analysisId");

-- CreateIndex
CREATE INDEX "UpdatedResume_sessionId_idx" ON "UpdatedResume"("sessionId");
