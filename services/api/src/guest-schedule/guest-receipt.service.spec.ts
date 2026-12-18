import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import { GuestReceiptService } from "./guest-receipt.service";

function fixture() {
  const sentAt = new Date("2026-12-18T01:00:00Z");
  const attendee = { id: "a", name: "王老师", registration: { registrationNo: "001", conference: { id: "conf" } } };
  const target = { userId: "guest", attendeeId: "a", groupId: "g", text: "请提前到场" };
  const task = {
    id: "task", conferenceId: "conf",
    guestPlan: { requireReceipt: true, targets: [target, { ...target, userId: "another", text: "private" }] },
    logs: [{ wecomGroupId: "g", status: "SENT", sentAt, updatedAt: sentAt }]
  };
  type Receipt = { userId: string; taskId: string; attendeeId: string; response: string };
  const receipts: Receipt[] = [];
  const db = {
    registrationAttendee: {
      async findMany({ where }: { where: { id?: string; guestProfile: { userId: string } } }) {
        assert.deepEqual(where, {
          ...(where.id ? { id: where.id } : {}), guestProfile: { userId: where.guestProfile.userId },
          registration: { status: "CONFIRMED" }, checkInStatus: { not: "CANCELLED" }
        });
        return where.guestProfile.userId === "guest" && (!where.id || where.id === attendee.id) ? [attendee] : [];
      }
    },
    customerGroupMessageTask: {
      async findMany({ where, select }: {
        where: { id?: string };
        select: { logs: { where: { status: string } }; receipts: { where: { userId: string } } };
      }) {
        assert.equal(select.logs.where.status, "SENT");
        assert.equal(select.receipts.where.userId, "guest");
        if (where.id && task.id !== where.id) return [];
        return [{
          ...task,
          receipts: receipts.filter((r) => r.userId === select.receipts.where.userId),
          logs: task.logs.filter((log) => log.status === select.logs.where.status)
        }];
      }
    },
    guestServiceReceipt: {
      async upsert({ where, create, update }: { where: unknown; create: Receipt; update: { response: string } }) {
        assert.deepEqual(where, { taskId_attendeeId: { taskId: "task", attendeeId: "a" } });
        if (!receipts.length) receipts.push(create);
        else Object.assign(receipts[0], update);
        return { response: receipts[0].response };
      }
    },
    $transaction: (fn: (tx: unknown) => unknown) => fn(db)
  };
  const service = new GuestReceiptService(db as unknown as PrismaService);
  return { service, target, task, receipts };
}

describe("GuestReceiptService", () => {
  it("shows a sent notice without a schedule, hides other targets and deduplicates the attendee", async () => {
    const { service, task, target } = fixture();
    task.guestPlan.targets.push({ ...target });
    const { data } = await service.listMine("guest");
    assert.deepEqual(data.items, [{
      taskId: "task", text: "请提前到场", sentAt: "2026-12-18T01:00:00.000Z", response: null,
      attendee: { id: "a", name: "王老师", registration: { registrationNo: "001" } }, conference: { id: "conf" }
    }]);
  });

  it("rejects purchasers without a bound profile, forged identifiers and invalid responses", async () => {
    const { service, receipts } = fixture();
    assert.deepEqual((await service.listMine("buyer")).data.items, []);
    for (const [user, taskId, attendeeId] of [["buyer", "task", "a"], ["guest", "other", "a"], ["guest", "task", "b"]]) {
      await assert.rejects(service.respond(user, taskId, { attendeeId, response: "ACK", userId: "guest" }), NotFoundException);
    }
    await assert.rejects(service.respond("guest", "task", { attendeeId: "a", response: ["ACK"] }), BadRequestException);
    assert.equal(receipts.length, 0);
  });

  it("checks the exact group, conference, account snapshot and receipt requirement again before writing", async () => {
    for (const invalidate of [
      ({ task }: ReturnType<typeof fixture>) => { task.logs[0].status = "WAITING_CONFIRM"; },
      ({ task }: ReturnType<typeof fixture>) => { task.logs[0].wecomGroupId = "other"; },
      ({ task }: ReturnType<typeof fixture>) => { task.conferenceId = "another"; },
      ({ task }: ReturnType<typeof fixture>) => { task.guestPlan.requireReceipt = false; },
      ({ target }: ReturnType<typeof fixture>) => { target.userId = "previous"; },
      ({ target }: ReturnType<typeof fixture>) => { target.attendeeId = "another"; }
    ]) {
      const input = fixture();
      invalidate(input);
      assert.deepEqual((await input.service.listMine("guest")).data.items, []);
      await assert.rejects(input.service.respond("guest", "task", { attendeeId: "a", response: "ACK" }), NotFoundException);
      assert.equal(input.receipts.length, 0);
    }
  });

  it("reuses one receipt when a guest retries or changes their response", async () => {
    const { service, receipts } = fixture();
    for (const response of ["ACK", "ACK", "ATTEND", "HELP"]) {
      await service.respond("guest", "task", { attendeeId: "a", response, userId: "buyer" });
      assert.equal((await service.listMine("guest")).data.items[0]?.response, response);
    }
    assert.deepEqual(receipts, [{ userId: "guest", taskId: "task", attendeeId: "a", response: "HELP" }]);
  });
});
