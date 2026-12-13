-- CreateTable
CREATE TABLE "wps_relays" (
    "adminUserId" TEXT NOT NULL,
    "boardKey" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "codeHash" TEXT,
    "tokenHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "heartbeatAt" TIMESTAMP(3),
    "page" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "deck" TEXT NOT NULL DEFAULT '',
    "seq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "wps_relays_pkey" PRIMARY KEY ("adminUserId","boardKey")
);

-- CreateIndex
CREATE UNIQUE INDEX "wps_relays_codeHash_key" ON "wps_relays"("codeHash");

-- CreateIndex
CREATE UNIQUE INDEX "wps_relays_tokenHash_key" ON "wps_relays"("tokenHash");

-- CreateIndex
CREATE INDEX "wps_relays_expiresAt_idx" ON "wps_relays"("expiresAt");
