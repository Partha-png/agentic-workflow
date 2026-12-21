CREATE TABLE "IntegrationCredential" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "encryptedHeaders" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "IntegrationCredential_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "IntegrationCredential_userId_name_key"
ON "IntegrationCredential"("userId", "name");

CREATE INDEX "IntegrationCredential_userId_createdAt_idx"
ON "IntegrationCredential"("userId", "createdAt");

ALTER TABLE "IntegrationCredential"
ADD CONSTRAINT "IntegrationCredential_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
