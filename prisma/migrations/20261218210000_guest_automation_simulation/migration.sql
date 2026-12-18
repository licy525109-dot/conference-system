-- CreateTable
CREATE TABLE "guest_automation_simulations" (
    "id" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "activeKey" TEXT,
    "status" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "intervalMs" INTEGER NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "nextAt" TIMESTAMP(3),
    "round" INTEGER NOT NULL DEFAULT 0,
    "entries" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "guest_automation_simulations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "guest_automation_simulations_activeKey_key" ON "guest_automation_simulations"("activeKey");

-- CreateIndex
CREATE INDEX "guest_automation_simulations_status_nextAt_idx" ON "guest_automation_simulations"("status", "nextAt");

-- CreateIndex
CREATE INDEX "guest_automation_simulations_createdById_createdAt_idx" ON "guest_automation_simulations"("createdById", "createdAt");
