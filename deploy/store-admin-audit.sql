-- Fail closed on missing management permissions or customer/financial access.
SELECT current_user='vd_runtime'
 AND NOT EXISTS (
   SELECT FROM unnest(ARRAY['products','product_categories','product_images','inventory_movements','shipping_settings']) t
   WHERE NOT has_table_privilege(t,'SELECT') OR NOT has_table_privilege(t,'INSERT')
    OR has_table_privilege(t,'TRUNCATE,TRIGGER,REFERENCES')
    OR (t <> 'inventory_movements' AND NOT has_any_column_privilege(t,'UPDATE'))
    OR (t IN ('products','product_images') AND NOT has_table_privilege(t,'DELETE'))
    OR (t NOT IN ('products','product_images') AND has_table_privilege(t,'DELETE')))
 AND NOT has_any_column_privilege('inventory_movements','UPDATE')
 AND has_table_privilege('cart_items','DELETE')
 AND NOT EXISTS (
   SELECT FROM information_schema.columns c
   WHERE c.table_schema='public' AND c.table_name IN ('cart_items','order_items','inventory_reservations')
    AND (has_column_privilege(c.table_name::text,c.column_name::text,'INSERT,UPDATE,REFERENCES')
      OR has_column_privilege(c.table_name::text,c.column_name::text,'SELECT') <>
        (c.column_name='product_id' OR (c.table_name <> 'cart_items' AND c.column_name='order_id')
        OR (c.table_name='inventory_reservations' AND c.column_name IN ('quantity','expires_at','stripe_hold','released_at')))))
 AND has_column_privilege('cart_items','product_id','SELECT')
 AND has_column_privilege('order_items','order_id','SELECT')
 AND has_column_privilege('inventory_reservations','quantity','SELECT')
 AND NOT has_table_privilege('cart_items','TRUNCATE,TRIGGER')
 AND NOT has_table_privilege('order_items','DELETE,TRUNCATE,TRIGGER')
 AND NOT has_table_privilege('inventory_reservations','DELETE,TRUNCATE,TRIGGER') AS allowed;
