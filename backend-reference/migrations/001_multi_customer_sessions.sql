-- Migration 001: Multi-Customer Table Sessions, Independent Running Bills & Tax-Free WhatsApp Billing
-- Backward-compatible PostgreSQL migration retaining zeroed legacy tax columns.

BEGIN;

CREATE TABLE IF NOT EXISTS customer_sessions (
    id              VARCHAR(64) PRIMARY KEY,
    restaurant_id   BIGINT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    table_id        BIGINT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
    table_number    VARCHAR(32) NOT NULL,
    customer_phone  VARCHAR(20) NOT NULL,
    status          VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CLOSED')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_cs_restaurant_table ON customer_sessions(restaurant_id, table_id, status);

CREATE TABLE IF NOT EXISTS running_bills (
    id                  VARCHAR(64) PRIMARY KEY,
    restaurant_id       BIGINT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    table_id            BIGINT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
    customer_session_id VARCHAR(64) NOT NULL UNIQUE REFERENCES customer_sessions(id) ON DELETE CASCADE,
    bill_no             VARCHAR(64),
    status              VARCHAR(20) NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'PAID', 'CLOSED')),
    payment_status      VARCHAR(20) NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID', 'PAID')),
    payment_method      VARCHAR(20),
    subtotal            NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    tax_amount          NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    cgst_amount         NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    sgst_amount         NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    service_charge_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    total_amount        NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    settled_at          TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_rb_restaurant_status ON running_bills(restaurant_id, table_id, status);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_session_id VARCHAR(64) REFERENCES customer_sessions(id) ON DELETE RESTRICT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS running_bill_id VARCHAR(64) REFERENCES running_bills(id) ON DELETE RESTRICT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS kot_round INT NOT NULL DEFAULT 1;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS service_charge_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00;

CREATE INDEX IF NOT EXISTS idx_orders_customer_session ON orders(restaurant_id, customer_session_id, running_bill_id);

ALTER TABLE order_items ADD COLUMN IF NOT EXISTS customer_session_id VARCHAR(64) REFERENCES customer_sessions(id) ON DELETE RESTRICT;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS running_bill_id VARCHAR(64) REFERENCES running_bills(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_order_items_bill ON order_items(restaurant_id, running_bill_id);

CREATE TABLE IF NOT EXISTS whatsapp_receipt_logs (
    id                  BIGSERIAL PRIMARY KEY,
    restaurant_id       BIGINT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    running_bill_id     VARCHAR(64) NOT NULL REFERENCES running_bills(id) ON DELETE CASCADE,
    customer_session_id VARCHAR(64) NOT NULL REFERENCES customer_sessions(id) ON DELETE CASCADE,
    recipient_phone     VARCHAR(20) NOT NULL,
    idempotency_key     VARCHAR(128) NOT NULL,
    delivery_status     VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (delivery_status IN ('PENDING', 'SENT', 'DELIVERED', 'FAILED')),
    provider_message_id VARCHAR(128),
    pdf_payload_hash    VARCHAR(64),
    error_message       TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (restaurant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_wa_receipts_bill ON whatsapp_receipt_logs(restaurant_id, running_bill_id);

COMMIT;
