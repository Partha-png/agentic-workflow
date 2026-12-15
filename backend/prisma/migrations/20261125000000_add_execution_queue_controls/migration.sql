ALTER TYPE "WorkflowExecutionStatus" ADD VALUE 'CANCELLED';

ALTER TABLE "WorkflowExecution"
ADD COLUMN "idempotencyKey" VARCHAR(128),
ADD COLUMN "triggerInput" JSONB,
ADD COLUMN "cancelRequestedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "WorkflowExecution_userId_idempotencyKey_key"
ON "WorkflowExecution"("userId", "idempotencyKey");
