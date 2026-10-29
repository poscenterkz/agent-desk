-- AlterTable
ALTER TABLE "agents" ADD COLUMN     "llmCredentialId" UUID;

-- CreateTable
CREATE TABLE "llm_credentials" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "baseUrl" TEXT,
    "encryptedKey" TEXT NOT NULL,
    "keyLast4" TEXT NOT NULL,
    "extra" JSONB,
    "status" TEXT NOT NULL DEFAULT 'unchecked',
    "lastError" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "llm_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "llm_credentials_organizationId_idx" ON "llm_credentials"("organizationId");

-- AddForeignKey
ALTER TABLE "agents" ADD CONSTRAINT "agents_llmCredentialId_fkey" FOREIGN KEY ("llmCredentialId") REFERENCES "llm_credentials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "llm_credentials" ADD CONSTRAINT "llm_credentials_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
