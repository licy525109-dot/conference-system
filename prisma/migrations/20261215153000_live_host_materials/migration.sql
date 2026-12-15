-- A script and its reference deck have independent revisions. Neither touches live timing.
CREATE TABLE "live_host_materials" (
  "identity" TEXT PRIMARY KEY,
  "conferenceId" TEXT REFERENCES "live_boards"("conferenceId") ON DELETE CASCADE,
  "externalId" TEXT REFERENCES "external_board_meetings"("id") ON DELETE CASCADE,
  "version" INTEGER NOT NULL DEFAULT 0,
  "doc" JSONB,
  "deckVersion" INTEGER NOT NULL DEFAULT 0,
  "name" TEXT NOT NULL DEFAULT '',
  "pages" JSONB NOT NULL DEFAULT '[]',
  "pageCount" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (num_nonnulls("conferenceId", "externalId") = 1)
);
CREATE INDEX "live_host_materials_conferenceId_idx" ON "live_host_materials" ("conferenceId");
CREATE INDEX "live_host_materials_externalId_idx" ON "live_host_materials" ("externalId");

-- Separate server-managed opt-in, deliberately outside user-editable/imported JSON.
ALTER TABLE "live_boards" ADD COLUMN "hostAiEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "external_board_meetings" ADD COLUMN "hostAiEnabled" BOOLEAN NOT NULL DEFAULT false;
