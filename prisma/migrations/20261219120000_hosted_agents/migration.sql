-- Hosted مجيب (Customer Service) pass: four new, empty tables and three new
-- enums. Additive only: no existing table, column, index or row is changed,
-- dropped, renamed or rewritten.
--
-- The CHECK constraints cannot be written in schema.prisma. They keep the
-- message quota honest even if application code is wrong:
-- 0 <= messagesUsed <= messagesTotal, and grants and daily counts are never negative.

-- CreateEnum
CREATE TYPE "HostedAgentTone" AS ENUM ('saudi_friendly', 'formal_ar', 'english');

-- CreateEnum
CREATE TYPE "HostedAgentChannel" AS ENUM ('TEST', 'PUBLIC');

-- CreateEnum
CREATE TYPE "HostedAgentMessageRole" AS ENUM ('USER', 'ASSISTANT');

-- CreateTable
CREATE TABLE "HostedAgentInstance" (
    "id" TEXT NOT NULL,
    "ownerEmail" TEXT NOT NULL,
    "agentSlug" TEXT NOT NULL DEFAULT 'customer-service',
    "productId" TEXT NOT NULL,
    "messagesTotal" INTEGER NOT NULL DEFAULT 0,
    "messagesUsed" INTEGER NOT NULL DEFAULT 0,
    "publicSlug" TEXT NOT NULL,
    "publicEnabled" BOOLEAN NOT NULL DEFAULT true,
    "businessName" TEXT NOT NULL DEFAULT '',
    "offer" TEXT NOT NULL DEFAULT '',
    "details" TEXT NOT NULL DEFAULT '',
    "tone" "HostedAgentTone" NOT NULL DEFAULT 'saudi_friendly',
    "handoffContact" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostedAgentInstance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HostedAgentInstance_messagesTotal_check" CHECK ("messagesTotal" >= 0),
    CONSTRAINT "HostedAgentInstance_messagesUsed_check" CHECK ("messagesUsed" >= 0 AND "messagesUsed" <= "messagesTotal")
);

-- CreateTable
CREATE TABLE "HostedAgentGrant" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "messages" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HostedAgentGrant_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "HostedAgentGrant_messages_check" CHECK ("messages" > 0)
);

-- CreateTable
CREATE TABLE "HostedAgentMessage" (
    "id" TEXT NOT NULL,
    "instanceId" TEXT NOT NULL,
    "channel" "HostedAgentChannel" NOT NULL,
    "conversationId" TEXT NOT NULL,
    "role" "HostedAgentMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HostedAgentMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HostedAgentDailyUsage" (
    "instanceId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "HostedAgentDailyUsage_pkey" PRIMARY KEY ("instanceId","day"),
    CONSTRAINT "HostedAgentDailyUsage_count_check" CHECK ("count" >= 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "HostedAgentInstance_publicSlug_key" ON "HostedAgentInstance"("publicSlug");

-- CreateIndex
CREATE UNIQUE INDEX "HostedAgentInstance_ownerEmail_agentSlug_key" ON "HostedAgentInstance"("ownerEmail", "agentSlug");

-- CreateIndex
CREATE UNIQUE INDEX "HostedAgentGrant_orderId_key" ON "HostedAgentGrant"("orderId");

-- CreateIndex
CREATE INDEX "HostedAgentGrant_instanceId_idx" ON "HostedAgentGrant"("instanceId");

-- CreateIndex
CREATE INDEX "HostedAgentMessage_instanceId_createdAt_idx" ON "HostedAgentMessage"("instanceId", "createdAt");

-- AddForeignKey
ALTER TABLE "HostedAgentGrant" ADD CONSTRAINT "HostedAgentGrant_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "HostedAgentInstance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HostedAgentMessage" ADD CONSTRAINT "HostedAgentMessage_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "HostedAgentInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HostedAgentDailyUsage" ADD CONSTRAINT "HostedAgentDailyUsage_instanceId_fkey" FOREIGN KEY ("instanceId") REFERENCES "HostedAgentInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
