-- Workspace isolation for Libus operational data.
-- Existing Libus records are assigned to BRASIL. Alves audit records remain unscoped.

CREATE TABLE IF NOT EXISTS "workspaces" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "workspaces_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "workspaces_key_key" ON "workspaces"("key");

INSERT INTO "workspaces" ("id", "key", "name", "active", "expiresAt", "createdAt", "updatedAt")
VALUES
  ('00000000-0000-0000-0000-000000000001', 'BRASIL', 'Brasil', true, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('00000000-0000-0000-0000-000000000002', 'LATAM_DEMO', 'LATAM Demo', true, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO UPDATE
SET "name" = EXCLUDED."name",
    "active" = EXCLUDED."active";

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "evaluations" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "workspaceId" TEXT;

UPDATE "users"
SET "workspaceId" = (SELECT "id" FROM "workspaces" WHERE "key" = 'BRASIL')
WHERE "workspaceId" IS NULL;

UPDATE "companies"
SET "workspaceId" = (SELECT "id" FROM "workspaces" WHERE "key" = 'BRASIL')
WHERE "workspaceId" IS NULL;

UPDATE "evaluations"
SET "workspaceId" = (SELECT "id" FROM "workspaces" WHERE "key" = 'BRASIL')
WHERE "workspaceId" IS NULL;

-- Alves rows are intentionally left NULL. Libus audit rows have no Alves actor.
UPDATE "audit_logs"
SET "workspaceId" = (SELECT "id" FROM "workspaces" WHERE "key" = 'BRASIL')
WHERE "workspaceId" IS NULL
  AND "alvesUserId" IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "evaluations" e
    JOIN "companies" c ON c."id" = e."companyId"
    JOIN "users" u ON u."id" = e."leadTechnicianId"
    WHERE e."workspaceId" IS DISTINCT FROM c."workspaceId"
       OR e."workspaceId" IS DISTINCT FROM u."workspaceId"
  ) THEN
    RAISE EXCEPTION 'Workspace inconsistente entre avaliações, empresas e técnicos';
  END IF;
END $$;

ALTER TABLE "users" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "companies" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "evaluations" ALTER COLUMN "workspaceId" SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'users_workspaceId_fkey'
  ) THEN
    ALTER TABLE "users"
      ADD CONSTRAINT "users_workspaceId_fkey"
      FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'companies_workspaceId_fkey'
  ) THEN
    ALTER TABLE "companies"
      ADD CONSTRAINT "companies_workspaceId_fkey"
      FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'evaluations_workspaceId_fkey'
  ) THEN
    ALTER TABLE "evaluations"
      ADD CONSTRAINT "evaluations_workspaceId_fkey"
      FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_workspaceId_fkey'
  ) THEN
    ALTER TABLE "audit_logs"
      ADD CONSTRAINT "audit_logs_workspaceId_fkey"
      FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "users_workspaceId_role_active_idx"
  ON "users"("workspaceId", "role", "active");
CREATE INDEX IF NOT EXISTS "companies_workspaceId_active_idx"
  ON "companies"("workspaceId", "active");
CREATE INDEX IF NOT EXISTS "companies_workspaceId_tradeName_idx"
  ON "companies"("workspaceId", "tradeName");
CREATE INDEX IF NOT EXISTS "evaluations_workspaceId_status_createdAt_idx"
  ON "evaluations"("workspaceId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "audit_logs_workspaceId_createdAt_idx"
  ON "audit_logs"("workspaceId", "createdAt");
