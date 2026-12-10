-- Multi-Tenant Hotel / Restaurant POS Reference Schema (PostgreSQL)
-- Enforces strict tenant isolation via restaurant_id and strict customer-level bill isolation via
-- customer_session_id + running_bill_id. Zero taxes / zero automatic service charges.

CREATE TABLE IF NOT EXISTS restaurants (
    id                  BIGSERIAL PRIMARY KEY,
    name                VARCHAR(160) NOT NULL,
    branch_name         VARCHAR(160) NOT NULL DEFAULT '',
    address             TEXT,
    phone               VARCHAR(32),
    currency_symbol     VARCHAR(8) NOT NULL DEFAULT '₹',
    service_charge_rate NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
    id              BIGSERIAL PRIMARY KEY,
    restaurant_id   BIGINT REFERENCES restaurants(id) ON DELETE SET NULL,
    name            VARCHAR(120) NOT NULL,
    email           VARCHAR(160) UNIQUE,
    phone           VARCHAR(20) UNIQUE,
    password_hash   TEXT NOT NULL,
    role            VARCHAR(20) NOT NULL CHECK (role IN ('WAITER', 'CASHIER', 'MANAGER', 'ADMIN')),
    status          VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACTIVE', 'INACTIVE')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_users_restaurant_id ON users(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);

CREATE TABLE IF NOT EXISTS tables (
    id               BIGSERIAL PRIMARY KEY,
    restaurant_id    BIGINT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    table_number     VARCHAR(32) NOT NULL,
    capacity         INT NOT NULL DEFAULT 4,
    section          VARCHAR(64) NOT NULL DEFAULT 'Main',
    is_ac            BOOLEAN NOT NULL DEFAULT FALSE,
    status           VARCHAR(20) NOT NULL DEFAULT 'VACANT' CHECK (status IN ('VACANT', 'OCCUPIED', 'RESERVED')),
    current_order_id BIGINT,
    is_active        BOOLEAN NOT NULL DEFAULT TRUE,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (restaurant_id, table_number)
);
CREATE INDEX IF NOT EXISTS idx_tables_restaurant_status ON tables(restaurant_id, status);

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
    id                    VARCHAR(64) PRIMARY KEY,
    restaurant_id         BIGINT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    table_id              BIGINT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
    customer_session_id   VARCHAR(64) NOT NULL UNIQUE REFERENCES customer_sessions(id) ON DELETE CASCADE,
    bill_no               VARCHAR(64),
    status                VARCHAR(20) NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'PAID', 'CLOSED')),
    payment_status        VARCHAR(20) NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID', 'PAID')),
    payment_method        VARCHAR(20),
    subtotal              NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    tax_amount            NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    cgst_amount           NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    sgst_amount           NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    service_charge_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    total_amount          NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    settled_at            TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_rb_restaurant_status ON running_bills(restaurant_id, table_id, status);

CREATE TABLE IF NOT EXISTS categories (
    id              BIGSERIAL PRIMARY KEY,
    restaurant_id   BIGINT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    name            VARCHAR(120) NOT NULL,
    sort_order      INT NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (restaurant_id, name)
);
CREATE INDEX IF NOT EXISTS idx_categories_restaurant_sort ON categories(restaurant_id, sort_order);

CREATE TABLE IF NOT EXISTS menu_items (
    id              BIGSERIAL PRIMARY KEY,
    restaurant_id   BIGINT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    category_id     BIGINT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    code            VARCHAR(32) NOT NULL,
    name            VARCHAR(160) NOT NULL,
    description     TEXT,
    price           NUMERIC(10, 2) NOT NULL CHECK (price >= 0),
    is_veg          BOOLEAN NOT NULL DEFAULT TRUE,
    ac_type         VARCHAR(20) NOT NULL DEFAULT 'Both',
    image_url       TEXT,
    is_available    BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (restaurant_id, code)
);
CREATE INDEX IF NOT EXISTS idx_menu_items_restaurant_cat ON menu_items(restaurant_id, category_id, is_available);

CREATE TABLE IF NOT EXISTS orders (
    id                    BIGSERIAL PRIMARY KEY,
    restaurant_id         BIGINT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    customer_session_id   VARCHAR(64) NOT NULL REFERENCES customer_sessions(id) ON DELETE RESTRICT,
    running_bill_id       VARCHAR(64) NOT NULL REFERENCES running_bills(id) ON DELETE RESTRICT,
    kot_round             INT NOT NULL DEFAULT 1,
    branch_order_id       VARCHAR(64) NOT NULL,
    bill_no               VARCHAR(64),
    table_number          VARCHAR(32) NOT NULL DEFAULT 'takeaway',
    customer_phone        VARCHAR(20),
    waiter_id             BIGINT REFERENCES users(id) ON DELETE SET NULL,
    order_type            VARCHAR(20) NOT NULL DEFAULT 'DINE_IN' CHECK (order_type IN ('DINE_IN', 'TAKEAWAY')),
    order_source          VARCHAR(32) NOT NULL DEFAULT 'CASHIER_MOBILE',
    status                VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PREPARING', 'READY', 'SERVED', 'CANCELLED')),
    payment_status        VARCHAR(20) NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID', 'PAID')),
    payment_method        VARCHAR(20),
    is_ac                 BOOLEAN NOT NULL DEFAULT FALSE,
    subtotal              NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    tax_amount            NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    cgst_amount           NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    sgst_amount           NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    service_charge_amount NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    discount_amount       NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    total_amount          NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    idempotency_key       VARCHAR(128),
    cancel_reason         TEXT,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (restaurant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_orders_restaurant_live ON orders(restaurant_id, payment_status, status, table_number);
CREATE INDEX IF NOT EXISTS idx_orders_customer_session ON orders(restaurant_id, customer_session_id, running_bill_id);

CREATE TABLE IF NOT EXISTS order_items (
    id                  BIGSERIAL PRIMARY KEY,
    restaurant_id       BIGINT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    customer_session_id VARCHAR(64) NOT NULL REFERENCES customer_sessions(id) ON DELETE RESTRICT,
    running_bill_id     VARCHAR(64) NOT NULL REFERENCES running_bills(id) ON DELETE RESTRICT,
    order_id            BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    menu_item_id        BIGINT NOT NULL REFERENCES menu_items(id) ON DELETE RESTRICT,
    name                VARCHAR(160) NOT NULL,
    price               NUMERIC(10, 2) NOT NULL,
    quantity            INT NOT NULL CHECK (quantity > 0),
    status              VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CANCELLED')),
    cancel_reason       TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_order_items_restaurant_order ON order_items(restaurant_id, order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_bill ON order_items(restaurant_id, running_bill_id);

CREATE TABLE IF NOT EXISTS payments (
    id                  BIGSERIAL PRIMARY KEY,
    restaurant_id       BIGINT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    customer_session_id VARCHAR(64) NOT NULL REFERENCES customer_sessions(id) ON DELETE CASCADE,
    running_bill_id     VARCHAR(64) NOT NULL REFERENCES running_bills(id) ON DELETE CASCADE,
    payment_method      VARCHAR(20) NOT NULL CHECK (payment_method IN ('Cash', 'UPI', 'Card')),
    amount_paid         NUMERIC(10, 2) NOT NULL CHECK (amount_paid >= 0),
    external_ref        VARCHAR(128),
    settled_by          BIGINT REFERENCES users(id) ON DELETE SET NULL,
    settled_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payments_restaurant_bill ON payments(restaurant_id, running_bill_id);

CREATE TABLE IF NOT EXISTS whatsapp_configs (
    id               BIGSERIAL PRIMARY KEY,
    restaurant_id    BIGINT NOT NULL UNIQUE REFERENCES restaurants(id) ON DELETE CASCADE,
    enabled          BOOLEAN NOT NULL DEFAULT FALSE,
    template_name    VARCHAR(120),
    phone_number_id  VARCHAR(120),
    sender_number    VARCHAR(32),
    waba_id          VARCHAR(120),
    access_token_enc TEXT,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_configs_restaurant ON whatsapp_configs(restaurant_id);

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
