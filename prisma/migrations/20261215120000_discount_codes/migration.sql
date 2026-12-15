-- Discount codes. Additive only: one new table, and three new nullable
-- columns on each of "Order" and "PaymentSession". No existing row is
-- rewritten and no existing column, index or constraint is changed. Every
-- existing order and attempt keeps NULL in the new columns, which reads as
-- "bought at full price".
--
-- Rollback (nothing else depends on these):
--   ALTER TABLE "Order" DROP COLUMN "discountCodeId", DROP COLUMN "originalAmount", DROP COLUMN "discountAmount";
--   ALTER TABLE "PaymentSession" DROP COLUMN "discountCodeId", DROP COLUMN "originalAmount", DROP COLUMN "discountAmount";
--   DROP TABLE "DiscountCode";

CREATE TABLE "DiscountCode" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "percentOff" INTEGER NOT NULL,
    "productId" TEXT,
    "maxUses" INTEGER,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DiscountCode_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DiscountCode_percentOff_check" CHECK ("percentOff" BETWEEN 1 AND 100),
    CONSTRAINT "DiscountCode_maxUses_check" CHECK ("maxUses" IS NULL OR "maxUses" >= 1),
    CONSTRAINT "DiscountCode_usedCount_check" CHECK ("usedCount" >= 0),
    CONSTRAINT "DiscountCode_code_upper_check" CHECK ("code" = UPPER("code"))
);

CREATE UNIQUE INDEX "DiscountCode_shopId_code_key" ON "DiscountCode"("shopId", "code");
CREATE INDEX "DiscountCode_shopId_idx" ON "DiscountCode"("shopId");
CREATE INDEX "DiscountCode_productId_idx" ON "DiscountCode"("productId");

ALTER TABLE "DiscountCode" ADD CONSTRAINT "DiscountCode_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DiscountCode" ADD CONSTRAINT "DiscountCode_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Order"
    ADD COLUMN "discountCodeId" TEXT,
    ADD COLUMN "originalAmount" DECIMAL(10,2),
    ADD COLUMN "discountAmount" DECIMAL(10,2);
CREATE INDEX "Order_discountCodeId_idx" ON "Order"("discountCodeId");
ALTER TABLE "Order" ADD CONSTRAINT "Order_discountCodeId_fkey" FOREIGN KEY ("discountCodeId") REFERENCES "DiscountCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PaymentSession"
    ADD COLUMN "discountCodeId" TEXT,
    ADD COLUMN "originalAmount" DECIMAL(10,2),
    ADD COLUMN "discountAmount" DECIMAL(10,2);
ALTER TABLE "PaymentSession" ADD CONSTRAINT "PaymentSession_discountCodeId_fkey" FOREIGN KEY ("discountCodeId") REFERENCES "DiscountCode"("id") ON DELETE SET NULL ON UPDATE CASCADE;
