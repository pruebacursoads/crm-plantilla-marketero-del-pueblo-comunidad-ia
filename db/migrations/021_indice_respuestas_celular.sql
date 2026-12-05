-- Solo rendimiento: acelera el cálculo de "respondido desde el celular" por número (bandeja, centro de mando y métricas).
CREATE INDEX IF NOT EXISTS whatsapp_pricing_recipient_idx ON whatsapp_message_pricing(recipient_phone, delivered_at DESC);
