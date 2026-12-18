-- AlterTable
ALTER TABLE "wecom_customer_groups" ADD COLUMN     "guestAttendeeId" TEXT,
ADD COLUMN     "guestForum" TEXT,
ADD COLUMN     "guestName" TEXT,
ADD COLUMN     "guestRoles" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "customer_group_message_tasks" ADD COLUMN     "guestPlan" JSONB,
ADD COLUMN     "scheduledAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "guest_service_templates" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "roles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "forum" TEXT NOT NULL DEFAULT '',
    "requireReceipt" BOOLEAN NOT NULL DEFAULT false,
    "linkUrl" TEXT NOT NULL DEFAULT '',
    "linkTitle" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "guest_service_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guest_service_receipts" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "attendeeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "response" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "guest_service_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "guest_service_receipts_attendeeId_idx" ON "guest_service_receipts"("attendeeId");

-- CreateIndex
CREATE UNIQUE INDEX "guest_service_receipts_taskId_attendeeId_key" ON "guest_service_receipts"("taskId", "attendeeId");

-- CreateIndex
CREATE UNIQUE INDEX "wecom_customer_groups_conferenceId_guestAttendeeId_key" ON "wecom_customer_groups"("conferenceId", "guestAttendeeId");

-- CreateIndex
CREATE INDEX "customer_group_message_tasks_status_scheduledAt_idx" ON "customer_group_message_tasks"("status", "scheduledAt");

-- AddForeignKey
ALTER TABLE "wecom_customer_groups" ADD CONSTRAINT "wecom_customer_groups_guestAttendeeId_fkey" FOREIGN KEY ("guestAttendeeId") REFERENCES "registration_attendees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guest_service_receipts" ADD CONSTRAINT "guest_service_receipts_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "customer_group_message_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guest_service_receipts" ADD CONSTRAINT "guest_service_receipts_attendeeId_fkey" FOREIGN KEY ("attendeeId") REFERENCES "registration_attendees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
