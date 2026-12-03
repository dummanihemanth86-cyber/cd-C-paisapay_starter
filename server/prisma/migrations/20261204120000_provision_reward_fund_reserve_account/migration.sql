-- Provision the empty dedicated reserve bucket required by readiness and the
-- verified-funding workflow. This creates no funding record or ledger entry.
INSERT INTO "ledger_accounts" ("id", "user_id", "type", "currency")
VALUES ('00000000-0000-4000-8000-000000000103', NULL, 'REWARD_FUND', 'INR')
ON CONFLICT ("id") DO NOTHING;

-- Fail closed if this stable ID is already occupied by an incompatible row.
DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM "ledger_accounts"
     WHERE "id" = '00000000-0000-4000-8000-000000000103'
       AND "user_id" IS NULL
       AND "type" = 'REWARD_FUND'
       AND "currency" = 'INR'
  ) THEN
    RAISE EXCEPTION 'Dedicated reward reserve account ID is occupied by an incompatible ledger account';
  END IF;
END
$migration$;
