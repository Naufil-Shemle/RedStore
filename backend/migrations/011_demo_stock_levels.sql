-- Apply varied demo stock only to untouched legacy defaults.
-- Preserve products with any order history and custom stock levels.
UPDATE products p SET stock_quantity = s.quantity
FROM (VALUES
  (1,150),(2,135),(3,75),(4,120),(5,45),(6,180),(7,60),
  (8,95),(9,55),(10,110),(11,35),(12,80),(13,30)
) AS s(id,quantity)
WHERE p.id=s.id AND p.stock_quantity=100
  AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.product_id=p.id);
