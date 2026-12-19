CREATE TABLE "rate_limit_buckets" (
    "policy" VARCHAR(40) NOT NULL,
    "slot" INTEGER NOT NULL CHECK ("slot" >= 0 AND "slot" < 65536),
    "next_at" BIGINT NOT NULL,
    CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY ("policy", "slot")
);
CREATE INDEX "rate_limit_buckets_next_at_idx" ON "rate_limit_buckets" ("next_at");
