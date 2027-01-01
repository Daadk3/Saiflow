-- Payment gateway documents (store owner's private page). Adds one enum value
-- and three new, empty tables. No existing table, column or row is changed,
-- and no rows are rewritten.

ALTER TYPE "UploadRoute" ADD VALUE 'PAYMENT_DOCUMENT';

CREATE TYPE "PaymentDocumentsStatus" AS ENUM ('NO_SAUDI_DOCUMENTS', 'SUBMITTED');

CREATE TYPE "PaymentDocumentKind" AS ENUM ('OWNER_NATIONAL_ID', 'BUSINESS_REGISTRATION', 'IBAN_CERTIFICATE', 'VAT_CERTIFICATE', 'ADDRESS_PROOF');

CREATE TABLE "PaymentDocumentApplication" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "hasSaudiDocuments" BOOLEAN NOT NULL,
    "status" "PaymentDocumentsStatus" NOT NULL,
    "websiteOrSocial" TEXT,
    "nationalAddress" TEXT,
    "updatedById" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentDocumentApplication_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PaymentDocumentFile" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "kind" "PaymentDocumentKind" NOT NULL,
    "fileKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentDocumentFile_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PaymentDocumentAccessLog" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "kind" "PaymentDocumentKind" NOT NULL,
    "actorRole" TEXT NOT NULL,
    "actorEmail" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentDocumentAccessLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentDocumentApplication_shopId_key" ON "PaymentDocumentApplication"("shopId");

CREATE INDEX "PaymentDocumentApplication_status_idx" ON "PaymentDocumentApplication"("status");

CREATE UNIQUE INDEX "PaymentDocumentFile_fileKey_key" ON "PaymentDocumentFile"("fileKey");

CREATE INDEX "PaymentDocumentFile_shopId_idx" ON "PaymentDocumentFile"("shopId");

CREATE UNIQUE INDEX "PaymentDocumentFile_applicationId_kind_key" ON "PaymentDocumentFile"("applicationId", "kind");

CREATE INDEX "PaymentDocumentAccessLog_shopId_createdAt_idx" ON "PaymentDocumentAccessLog"("shopId", "createdAt");

ALTER TABLE "PaymentDocumentApplication" ADD CONSTRAINT "PaymentDocumentApplication_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PaymentDocumentFile" ADD CONSTRAINT "PaymentDocumentFile_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "PaymentDocumentApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
