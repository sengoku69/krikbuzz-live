-- CreateEnum
CREATE TYPE "CommentaryStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "CommentaryProvider" ADD VALUE 'GEMINI';
ALTER TYPE "CommentaryProvider" ADD VALUE 'GROQ';
ALTER TYPE "CommentaryProvider" ADD VALUE 'OPENROUTER';
ALTER TYPE "CommentaryProvider" ADD VALUE 'BEDROCK';
ALTER TYPE "CommentaryProvider" ADD VALUE 'MOCK';

-- DropIndex
DROP INDEX "ChatMessage_matchId_moderationStatus_idx";

-- AlterTable
ALTER TABLE "Commentary" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "generationStatus" "CommentaryStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "lastAttemptAt" TIMESTAMP(3),
ADD COLUMN     "lastErrorCode" VARCHAR(80),
ADD COLUMN     "model" VARCHAR(120),
ADD COLUMN     "nextRetryAt" TIMESTAMP(3),
ADD COLUMN     "processedAt" TIMESTAMP(3),
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "ChatMessage_matchId_moderationStatus_createdAt_idx" ON "ChatMessage"("matchId", "moderationStatus", "createdAt");

-- CreateIndex
CREATE INDEX "Commentary_generationStatus_nextRetryAt_idx" ON "Commentary"("generationStatus", "nextRetryAt");

