-- Return to the prior booking or client portal grants. No data changes.
BEGIN;
REVOKE ALL ON product_categories,products,product_images,inventory_movements,
 shipping_settings,order_items,inventory_reservations,cart_items FROM vd_runtime;
COMMIT;
