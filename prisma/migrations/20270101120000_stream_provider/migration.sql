-- Stream (streampay.sa) as a card payment provider. Additive only: one new
-- enum value. No table or column changes, and no existing row is rewritten.
ALTER TYPE "PaymentProvider" ADD VALUE 'STREAM';
