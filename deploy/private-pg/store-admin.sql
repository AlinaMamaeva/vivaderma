-- Apply only during the controlled store-management cutover.
BEGIN;
GRANT SELECT, INSERT, UPDATE(name,updated_at) ON product_categories TO vd_runtime;
GRANT SELECT, INSERT, DELETE, UPDATE(sku,slug,name,brand,category_id,summary,description,
 ingredients,usage,precautions,size,price_cents,comparison_cents,stock,low_stock_threshold,
 featured,status,display_order,stripe_tax_code,stock_version,updated_at) ON products TO vd_runtime;
GRANT SELECT, INSERT, DELETE, UPDATE(image_key,position,updated_at) ON product_images TO vd_runtime;
GRANT SELECT, INSERT ON inventory_movements TO vd_runtime;
GRANT SELECT,INSERT,UPDATE ON shipping_settings TO vd_runtime;
GRANT SELECT(product_id,order_id) ON order_items TO vd_runtime;
GRANT SELECT(product_id,order_id,quantity,released_at,stripe_hold,expires_at) ON inventory_reservations TO vd_runtime;
GRANT SELECT(product_id), DELETE ON cart_items TO vd_runtime;
COMMIT;
