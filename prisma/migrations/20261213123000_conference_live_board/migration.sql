CREATE TABLE "live_boards" (
    "conferenceId" TEXT NOT NULL,
    "config" JSONB,
    "timing" JSONB,
    "notes" JSONB,
    "configVersion" INTEGER NOT NULL DEFAULT 0,
    "timingVersion" INTEGER NOT NULL DEFAULT 0,
    "notesVersion" INTEGER NOT NULL DEFAULT 0,
    "timeVisible" BOOLEAN NOT NULL DEFAULT false,
    "notesVisible" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "live_boards_pkey" PRIMARY KEY ("conferenceId"),
    CONSTRAINT "live_boards_conferenceId_fkey" FOREIGN KEY ("conferenceId")
      REFERENCES "conferences"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
