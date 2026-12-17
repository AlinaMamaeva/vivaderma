-- CreateEnum
CREATE TYPE "StripePaymentState" AS ENUM ('CREATING', 'OPEN', 'PAID', 'EXPIRED', 'REVIEW');

-- CreateEnum
CREATE TYPE "StripeRefundState" AS ENUM ('REQUESTED', 'PENDING', 'SUCCEEDED', 'FAILED', 'CANCELED');

-- AlterEnum
ALTER TYPE "AdminResource" ADD VALUE 'REFUND';

-- AlterTable
ALTER TABLE "inventory_reservations" ADD COLUMN     "stripe_hold" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "shop_payments" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "stripe_session_id" VARCHAR(255),
    "stripe_intent_id" VARCHAR(255),
    "session_url" TEXT,
    "stripe_tax_id" VARCHAR(255) NOT NULL,
    "stripe_tax_sale_id" VARCHAR(255),
    "frontend_origin" TEXT NOT NULL,
    "live" BOOLEAN NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "refunded_cents" INTEGER NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "state" "StripePaymentState" NOT NULL DEFAULT 'CREATING',
    "needs_review" BOOLEAN NOT NULL DEFAULT false,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "paid_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shop_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_payment_events" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "source_key" VARCHAR(255) NOT NULL,
    "type" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shop_payment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shop_refunds" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "request_key" UUID NOT NULL,
    "stripe_refund_id" VARCHAR(255),
    "stripe_reversal_id" VARCHAR(255),
    "amount_cents" INTEGER NOT NULL,
    "reason" VARCHAR(250) NOT NULL,
    "state" "StripeRefundState" NOT NULL DEFAULT 'REQUESTED',
    "admin_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shop_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_stripe_events" (
    "id" VARCHAR(255) NOT NULL,
    "type" VARCHAR(100) NOT NULL,
    "processed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_stripe_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shop_payments_order_id_key" ON "shop_payments"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_payments_stripe_session_id_key" ON "shop_payments"("stripe_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_payments_stripe_intent_id_key" ON "shop_payments"("stripe_intent_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_payments_stripe_tax_sale_id_key" ON "shop_payments"("stripe_tax_sale_id");

-- CreateIndex
CREATE INDEX "shop_payments_state_expires_at_idx" ON "shop_payments"("state", "expires_at");

-- CreateIndex
CREATE INDEX "shop_payment_events_payment_id_created_at_idx" ON "shop_payment_events"("payment_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "shop_payment_events_payment_id_source_key_key" ON "shop_payment_events"("payment_id", "source_key");

-- CreateIndex
CREATE UNIQUE INDEX "shop_refunds_stripe_refund_id_key" ON "shop_refunds"("stripe_refund_id");

-- CreateIndex
CREATE UNIQUE INDEX "shop_refunds_stripe_reversal_id_key" ON "shop_refunds"("stripe_reversal_id");

-- CreateIndex
CREATE INDEX "shop_refunds_state_updated_at_idx" ON "shop_refunds"("state", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "shop_refunds_payment_id_request_key_key" ON "shop_refunds"("payment_id", "request_key");

-- AddForeignKey
ALTER TABLE "shop_payments" ADD CONSTRAINT "shop_payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shop_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_payment_events" ADD CONSTRAINT "shop_payment_events_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "shop_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_refunds" ADD CONSTRAINT "shop_refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "shop_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shop_refunds" ADD CONSTRAINT "shop_refunds_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "shop_payments" ADD CONSTRAINT "shop_payment_amounts" CHECK (
  "amount_cents" > 0 AND "refunded_cents" BETWEEN 0 AND "amount_cents" AND "currency" = 'USD'
);
ALTER TABLE "shop_refunds" ADD CONSTRAINT "shop_refund_amount" CHECK ("amount_cents" > 0);

ALTER TABLE "products" ADD COLUMN "stripe_tax_code" VARCHAR(13);
