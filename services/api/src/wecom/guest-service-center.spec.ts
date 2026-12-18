import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { AdminJwtAuthGuard } from "../admin/admin-jwt-auth.guard";
import { AdminPermissionGuard } from "../admin/admin-permission.guard";
import { REQUIRED_ADMIN_PERMISSIONS } from "../admin/require-permissions.decorator";
import { AdminGuestServiceController } from "./admin-guest-service.controller";
import { GuestServiceCenter, previewSummary } from "./services/guest-service-center";
import { WecomGroupMessageService } from "./services/wecom-group-message.service";
import { GuestServiceWorker } from "./services/guest-service-worker";
import { buildPlan, checkGuestPlan } from "./services/guest-service-plan";
import { PrismaService } from "../prisma.service";

const admin = { id: "a", username: "test", displayName: null, permissions: ["*"] };
const writer = { ...admin, permissions: ["wecom:write", "wecom:view", "conference:view"] };
const input = { conferenceId: "c", name: "会前提醒", text: "欢迎参加【会议名称】", roles: ["分享", "主理"] };
function setup() {
  const base = {
    guestRoles: ["分享", "主理"],
    guestName: "王老师",
    guestAttendeeId: "p",
    guestForum: "一厅",
    enabled: true,
    status: "ACTIVE",
    ownerUserId: "o",
    ownerName: "周老师",
    conferenceId: "c"
  };
  const groups = [
    { ...base, id: "1", chatId: "chat1", name: "甲" },
    {
      ...base,
      id: "2",
      chatId: "chat2",
      guestAttendeeId: null,
      guestName: "梁老师",
      name: "乙",
      guestRoles: ["主理"],
      guestForum: "二厅"
    },
    {
      ...base,
      id: "3",
      chatId: "chat3",
      guestAttendeeId: null,
      guestName: "赵老师",
      name: "丙",
      guestRoles: ["分享"],
      ownerUserId: "other"
    },
    { ...base, id: "4", chatId: "chat4", guestAttendeeId: null, name: "丁", guestRoles: [] }
  ];
  const people = [{ id: "p", name: "王老师", guestProfile: { userId: "self" } }];
  const schedule = [
    {
      attendeeId: "p",
      publishedSnapshotJson: { type: "SPEECH", shareTopic: "主题", location: "一厅", startsAt: "2026-12-18T02:00:00Z" }
    }
  ];
  const db = {
    conference: { findUniqueOrThrow: async () => ({ title: "教育年会" }) },
    wecomCustomerGroup: {
      findMany: async ({ where }: { where: { conferenceId: string } }) =>
        groups.filter((g) => g.conferenceId === where.conferenceId)
    },
    registrationAttendee: { findMany: async () => people },
    guestScheduleAssignment: { findMany: async () => schedule }
  } as unknown as PrismaService;
  return { db, groups, people, schedule, service: new GuestServiceCenter(db, {} as never) };
}
describe("嘉宾服务中心", () => {
  it("does not grant scheduled submissions to template editors or bypass the admin guards", async () => {
    assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, AdminGuestServiceController), [
      AdminJwtAuthGuard,
      AdminPermissionGuard
    ]);
    for (const method of ["schedule", "cancel"] as const)
      assert.ok(
        Reflect.getMetadata(REQUIRED_ADMIN_PERMISSIONS, AdminGuestServiceController.prototype[method]).includes("wecom:send")
      );
    const { service } = setup();
    for (const mode of ["NOW", "SCHEDULED"]) await assert.rejects(service.create({ ...input, mode }, writer), /群发权限/);
    await assert.rejects(service.preview({ ...input, text: "【分享主题】" }, writer), /查看权限/);
  });
  it("combines roles by union, intersects forum, owner and explicit groups and never expands an empty selection", async () => {
    const { service } = setup();
    const first = (await service.preview(input, admin)).data;
    assert.deepEqual(
      first.targets.map((t) => t.groupId),
      ["1", "2", "3"]
    );
    assert.equal(first.ownerCount, 2);
    assert.equal(first.batchCount, 2);
    const second = (
      await service.preview({ ...input, forum: "一厅", ownerUserId: "o", text: "【嘉宾姓名】 · 【角色】 · 【负责人】" }, admin)
    ).data;
    assert.equal(second.targets.length, 1);
    assert.equal(second.targets[0].text, "王老师 · 分享、主理 · 周老师");
    assert.ok(!("userId" in second.targets[0]));
    await assert.rejects(service.preview({ ...input, groupIds: [] }, admin), /未匹配/);
    await assert.rejects(service.preview({ ...input, groupIds: ["1", "foreign"] }, admin), /指定群/);
  });
  it("splits expanded text per owner and respects the 2000-group ceiling", async () => {
    const { db } = setup();
    const plan = await buildPlan(db, "c", { ...input, text: "【嘉宾姓名】" });
    assert.equal(previewSummary(plan, admin).batchCount, 3);
    plan.targets = Array.from({ length: 2001 }, (_, i) => ({ ...plan.targets[0], groupId: String(i) }));
    assert.equal(previewSummary(plan, admin).batchCount, 2);
  });
  it("requires a unique published speech and detects changes before dispatch", async () => {
    const { db, schedule } = setup();
    const req = { ...input, groupIds: ["1"], text: "【分享主题】【分享会场】【分享时间】" };
    const plan = await buildPlan(db, "c", req);
    assert.match(plan.targets[0].text, /主题一厅.*10:00/);
    const task = { guestPlan: plan, conferenceId: "c" } as never;
    await checkGuestPlan(db, task);
    schedule[0].publishedSnapshotJson.location = "另一会场";
    await assert.rejects(checkGuestPlan(db, task), /重新预览/);
    schedule.push(schedule[0]);
    await assert.rejects(buildPlan(db, "c", req), /恰好一条/);
  });
  it("freezes the receipt identity, rejects manual-only guests, revoked registrations and changed recipients", async () => {
    const { db, people } = setup();
    const req = { ...input, requireReceipt: true };
    await assert.rejects(buildPlan(db, "c", req), /无法收取回执/);
    const plan = await buildPlan(db, "c", { ...req, groupIds: ["1"] });
    assert.equal(plan.targets[0].userId, "self");
    const task = { guestPlan: plan, conferenceId: "c" } as never;
    people[0].guestProfile.userId = "new";
    await assert.rejects(checkGuestPlan(db, task), /重新预览/);
    people.pop();
    await assert.rejects(checkGuestPlan(db, task), /报名信息/);
  });
  it("invalidates previews after any message or group change and rejects invalid links and duplicate bindings", async () => {
    const { service, groups } = setup();
    const { previewKey } = (await service.preview(input, admin)).data;
    const body = { ...input, previewKey, mode: "DRAFT" };
    await assert.rejects(service.create({ ...body, text: "新内容" }, admin), /重新预览/);
    groups[0].ownerUserId = "replacement";
    await assert.rejects(service.create(body, admin), /重新预览/);
    await assert.rejects(service.preview({ ...input, linkTitle: "链接", linkUrl: "javascript:alert(1)" }, admin), /有效/);
    const row = { groupId: "1", attendeeId: "p", roles: ["分享"], updatedAt: new Date().toISOString() };
    await assert.rejects(service.bind({ conferenceId: "c", items: [row, row] }, admin), /重复/);
    await assert.rejects(service.bind({ conferenceId: "c", items: [row] }, writer), /查看报名权限/);
  });
  it("also protects guest drafts reached through the generic group task API", async () => {
    const db = { customerGroupMessageTask: { findUnique: async () => ({ guestPlan: {} }) } };
    const svc = new WecomGroupMessageService(db as never, {} as never, {} as never, {} as never);
    const sender = { ...admin, permissions: ["wecom:send"] };
    await assert.rejects(svc.createWecomTask("t", sender), /权限/);
    await assert.rejects(svc.refreshResult("t", sender), /权限/);
  });
  it("skips jobs when permission is revoked and polls pending results independently", async () => {
    const actions: string[] = [];
    const db = {
      customerGroupMessageTask: {
        findMany: async ({ where }: any) =>
          where.status === "CREATED" ? [{ id: "due", createdById: "revoked" }] : [{ id: "waiting", createdById: "admin" }],
        updateMany: async ({ data }: any) => actions.push(data.errorCode)
      },
      adminUser: { findFirst: async () => null }
    };
    const messages = { createWecomTask: async () => actions.push("sent"), refreshResult: async (id: string) => actions.push(id) };
    await new GuestServiceWorker(db as never, messages as never).tick();
    assert.deepEqual(actions, ["PERMISSION_REVOKED", "waiting"]);
  });
});
