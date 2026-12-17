ALTER TABLE "cart_items" ADD COLUMN "revision" UUID NOT NULL DEFAULT gen_random_uuid();

-- CreateEnum
CREATE TYPE "DeliveryMethod" AS ENUM ('SHIPPING', 'PICKUP');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'PROCESSING', 'READY_FOR_PICKUP', 'SHIPPED', 'COMPLETED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('UNPAID', 'PAID', 'FAILED', 'REFUNDED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AdminResource" ADD VALUE 'SHOP_ORDER';
ALTER TYPE "AdminResource" ADD VALUE 'SHIPPING_SETTINGS';

-- CreateTable
CREATE TABLE "shop_orders" (
    "id" UUID NOT NULL,
    "number" VARCHAR(24) NOT NULL,
    "user_id" UUID,
    "guest_digest" CHAR(64),
    "checkout_cart_id" UUID NOT NULL,
    "active_cart_id" UUID,
    "idempotency_key" UUID NOT NULL,
    "request_digest" CHAR(64) NOT NULL,
    "full_name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "method" "DeliveryMethod" NOT NULL,
    "instructions" VARCHAR(500) NOT NULL,
    "pickup_instructions" VARCHAR(500) NOT NULL DEFAULT '',
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "subtotal_cents" INTEGER NOT NULL,
    "shipping_cents" INTEGER NOT NULL,
    "tax_cents" INTEGER NOT NULL,
    "total_cents" INTEGER NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "payment_status" "PaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "tracking" VARCHAR(120),
    "carrier" VARCHAR(120),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shop_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "sku" VARCHAR(64) NOT NULL,
    "unit_price_cents" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "line_total_cents" INTEGER NOT NULL,
    "cart_line_version" UUID NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("order_id","product_id")
);

-- CreateTable
CREATE TABLE "order_addresses" (
    "order_id" UUID NOT NULL,
    "street" VARCHAR(120) NOT NULL,
    "apartment" VARCHAR(60) NOT NULL,
    "city" VARCHAR(80) NOT NULL,
    "state" CHAR(2) NOT NULL,
    "zip" VARCHAR(10) NOT NULL,
    "country" CHAR(2) NOT NULL DEFAULT 'US',

    CONSTRAINT "order_addresses_pkey" PRIMARY KEY ("order_id")
);

-- CreateTable
CREATE TABLE "inventory_reservations" (
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "released_at" TIMESTAMPTZ(3),

    CONSTRAINT "inventory_reservations_pkey" PRIMARY KEY ("order_id","product_id")
);

-- CreateTable
CREATE TABLE "order_status_history" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "status" "OrderStatus" NOT NULL,
    "payment" "PaymentStatus" NOT NULL,
    "reason" VARCHAR(250) NOT NULL,
    "admin_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipping_settings" (
    "id" UUID NOT NULL,
    "shipping_enabled" BOOLEAN NOT NULL DEFAULT false,
    "pickup_enabled" BOOLEAN NOT NULL DEFAULT false,
    "flat_rate_cents" INTEGER,
    "free_threshold_cents" INTEGER,
    "regions" TEXT[],
    "pickup_address" JSONB,
    "pickup_instructions" VARCHAR(500) NOT NULL DEFAULT '',

    CONSTRAINT "shipping_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shop_orders_number_key" ON "shop_orders"("number");

-- CreateIndex
CREATE UNIQUE INDEX "shop_orders_active_cart_id_key" ON "shop_orders"("active_cart_id");

-- CreateIndex
CREATE INDEX "shop_orders_user_id_created_at_idx" ON "shop_orders"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "shop_orders_status_expires_at_idx" ON "shop_orders"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "shop_orders_checkout_cart_id_idempotency_key_key" ON "shop_orders"("checkout_cart_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "inventory_reservations_product_id_released_at_expires_at_idx" ON "inventory_reservations"("product_id", "released_at", "expires_at");

-- CreateIndex
CREATE INDEX "order_status_history_order_id_created_at_idx" ON "order_status_history"("order_id", "created_at");

-- AddForeignKey
ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shop_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_addresses" ADD CONSTRAINT "order_addresses_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shop_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shop_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "shop_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "shop_orders" ADD CONSTRAINT "order_totals_valid" CHECK (
  "subtotal_cents" >= 0 AND "shipping_cents" >= 0 AND "tax_cents" >= 0
  AND "total_cents"::bigint = "subtotal_cents"::bigint + "shipping_cents" + "tax_cents"
);
ALTER TABLE "order_items" ADD CONSTRAINT "order_line_valid" CHECK (
  "quantity" BETWEEN 1 AND 99 AND "unit_price_cents" >= 0 AND "line_total_cents"::bigint = "unit_price_cents"::bigint * "quantity"
);
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "order_reservation_quantity_valid" CHECK ("quantity" BETWEEN 1 AND 99);
