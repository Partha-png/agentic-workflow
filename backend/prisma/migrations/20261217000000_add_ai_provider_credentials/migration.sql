ALTER TABLE "IntegrationCredential"
ADD COLUMN "provider" VARCHAR(50);

CREATE UNIQUE INDEX "IntegrationCredential_userId_provider_key"
ON "IntegrationCredential"("userId", "provider");
