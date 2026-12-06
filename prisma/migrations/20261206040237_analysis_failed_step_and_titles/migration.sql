-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Analysis" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "stale" BOOLEAN NOT NULL DEFAULT false,
    "staleAt" DATETIME,
    "provider" TEXT NOT NULL,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "errorAction" TEXT,
    "failedStep" TEXT,
    "suggestedTitles" TEXT NOT NULL DEFAULT '[]',
    "nothingMissing" BOOLEAN NOT NULL DEFAULT false,
    "projectNote" TEXT,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Analysis_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Analysis" ("completedAt", "createdAt", "errorAction", "errorCode", "errorMessage", "id", "nothingMissing", "projectNote", "provider", "sessionId", "stale", "staleAt", "startedAt", "status", "updatedAt") SELECT "completedAt", "createdAt", "errorAction", "errorCode", "errorMessage", "id", "nothingMissing", "projectNote", "provider", "sessionId", "stale", "staleAt", "startedAt", "status", "updatedAt" FROM "Analysis";
DROP TABLE "Analysis";
ALTER TABLE "new_Analysis" RENAME TO "Analysis";
CREATE INDEX "Analysis_sessionId_createdAt_idx" ON "Analysis"("sessionId", "createdAt");
CREATE INDEX "Analysis_status_idx" ON "Analysis"("status");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
