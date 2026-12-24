-- Executar somente em base de homologação.
CREATE TABLE IF NOT EXISTS pagaleve_sandbox (
  reference uuid PRIMARY KEY,
  amount integer NOT NULL CHECK(amount > 0),
  checkout_id text UNIQUE,
  payment_id text UNIQUE,
  state text NOT NULL DEFAULT 'NEW' CHECK(state IN ('NEW','PENDING','CAPTURED','CANCELED','EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
