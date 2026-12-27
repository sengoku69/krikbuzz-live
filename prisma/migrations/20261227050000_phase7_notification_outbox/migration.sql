-- Phase 7: durable push-notification outbox + AI innings summary preference.
-- Purely additive: new enum types, new table, new boolean column with default.

-- CreateEnum
CREATE TYPE "NotificationEventType" AS ENUM ('WICKET', 'BOUNDARY', 'OVER_COMPLETED', 'MATCH_COMPLETED', 'PREDICTION_SCORED', 'INNINGS_SUMMARY');

-- CreateEnum
CREATE TYPE "NotificationJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'SKIPPED', 'FAILED');

-- AlterTable
ALTER TABLE "NotificationPreference" ADD COLUMN "summaries" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "NotificationJob" (
    "id" TEXT NOT NULL,
    "eventType" "NotificationEventType" NOT NULL,
    "matchId" TEXT NOT NULL,
    "ballSequence" INTEGER,
    "userId" TEXT,
    "dedupeKey" VARCHAR(160),
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "NotificationJobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "lastErrorCode" VARCHAR(80),
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NotificationJob_dedupeKey_key" ON "NotificationJob"("dedupeKey");

-- CreateIndex
CREATE INDEX "NotificationJob_status_nextAttemptAt_idx" ON "NotificationJob"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "NotificationJob_matchId_createdAt_idx" ON "NotificationJob"("matchId", "createdAt");

-- CreateIndex
CREATE INDEX "NotificationJob_userId_createdAt_idx" ON "NotificationJob"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "NotificationJob" ADD CONSTRAINT "NotificationJob_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationJob" ADD CONSTRAINT "NotificationJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
