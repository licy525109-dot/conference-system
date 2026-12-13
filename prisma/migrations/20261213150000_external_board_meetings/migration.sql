-- CreateTable
CREATE TABLE "external_board_meetings" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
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

    CONSTRAINT "external_board_meetings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_external_board_grants" (
    "adminUserId" TEXT NOT NULL,
    "externalBoardId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_external_board_grants_pkey" PRIMARY KEY ("adminUserId","externalBoardId")
);

-- CreateIndex
CREATE UNIQUE INDEX "external_board_meetings_title_key" ON "external_board_meetings"("title");

-- CreateIndex
CREATE INDEX "admin_external_board_grants_externalBoardId_idx" ON "admin_external_board_grants"("externalBoardId");

-- AddForeignKey
ALTER TABLE "admin_external_board_grants" ADD CONSTRAINT "admin_external_board_grants_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "admin_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_external_board_grants" ADD CONSTRAINT "admin_external_board_grants_externalBoardId_fkey" FOREIGN KEY ("externalBoardId") REFERENCES "external_board_meetings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
