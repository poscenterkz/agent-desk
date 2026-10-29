-- AlterTable
ALTER TABLE "agents" ADD COLUMN     "replyFilter" JSONB DEFAULT '{"skipExistingChats": true, "stopList": []}',
ALTER COLUMN "pauseConfig" SET DEFAULT '{"userIntervention": true, "autoResumeHours": 0, "ignoreFirstMessage": false, "exemptionPhrases": []}',
ALTER COLUMN "timezone" SET DEFAULT 'Asia/Almaty';

-- AlterTable
ALTER TABLE "dialogs" ADD COLUMN     "filterOverridden" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "whatsapp_known_chats" (
    "connectionId" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_known_chats_pkey" PRIMARY KEY ("connectionId","phone")
);

-- CreateIndex
CREATE INDEX "messages_externalId_idx" ON "messages"("externalId");

-- AddForeignKey
ALTER TABLE "whatsapp_known_chats" ADD CONSTRAINT "whatsapp_known_chats_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "whatsapp_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
