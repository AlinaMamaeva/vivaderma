-- AlterEnum
ALTER TYPE "AdminResource" ADD VALUE 'INVENTORY_MOVEMENT';

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "stock_version" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "carts" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "guest_digest" CHAR(64),
    "expires_at" TIMESTAMPTZ(3),
    "merged_at" TIMESTAMPTZ(3),
    "merge_adjusted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "carts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cart_items" (
    "cart_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "quoted_price_cents" INTEGER NOT NULL,

    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("cart_id","product_id")
);

-- CreateTable
CREATE TABLE "inventory_movements" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "previous_stock" INTEGER NOT NULL,
    "new_stock" INTEGER NOT NULL,
    "quantity_delta" INTEGER NOT NULL,
    "reason" VARCHAR(250) NOT NULL,
    "admin_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_movements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "carts_user_id_key" ON "carts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "carts_guest_digest_key" ON "carts"("guest_digest");

-- CreateIndex
CREATE INDEX "carts_expires_at_idx" ON "carts"("expires_at");

-- CreateIndex
CREATE INDEX "cart_items_product_id_idx" ON "cart_items"("product_id");

-- CreateIndex
CREATE INDEX "inventory_movements_product_id_created_at_idx" ON "inventory_movements"("product_id", "created_at");

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "carts" ADD CONSTRAINT "cart_owner" CHECK (
  ("user_id" IS NOT NULL AND "guest_digest" IS NULL AND "expires_at" IS NULL)
  OR ("user_id" IS NULL AND "guest_digest" IS NOT NULL AND "expires_at" IS NOT NULL)
);
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_item_valid_values" CHECK (
  "quantity" BETWEEN 1 AND 99 AND "quoted_price_cents" >= 0
);
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_delta_valid" CHECK (
  "previous_stock" >= 0 AND "new_stock" >= 0 AND "quantity_delta" = "new_stock" - "previous_stock" AND "quantity_delta" <> 0
);

-- Capture the opening balance of products that predate the movement journal.
INSERT INTO "inventory_movements" ("id", "product_id", "previous_stock", "new_stock", "quantity_delta", "reason")
SELECT gen_random_uuid(), "id", 0, "stock", "stock", 'Opening balance at inventory migration'
FROM "products" WHERE "stock" > 0;
