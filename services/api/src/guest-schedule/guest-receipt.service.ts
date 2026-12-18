import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";

function isObject(value: Prisma.JsonValue): value is Prisma.JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isResponse(value: unknown): value is "ACK" | "ATTEND" | "HELP" {
  return value === "ACK" || value === "ATTEND" || value === "HELP";
}

// A purchaser may manage several guests' schedules. Only the bound attendee
// recorded at send time can see or respond to their own notice.
async function visibleNotices(db: Prisma.TransactionClient, userId: string, scope?: { taskId: string; attendeeId: string }) {
  const attendees = await db.registrationAttendee.findMany({
    where: {
      ...(scope ? { id: scope.attendeeId } : {}),
      guestProfile: { userId },
      registration: { status: "CONFIRMED" },
      checkInStatus: { not: "CANCELLED" }
    },
    select: {
      id: true, name: true,
      registration: { select: {
        registrationNo: true,
        conference: { select: { id: true, title: true, startsAt: true, endsAt: true, location: true } }
      } }
    }
  });
  if (!attendees.length) return [];
  const byAttendee = new Map(attendees.map((attendee) => [attendee.id, attendee]));
  const tasks = await db.customerGroupMessageTask.findMany({
    where: {
      ...(scope ? { id: scope.taskId } : {}),
      conferenceId: { in: [...new Set(attendees.map((a) => a.registration.conference.id))] },
      guestPlan: { path: ["targets"], array_contains: [{ userId }] },
      logs: { some: { status: "SENT" } }
    },
    select: {
      id: true, conferenceId: true, guestPlan: true,
      receipts: { where: { userId }, select: { attendeeId: true, response: true } },
      logs: {
        where: { status: "SENT", wecomGroupId: { not: null } },
        select: { wecomGroupId: true, sentAt: true, updatedAt: true }
      }
    }
  });

  return tasks.flatMap((task) => {
    const plan = task.guestPlan;
    if (!isObject(plan) || plan.requireReceipt !== true || !Array.isArray(plan.targets)) return [];
    const sent = new Map(task.logs.map((log) => [log.wecomGroupId, log.sentAt ?? log.updatedAt]));
    const receipts = new Map(task.receipts.map((receipt) => [receipt.attendeeId, receipt.response]));
    const seen = new Set<string>();
    return plan.targets.flatMap((target) => {
      if (!isObject(target) || target.userId !== userId || typeof target.attendeeId !== "string" ||
          typeof target.groupId !== "string" || !target.groupId || typeof target.text !== "string" || !target.text.trim()) return [];
      const attendee = byAttendee.get(target.attendeeId);
      const sentAt = sent.get(target.groupId);
      if (!attendee || !sentAt || attendee.registration.conference.id !== task.conferenceId || seen.has(attendee.id)) return [];
      seen.add(attendee.id);
      const response = receipts.get(attendee.id);
      return [{
        taskId: task.id, text: target.text, sentAt: sentAt.toISOString(),
        response: isResponse(response) ? response : null,
        attendee: { id: attendee.id, name: attendee.name, registration: { registrationNo: attendee.registration.registrationNo } },
        conference: attendee.registration.conference
      }];
    });
  }).sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

@Injectable()
export class GuestReceiptService {
  constructor(private readonly prisma: PrismaService) {}

  async listMine(userId: string) {
    const items = await visibleNotices(this.prisma, userId);
    return { code: "OK", message: "ok", data: { items } };
  }

  async respond(userId: string, taskId: string, body: Record<string, unknown>) {
    const attendeeId = body?.attendeeId;
    const response = body?.response;
    if (typeof attendeeId !== "string" || !attendeeId.trim() || !isResponse(response)) {
      throw new BadRequestException("请选择有效的参会人和回执");
    }
    return this.prisma.$transaction(async (tx) => {
      const notices = await visibleNotices(tx, userId, { taskId, attendeeId });
      if (!notices.length) throw new NotFoundException("通知不存在或已失效");
      const data = await tx.guestServiceReceipt.upsert({
        where: { taskId_attendeeId: { taskId, attendeeId } },
        create: { taskId, attendeeId, userId, response },
        update: { response },
        select: { response: true }
      });
      return { code: "OK", message: "ok", data };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }
}
