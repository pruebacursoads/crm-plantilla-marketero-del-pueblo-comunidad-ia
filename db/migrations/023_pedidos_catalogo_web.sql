-- Pedidos que llegan desde el catálogo web (el cliente arma el pedido en la web y lo envía por WhatsApp).
-- Migración aditiva: solo agrega columnas opcionales a sales_orders; los pedidos existentes quedan igual (origen MANUAL).
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'MANUAL'
  CHECK (source IN ('MANUAL','CATALOG'));
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS source_message_id uuid REFERENCES messages(id) ON DELETE SET NULL;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS deposit_pen numeric(14,2);      -- adelanto para separar la preventa
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS stated_total_pen numeric(14,2); -- total escrito en el mensaje
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_label text;            -- "Martes 22 de diciembre, 2:00 a 6:00 p. m."
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS delivery_district text;
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS pickup_point text;
CREATE INDEX IF NOT EXISTS sales_orders_source_idx ON sales_orders(source, created_at DESC);
