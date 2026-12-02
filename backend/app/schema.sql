-- Finanzen ledger schema.
--
-- Two kinds of tables:
--   * Fact tables (observations, plan_values, prices) are APPEND-ONLY. Every row
--     carries a valid_date (when the fact is true in the real world) and a
--     recorded_at (when it was written down). Corrections and deletions are new
--     rows that supersede older ones; triggers reject UPDATE and DELETE.
--   * Metadata tables (assets, instruments, scenarios, plan_lines, settings) are
--     mutable, but every INSERT/UPDATE/DELETE is copied into audit_log by trigger.
--
-- Together this lets the app answer both "what was true on day X" and
-- "what did my books say on day X".

CREATE TABLE IF NOT EXISTS schema_version (version int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());

-- ---------------------------------------------------------------- audit log
CREATE TABLE IF NOT EXISTS audit_log (
    id          bigserial PRIMARY KEY,
    table_name  text        NOT NULL,
    row_id      bigint,
    op          text        NOT NULL,             -- INSERT / UPDATE / DELETE
    old_row     jsonb,
    new_row     jsonb,
    changed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_log_changed_at ON audit_log (changed_at);

CREATE OR REPLACE FUNCTION audit_trigger() RETURNS trigger AS $$
DECLARE
    ts timestamptz := coalesce(nullif(current_setting('finanzen.audit_ts', true), '')::timestamptz, now());
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO audit_log (table_name, row_id, op, new_row, changed_at)
        VALUES (TG_TABLE_NAME, NEW.id, TG_OP, to_jsonb(NEW), ts);
        RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
        IF to_jsonb(OLD) = to_jsonb(NEW) THEN RETURN NEW; END IF;
        INSERT INTO audit_log (table_name, row_id, op, old_row, new_row, changed_at)
        VALUES (TG_TABLE_NAME, NEW.id, TG_OP, to_jsonb(OLD), to_jsonb(NEW), ts);
        RETURN NEW;
    ELSE
        INSERT INTO audit_log (table_name, row_id, op, old_row, changed_at)
        VALUES (TG_TABLE_NAME, OLD.id, TG_OP, to_jsonb(OLD), ts);
        RETURN OLD;
    END IF;
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION append_only_trigger() RETURNS trigger AS $$
BEGIN
    IF current_setting('finanzen.allow_purge', true) = 'on' THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;
    RAISE EXCEPTION '% is append-only: write a correcting row instead of %', TG_TABLE_NAME, TG_OP;
END $$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------- metadata
CREATE TABLE IF NOT EXISTS instruments (
    id            bigserial PRIMARY KEY,
    name          text NOT NULL,
    kind          text NOT NULL,                 -- stock / fund / crypto / metal / bond
    variant       text,                          -- e.g. Ausschüttend / Thesaurierend
    isin          text,
    symbol        text,                          -- Yahoo Finance symbol for price fetching
    price_factor  numeric NOT NULL DEFAULT 1,    -- e.g. 1/31.1035 for gold priced per gram
    price_status  text NOT NULL DEFAULT 'manual',-- manual / ok / suspect / error
    price_message text,
    sector        text,
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (name, variant)
);

CREATE TABLE IF NOT EXISTS assets (
    id                  bigserial PRIMARY KEY,
    key                 text UNIQUE NOT NULL,       -- stable identity
    name                text NOT NULL,
    category            text NOT NULL,              -- cash / stock / fund / crypto / bond / metal / vehicle / item / pension / avd / deposit / liability / other
    institution         text,                       -- bank, broker, wallet
    instrument_id       bigint REFERENCES instruments(id),
    unit                text,                       -- Stück, Oz, g, h, points ...
    liquidity           text,                       -- Ultra / Hoch / Mittel / Schwach
    group_label         text,                       -- optional free-text grouping
    include_in_networth boolean NOT NULL DEFAULT true,
    notes               text,
    archived            boolean NOT NULL DEFAULT false,
    sort_order          int NOT NULL DEFAULT 0,
    created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS scenarios (
    id          bigserial PRIMARY KEY,
    name        text UNIQUE NOT NULL,
    parent_id   bigint REFERENCES scenarios(id),
    description text,
    is_base     boolean NOT NULL DEFAULT false,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plan_lines (
    id          bigserial PRIMARY KEY,
    key         text UNIQUE NOT NULL,
    name        text NOT NULL,
    kind        text NOT NULL,       -- income / fixed / variable / reserve / saving
    sort_order  int NOT NULL DEFAULT 0,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS settings (
    id     bigserial PRIMARY KEY,
    key    text UNIQUE NOT NULL,
    value  jsonb NOT NULL,
    label  text
);

-- ---------------------------------------------------------------- facts
CREATE TABLE IF NOT EXISTS batches (
    id          bigserial PRIMARY KEY,
    kind        text NOT NULL,                 -- import / checkin / edit / trade / plan
    label       text NOT NULL,
    source      text,
    valid_date  date,                          -- the date the batch describes (snapshot / check-in date)
    recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS observations (
    id          bigserial PRIMARY KEY,
    asset_id    bigint NOT NULL REFERENCES assets(id),
    valid_date  date NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    quantity    numeric,                       -- for instrument-backed assets
    unit_price  numeric,                       -- price you entered (EUR per unit)
    value       numeric,                       -- EUR value (always set; = quantity*unit_price for instruments)
    is_deleted  boolean NOT NULL DEFAULT false,-- tombstone: removes the observation for valid_date
    in_networth boolean,                       -- counted in net worth at that time? NULL = use the asset's flag
    note        text,
    batch_id    bigint REFERENCES batches(id)
);
CREATE INDEX IF NOT EXISTS observations_asset_date ON observations (asset_id, valid_date, recorded_at);

CREATE TABLE IF NOT EXISTS plan_values (
    id              bigserial PRIMARY KEY,
    line_id         bigint NOT NULL REFERENCES plan_lines(id),
    scenario_id     bigint NOT NULL REFERENCES scenarios(id),
    valid_date      date NOT NULL,
    recorded_at     timestamptz NOT NULL DEFAULT now(),
    monthly_amount  numeric NOT NULL DEFAULT 0,
    active          boolean NOT NULL DEFAULT true,   -- false = line removed (from this date / in this scenario)
    note            text,
    batch_id        bigint REFERENCES batches(id)
);
CREATE INDEX IF NOT EXISTS plan_values_lookup ON plan_values (scenario_id, line_id, valid_date, recorded_at);

CREATE TABLE IF NOT EXISTS prices (
    id            bigserial PRIMARY KEY,
    instrument_id bigint NOT NULL REFERENCES instruments(id),
    price_date    date NOT NULL,
    price_eur     numeric NOT NULL,
    source        text NOT NULL,
    fetched_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS prices_lookup ON prices (instrument_id, price_date, fetched_at);

CREATE TABLE IF NOT EXISTS job_runs (
    id          bigserial PRIMARY KEY,
    job         text NOT NULL,
    started_at  timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    ok          boolean,
    message     text
);

-- derived market data for the Monte Carlo statistics (not part of the audit trail; rebuilt any time)
CREATE TABLE IF NOT EXISTS monthly_returns (
    instrument_id bigint NOT NULL REFERENCES instruments(id),
    month         date NOT NULL,            -- first day of month
    ret           double precision NOT NULL,-- simple total return in EUR for that month
    fetched_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (instrument_id, month)
);

-- planned life events (inheritance, house purchase, wedding, child ...) used by the projections.
-- Amounts in today's purchasing power; positive = inflow, negative = outflow.
CREATE TABLE IF NOT EXISTS life_events (
    id              bigserial PRIMARY KEY,
    name            text NOT NULL,
    event_date      date NOT NULL,                 -- (first) month of the cash flow
    amount          numeric NOT NULL,              -- one-off amount, or amount per month if monthly
    monthly         boolean NOT NULL DEFAULT false,
    duration_months int NOT NULL DEFAULT 1,        -- only for monthly events
    probability     numeric NOT NULL DEFAULT 1,    -- 0..1, sampled per simulated path
    active          boolean NOT NULL DEFAULT true,
    notes           text,
    created_at      timestamptz NOT NULL DEFAULT now()
);

-- columns added after the first version
ALTER TABLE observations ADD COLUMN IF NOT EXISTS in_networth boolean;

-- ---------------------------------------------------------------- triggers
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['instruments','assets','scenarios','plan_lines','settings','life_events'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I_audit ON %I', t, t);
        EXECUTE format('CREATE TRIGGER %I_audit AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION audit_trigger()', t, t);
    END LOOP;
    FOREACH t IN ARRAY ARRAY['observations','plan_values','batches'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I_append_only ON %I', t, t);
        EXECUTE format('CREATE TRIGGER %I_append_only BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION append_only_trigger()', t, t);
    END LOOP;
END $$;

INSERT INTO schema_version (version) VALUES (1) ON CONFLICT DO NOTHING;

-- consumption after FIRE (e.g. emigration); NULL = same as the budget plan, inherited from the parent
ALTER TABLE scenarios ADD COLUMN IF NOT EXISTS fire_consumption numeric;

-- foreign-currency entry (e.g. IDR): the EUR amount is converted once at entry time;
-- the original amount, currency and rate (units per EUR) are kept for display / re-conversion
ALTER TABLE plan_values ADD COLUMN IF NOT EXISTS orig_amount numeric;
ALTER TABLE plan_values ADD COLUMN IF NOT EXISTS orig_currency text;
ALTER TABLE plan_values ADD COLUMN IF NOT EXISTS fx_rate numeric;
ALTER TABLE life_events ADD COLUMN IF NOT EXISTS orig_amount numeric;
ALTER TABLE life_events ADD COLUMN IF NOT EXISTS orig_currency text;
ALTER TABLE life_events ADD COLUMN IF NOT EXISTS fx_rate numeric;

-- cached FX rates (units of currency per 1 EUR), fetched from Yahoo (EURIDR=X)
CREATE TABLE IF NOT EXISTS fx_rates (
    currency    text NOT NULL,
    rate_date   date NOT NULL,
    per_eur     numeric NOT NULL,
    fetched_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (currency, rate_date)
);

-- assets held in a foreign currency (e.g. an IDR bank account): check-ins are entered in
-- that currency (observations.orig_amount) and revalued daily with fx_rates
ALTER TABLE assets ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'EUR';
ALTER TABLE observations ADD COLUMN IF NOT EXISTS orig_amount numeric;
ALTER TABLE observations ADD COLUMN IF NOT EXISTS orig_currency text;
ALTER TABLE observations ADD COLUMN IF NOT EXISTS fx_rate numeric;

-- ---------------------------------------------------------------- expense tracking
-- actual income / spending. Entries are edited often, so they are
-- metadata tables with the audit trigger (every change and deletion is kept in audit_log).
-- kind (out): consumption / special (one-off, e.g. a wedding) / saving (Investment) / business
-- kind (in):  active (Gehalt) / passive (Zinsen, Dividenden ...) / other
CREATE TABLE IF NOT EXISTS tx_categories (
    id          bigserial PRIMARY KEY,
    direction   text NOT NULL CHECK (direction IN ('in','out')),
    name        text NOT NULL,
    kind        text NOT NULL,
    sort_order  int NOT NULL DEFAULT 0,
    archived    boolean NOT NULL DEFAULT false,
    UNIQUE (direction, name)
);

CREATE TABLE IF NOT EXISTS transactions (
    id            bigserial PRIMARY KEY,
    tx_date       date NOT NULL,
    direction     text NOT NULL CHECK (direction IN ('in','out')),
    amount        numeric NOT NULL,            -- EUR, positive (refunds: negative)
    category_id   bigint NOT NULL REFERENCES tx_categories(id),
    description   text NOT NULL DEFAULT '',
    recurring     boolean NOT NULL DEFAULT false,   -- copied into the next month on request
    orig_amount   numeric,                     -- foreign-currency entry (IDR)
    orig_currency text,
    fx_rate       numeric,
    source        text UNIQUE,                 -- optional import key (unique)
    note          text,
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS transactions_date ON transactions (tx_date);

DROP TRIGGER IF EXISTS tx_categories_audit ON tx_categories;
CREATE TRIGGER tx_categories_audit AFTER INSERT OR UPDATE OR DELETE ON tx_categories FOR EACH ROW EXECUTE FUNCTION audit_trigger();
DROP TRIGGER IF EXISTS transactions_audit ON transactions;
CREATE TRIGGER transactions_audit AFTER INSERT OR UPDATE OR DELETE ON transactions FOR EACH ROW EXECUTE FUNCTION audit_trigger();

-- Assistant (chat + MCP) configuration. Kept out of `settings` on purpose: it holds an API key,
-- which must not be copied into audit_log or returned by /api/meta.
CREATE TABLE IF NOT EXISTS assistant_config (
    key   text PRIMARY KEY,
    value jsonb NOT NULL
);
