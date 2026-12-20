-- Run as the owner of the freshly migrated vivaderma_release1 database only.
-- Create the limited vivaderma_release1_app LOGIN role separately and use \password
-- to assign a new secret. Never use the existing development credentials.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'vivaderma_release1' THEN
    RAISE EXCEPTION 'Unexpected Release 1 database';
  END IF;
END $$;
GRANT CONNECT ON DATABASE vivaderma_release1 TO vivaderma_release1_app;
GRANT USAGE ON SCHEMA public TO vivaderma_release1_app;
GRANT SELECT ON public._prisma_migrations, public.treatments, public.treatment_categories,
  public.products, public.product_categories, public.product_images TO vivaderma_release1_app;
GRANT SELECT (product_id, released_at, stripe_hold, expires_at, quantity)
  ON public.inventory_reservations TO vivaderma_release1_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rate_limit_buckets TO vivaderma_release1_app;
-- The bearer-protected monitoring query requires only queue/coordination metadata.
GRANT SELECT (request_id, delivery_state, next_attempt_at) ON public.callback_notifications TO vivaderma_release1_app;
GRANT SELECT (id, created_at) ON public.customer_requests TO vivaderma_release1_app;
GRANT SELECT (created_at) ON public.in_app_notification_jobs TO vivaderma_release1_app;
GRANT SELECT (status, due_at, created_at, failure, event, claimed_at) ON public.sms_jobs TO vivaderma_release1_app;
GRANT SELECT (kind, processed_at, attempts, expires_at, due_at, requested_at) ON public.account_email_intake TO vivaderma_release1_app;
GRANT SELECT (status, due_at, action_id) ON public.account_email_jobs TO vivaderma_release1_app;
GRANT SELECT (id, created_at) ON public.account_actions TO vivaderma_release1_app;
GRANT SELECT (id, order_id, state, stripe_tax_sale_id, created_at, needs_review) ON public.shop_payments TO vivaderma_release1_app;
GRANT SELECT (id, payment_id, state, stripe_reversal_id, created_at) ON public.shop_refunds TO vivaderma_release1_app;
GRANT SELECT (payment_id, source_key) ON public.shop_payment_events TO vivaderma_release1_app;
GRANT SELECT (id, status, expires_at) ON public.shop_orders TO vivaderma_release1_app;
COMMIT;
