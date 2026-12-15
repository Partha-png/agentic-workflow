CREATE TABLE "UsageRecord" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "executionId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "attemptNumber" INTEGER NOT NULL DEFAULT 0,
    "model" VARCHAR(200) NOT NULL,
    "promptVersion" VARCHAR(20) NOT NULL,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "estimatedCost" DECIMAL(12,8),
    "latencyMs" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UsageRecord_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UsageRecord_executionId_nodeId_attemptNumber_key"
ON "UsageRecord"("executionId", "nodeId", "attemptNumber");

CREATE INDEX "UsageRecord_userId_createdAt_idx"
ON "UsageRecord"("userId", "createdAt");

CREATE INDEX "UsageRecord_executionId_nodeId_idx"
ON "UsageRecord"("executionId", "nodeId");

ALTER TABLE "UsageRecord"
ADD CONSTRAINT "UsageRecord_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "UsageRecord"
ADD CONSTRAINT "UsageRecord_executionId_fkey"
FOREIGN KEY ("executionId") REFERENCES "WorkflowExecution"("id") ON DELETE CASCADE ON UPDATE CASCADE;
