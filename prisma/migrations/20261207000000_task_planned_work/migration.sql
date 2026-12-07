-- Srijan: planned work hours on tasks (Zoho-style estimate, separate from logged effort).
-- Additive only: three new nullable columns, no defaults, no backfill. Existing rows read as
-- "no plan"; no existing column is altered or dropped.

-- AlterTable
ALTER TABLE "ProjectTask" ADD COLUMN "plannedMinutes" INTEGER,
ADD COLUMN "plannedMode" TEXT;

-- AlterTable
ALTER TABLE "ProjectTaskOwner" ADD COLUMN "plannedMinutes" INTEGER;
