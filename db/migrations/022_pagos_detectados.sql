-- Pagos detectados en los chats: comprobantes en imágenes (Yape, Plin, transferencias) leídos con IA
-- y menciones de pago en texto ("ya te yapeé 45"). Solo lectura de los chats: una detección no es
-- una venta hasta que alguien la confirma en /payments.
-- YCloud borra las imágenes a los ~7 días; las más antiguas quedan como EXPIRED (no se pueden leer).
CREATE TABLE IF NOT EXISTS payment_detections (
  message_id uuid PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'IMAGE' CHECK (source IN ('IMAGE','TEXT')),
  result text NOT NULL CHECK (result IN ('PAYMENT','NOT_PAYMENT','EXPIRED','ERROR')),
  -- RECEIPT = comprobante en imagen; DONE = el cliente escribió que ya pagó; INTENT = dijo que va a pagar.
  signal text CHECK (signal IN ('RECEIPT','DONE','INTENT')),
  amount_pen numeric(14,2),
  currency text,
  method text,
  operation_code text,
  payer_name text,
  receipt_at timestamptz,
  confidence numeric(4,3),
  error text,
  model text,
  review_status text NOT NULL DEFAULT 'PENDING' CHECK (review_status IN ('PENDING','CONFIRMED','DISMISSED')),
  sales_order_id uuid REFERENCES sales_orders(id) ON DELETE SET NULL,
  reviewed_by text,
  reviewed_at timestamptz,
  attempts integer NOT NULL DEFAULT 1,
  scanned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_detections_review_idx ON payment_detections(result, review_status, scanned_at DESC);
CREATE INDEX IF NOT EXISTS payment_detections_conversation_idx ON payment_detections(conversation_id);
