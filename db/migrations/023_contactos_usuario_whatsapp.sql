-- WhatsApp permite escribir con nombre de usuario sin compartir el número.
-- En ese caso YCloud solo envía el BSUID (identificador del cliente para este negocio), así que el teléfono pasa a ser opcional.
ALTER TABLE contacts ALTER COLUMN whatsapp_phone DROP NOT NULL;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS whatsapp_user_id text;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS whatsapp_parent_user_id text;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS whatsapp_username text;
CREATE UNIQUE INDEX IF NOT EXISTS contacts_whatsapp_user_id_key ON contacts (whatsapp_user_id);
-- Todo contacto debe poder recibir respuesta: por número o por BSUID.
ALTER TABLE contacts DROP CONSTRAINT IF EXISTS contacts_whatsapp_identity_check;
ALTER TABLE contacts ADD CONSTRAINT contacts_whatsapp_identity_check CHECK (whatsapp_phone IS NOT NULL OR whatsapp_user_id IS NOT NULL);
