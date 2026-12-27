-- CreateEnum
CREATE TYPE "PredictionStatus" AS ENUM ('PENDING', 'SCORED');

-- DropIndex
DROP INDEX "Prediction_matchId_inningsNumber_overNumber_idx";

-- DropIndex
DROP INDEX "Prediction_matchId_userId_inningsNumber_overNumber_key";

-- DropIndex
DROP INDEX "Prediction_userId_points_idx";

-- AlterTable
ALTER TABLE "Prediction" ADD COLUMN     "actualBucket" "PredictionBucket",
ADD COLUMN     "actualRuns" INTEGER,
ADD COLUMN     "inningsId" TEXT,
ADD COLUMN     "status" "PredictionStatus" NOT NULL DEFAULT 'PENDING';

-- CreateIndex
CREATE INDEX "Prediction_matchId_status_idx" ON "Prediction"("matchId", "status");

-- CreateIndex
CREATE INDEX "Prediction_matchId_inningsId_overNumber_idx" ON "Prediction"("matchId", "inningsId", "overNumber");

-- CreateIndex
CREATE INDEX "Prediction_inningsId_overNumber_status_idx" ON "Prediction"("inningsId", "overNumber", "status");

-- CreateIndex
CREATE INDEX "Prediction_userId_status_idx" ON "Prediction"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Prediction_userId_inningsId_overNumber_key" ON "Prediction"("userId", "inningsId", "overNumber");

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_inningsId_fkey" FOREIGN KEY ("inningsId") REFERENCES "Innings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

