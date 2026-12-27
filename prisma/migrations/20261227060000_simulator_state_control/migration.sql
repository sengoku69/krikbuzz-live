-- Cross-process simulator control state (pause flag, manual step requests,
-- worker heartbeat). Additive: new table only; no existing data is touched.
CREATE TABLE "SimulatorState" (
    "id" TEXT NOT NULL,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "stepRequests" INTEGER NOT NULL DEFAULT 0,
    "intervalMs" INTEGER NOT NULL DEFAULT 3000,
    "heartbeatAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SimulatorState_pkey" PRIMARY KEY ("id")
);
