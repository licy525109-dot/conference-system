import "reflect-metadata";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CustomerGroupMessageStatus } from "@prisma/client";
import { CurrentAdmin } from "../admin/current-admin";
import { PrismaService } from "../prisma.service";
import { WecomCustomerGroupService } from "./services/wecom-customer-group.service";
import { buildPlan } from "./services/guest-service-plan";
import { WecomGroupMessageService } from "./services/wecom-group-message.service";

const admin: CurrentAdmin = { id: "admin-1", username: "admin", displayName: "管理员", permissions: ["*"] };

describe("WecomGroupMessageService targeted sending", () => {
  it("creates an official task only for selected groups", async () => {
    const { service, clientCalls, tasks, logs } = createService();

    const created = await service.createTask({ name: "指定群", targetScope: "SELECTED_GROUPS", targetGroupIds: ["group-1"], contentJson: { text: { content: "提醒" } } }, admin);
    const result = await service.createWecomTask(String(created.data.id), admin);

    assert.equal(result.data.result.status, "WAITING_CONFIRM");
    assert.deepEqual(clientCalls[0]?.groups.map((item) => item.chatId), ["chat-1"]);
    assert.equal(tasks[0]?.status, CustomerGroupMessageStatus.WAITING_CONFIRM);
    assert.equal(logs[0]?.wecomGroupId, "group-1");
  });

  it("marks tasks skipped when WeCom integration is disabled", async () => {
    const { service, tasks, logs } = createService({ enabled: false });

    const created = await service.createTask({ name: "未启用", targetScope: "SELECTED_GROUPS", targetGroupIds: ["group-1"], contentJson: { text: { content: "提醒" } } }, admin);
    const result = await service.createWecomTask(String(created.data.id), admin);

    assert.equal(result.data.result.status, "SKIPPED");
    assert.equal(tasks[0]?.status, CustomerGroupMessageStatus.SKIPPED);
    assert.equal(tasks[0]?.errorCode, "WECOM_DISABLED");
    assert.equal(logs[0]?.status, "SKIPPED");
  });

  it("marks tasks failed and records the provider error", async () => {
    const { service, tasks, logs } = createService({ apiResult: { ok: false, errcode: 48002, errmsg: "api forbidden", raw: { errcode: 48002, errmsg: "api forbidden" } } });

    const created = await service.createTask({ name: "失败", targetScope: "SELECTED_GROUPS", targetGroupIds: ["group-1"], contentJson: { text: { content: "提醒" } } }, admin);
    const result = await service.createWecomTask(String(created.data.id), admin);

    assert.equal(result.data.result.status, "FAILED");
    assert.equal(tasks[0]?.status, CustomerGroupMessageStatus.FAILED);
    assert.equal(tasks[0]?.errorCode, "48002");
    assert.equal(logs[0]?.errorReason, "api forbidden");
  });

  it("creates selected-group tasks from operator message fields without JSON editing", async () => {
    const { service, tasks, clientCalls } = createService();

    const created = await service.createTask(
      {
        name: "链接消息",
        targetScope: "SELECTED_GROUPS",
        targetGroupIds: ["group-2"],
        messageType: "LINK",
        textContent: "请查看会议资料",
        linkTitle: "会议资料",
        linkDescription: "议程和交通信息",
        linkUrl: "https://example.com/agenda",
        coverUrl: "https://example.com/cover.png"
      },
      admin
    );
    await service.createWecomTask(String(created.data.id), admin);

    const content = tasks[0]?.contentJson as any;
    assert.equal(content.msgtype, "link");
    assert.equal(content.attachments[0]?.link?.title, "会议资料");
    assert.deepEqual(clientCalls[0]?.groups.map((item) => item.chatId), ["chat-2"]);
  });
  it("claims only once, rejects early execution, and never retries a submitted batch", async () => {
    const { service, tasks, clientCalls } = createService();
    await service.createTask({ name: "定时", targetGroupIds: ["group-1"], textContent: "提醒" }, admin);
    const task = tasks[0];
    task.status = "CREATED";
    task.scheduledAt = new Date(Date.now() + 60000);
    await assert.rejects(service.createWecomTask(task.id, admin), /未到时间/);
    assert.equal(clientCalls.length, 0);
    task.scheduledAt = new Date(Date.now() - 1);
    const attempts = await Promise.allSettled([service.createWecomTask(task.id, admin), service.createWecomTask(task.id, admin)]);
    assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 1);
    await assert.rejects(service.createWecomTask(task.id, admin), /不能重复发送/);
    assert.equal(clientCalls.length, 1);
  });

  it("uses every matching group, deduplicates IDs, and splits by owner and 2000-group limit", async () => {
    const { service, groups, tasks, logs, clientCalls } = createService();
    for (let i = 3; i <= 2002; i++) groups.push({ ...groups[0], id: "g" + i, chatId: "c" + i });
    await service.createTask({ name: "全部", conferenceId: "conf", targetScope: "CONFERENCE_GROUPS", textContent: "日程" }, admin);
    await service.createWecomTask(tasks[0].id, admin);
    assert.deepEqual(clientCalls.map((item) => item.groups.length), [2000, 1, 1]);
    assert.deepEqual(clientCalls.map((item) => item.groups[0].ownerUserId), ["owner-1", "owner-1", "owner-2"]);
    assert.equal(new Set(logs.map((row) => row.resultJson.chatId)).size, 2002);
    assert.equal(new Set(logs.map((row) => row.providerMessageId)).size, 3);
  });

  it("rejects unknown, stale, disabled, cross-conference, ownerless and duplicate targets", async () => {
    const { service, groups, tasks, logs, clientCalls } = createService();
    groups[1].conferenceId = "other";
    groups.push(
      { ...groups[0], id: "inactive", status: "TRANSFERRING" },
      { ...groups[0], id: "disabled", enabled: false },
      { ...groups[0], id: "missing-owner", ownerUserId: null },
      { ...groups[0], id: "duplicate" }
    );
    await service.createTask({
      name: "指定", conferenceId: "conf", targetScope: "SELECTED_GROUPS",
      targetGroupIds: [...groups.map((group) => group.id), "deleted", "group-1"], textContent: "日程"
    }, admin);
    await service.createWecomTask(tasks[0].id, admin);
    assert.equal(tasks[0].status, "PARTIAL_FAILED");
    assert.equal(logs.filter((row) => row.status === "FAILED").length, 6);
    assert.equal(logs.find((row) => row.resultJson.groupId === "deleted").wecomGroupId, null);
    assert.deepEqual(clientCalls.flatMap((call) => call.groups.map((group) => group.chatId)), ["chat-1"]);
  });

  it("disabled Webhook path cannot create customer tasks or deliver legacy drafts", async () => {
    const { service, tasks, logs, clientCalls } = createService();
    const draft = { name: "会务", targetGroupIds: ["group-1", "group-2"], textContent: "提醒" };
    await assert.rejects(service.sendTestToGroups({ ...draft, sendMode: "GROUP_WEBHOOK" }, admin), /Webhook/);
    await service.createTask(draft, admin);
    tasks[0].providerSource = "GROUP_WEBHOOK";
    await service.createWecomTask(tasks[0].id, admin);
    assert.equal(tasks[0].status, "FAILED");
    assert.match(tasks[0].errorMessage, /Webhook/);
    assert.equal(logs.length, 0);
    assert.equal(clientCalls.length, 0);
  });

  it("honors fail_list, does not retry failed recipients, and keeps partial status after refresh", async () => {
    const { service, groups, tasks, logs, results, queries } = createService({
      apiResult: { ok: true, msgId: "m", raw: { errcode: 0, fail_list: ["chat-2"] } }
    });
    groups[1].ownerUserId = "owner-1";
    await service.createTask({ name: "会务", targetGroupIds: ["group-1", "group-2"], textContent: "提醒" }, admin);
    await service.createWecomTask(tasks[0].id, admin);
    assert.equal(tasks[0].status, "PARTIAL_FAILED");
    assert.equal(logs[1].status, "FAILED");
    results.set("m", [{ chat_id: "chat-1", status: 1, send_time: 1700000000 }, { chat_id: "chat-2", status: 1 }]);
    await service.refreshResult(tasks[0].id, admin);
    assert.equal(tasks[0].status, "PARTIAL_FAILED");
    assert.equal(logs[0].status, "SENT");
    assert.equal(logs[0].sentAt.getTime(), 1700000000000);
    assert.equal(logs[1].status, "FAILED");
    assert.deepEqual(queries, [["m", "owner-1"]]);
  });

  it("separates results per message, owner and chat, never infers delivery from missing records", async () => {
    const { service, tasks, logs, results, queries } = createService();
    await service.createTask({ name: "会务", targetGroupIds: ["group-1", "group-2"], textContent: "提醒" }, admin);
    await service.createWecomTask(tasks[0].id, admin);
    results.set("msg-1", [{ chat_id: "chat-1", status: 1 }, { chat_id: "chat-2", status: 1 }]);
    results.set("msg-2", [{ chat_id: "chat-2", userid: "other", status: 1 }]);
    await service.refreshResult(tasks[0].id, admin);
    assert.deepEqual(queries, [["msg-1", "owner-1"], ["msg-2", "owner-2"]]);
    assert.deepEqual(logs.map((row) => row.status), ["SENT", "WAITING_CONFIRM"]);
    assert.match(logs[1].errorReason, /待核实/);
    assert.equal(tasks[0].status, "WAITING_CONFIRM");
    results.set("msg-2", [{ chat_id: "chat-2", userid: "owner-2", status: 1 }]);
    await service.refreshResult(tasks[0].id, admin);
    assert.equal(tasks[0].status, "SENT");
    assert.deepEqual(logs.map((row) => row.status), ["SENT", "SENT"]);
    assert.equal(queries.length, 3);
  });

  it("leaves a missing msgid explicitly failed", async () => {
    const { service, tasks, logs } = createService({ apiResult: { ok: true, raw: { errcode: 0 } } });
    await service.createTask({ name: "会务", targetGroupIds: ["group-1"], textContent: "提醒" }, admin);
    await service.createWecomTask(tasks[0].id, admin);
    assert.equal(tasks[0].status, "FAILED");
    assert.equal(logs[0].resultJson.errorCode, "NO_MSGID");
  });

  it("rechecks the next guest batch after a concurrent rebind", async () => {
    const { service, groups, tasks, logs, prisma, clientCalls, client } = createService();
    await service.createTask({ name: "会务", targetScope: "SELECTED_GROUPS", conferenceId: "conf", targetGroupIds: ["group-1", "group-2"], textContent: "签到" }, admin);
    tasks[0].guestPlan = await buildPlan(prisma, "conf", { name: "会务", text: "签到" });
    const submit = client.createCustomerGroupMessageTask;
    client.createCustomerGroupMessageTask = async (token, input) => {
      groups[1] = { ...groups[1], guestName: "他人" };
      return submit(token, input);
    };
    await service.createWecomTask(tasks[0].id, admin);
    assert.equal(clientCalls.length, 1);
    assert.equal(tasks[0].status, "PARTIAL_FAILED");
    assert.equal(logs[1].resultJson.errorCode, "BINDING_CHANGED");
  });

  it("renders the reviewed guest text per target and rejects changes before submission", async () => {
    const { service, groups, tasks, logs, prisma, clientCalls } = createService();
    groups[1].ownerUserId = groups[0].ownerUserId;
    for (let i = 0; i < 2; i++) {
      await service.createTask({ name: "会务", targetScope: "SELECTED_GROUPS", conferenceId: "conf", targetGroupIds: ["group-1", "group-2"], textContent: "【嘉宾姓名】请签到" }, admin);
      tasks[i].guestPlan = await buildPlan(prisma, "conf", { name: "会务", text: "【嘉宾姓名】请签到" });
    }
    const result = await service.createWecomTask(tasks[0].id, admin);
    assert.equal("guestPlan" in result.data.task, false);
    assert.deepEqual(clientCalls.map((call) => call.contentJson.text.content), ["张老师请签到", "陈老师请签到"]);
    assert.equal(logs.length, 2);
    groups[1].guestRoles = ["分论坛嘉宾"];
    await service.createWecomTask(tasks[1].id, admin);
    assert.equal(tasks[1].status, "FAILED");
    assert.match(tasks[1].errorMessage, /重新预览/);
    assert.equal(clientCalls.length, 2);
  });
});

describe("WeCom customer group bindings", () => {
  it("matches the owner by internal member ID and clears guest fields when rebinding", async () => {
    const saved: any[] = [];
    const prisma = {
      wecomCustomerGroup: {
        upsert: async ({ create }: any) => saved.push(create),
        updateMany: async ({ data }: any) => saved.push(data),
        findUnique: async () => ({ conferenceId: "old" }),
        update: async ({ data }: any) => { saved.push(data); return data; }
      },
      wecomIntegration: { update: async () => ({}) },
      conference: { findUnique: async () => ({ id: "new" }) },
      auditLog: { create: async () => ({}) }
    };
    const config = { ensureDefaultIntegration: async () => ({ enabled: true, id: "integration-1" }) };
    const token = { getConfiguredAccessToken: async () => ({ accessToken: "test" }), getEffectiveMode: () => "test" };
    const client = { listCustomerGroups: async () => [
      { chat_id: "a", owner: "owner", status: 3, member_list: [
        { userid: "other", type: 1, name: "其他成员" }, { userid: "owner", type: 1, name: "群主姓名" }
      ] },
      { chat_id: "b", owner: "other", status: 1 }
    ] };
    const service = new WecomCustomerGroupService(prisma as never, config as never, token as never, client as never);
    await service.sync(admin);
    assert.equal(saved[0].ownerName, "群主姓名");
    assert.equal(saved[0].status, "ACTIVE");
    assert.equal(saved[1].status, "TRANSFERRING");
    assert.equal(saved[2].syncStatus, "NOT_VISIBLE");
    await service.bindConference("group", { conferenceId: "new" }, admin);
    assert.deepEqual(saved[3], { conferenceId: "new", guestName: null, guestAttendeeId: null, guestRoles: [], guestForum: null });
  });
});

function createService(options: { enabled?: boolean; apiResult?: { ok: boolean; errcode?: number; errmsg?: string; msgId?: string; raw: Record<string, unknown> } } = {}) {
  const now = new Date("2026-06-19T00:00:00.000Z");
  const tasks: any[] = [];
  const logs: any[] = [];
  const auditLogs: any[] = [];
  const groups: any[] = [
    { id: "group-1", chatId: "chat-1", name: "客户群一", ownerUserId: "owner-1", ownerName: "群主一", enabled: true, status: "ACTIVE" },
    { id: "group-2", chatId: "chat-2", name: "客户群二", ownerUserId: "owner-2", ownerName: "群主二", enabled: true, status: "ACTIVE" }
  ];
  for (const group of groups) Object.assign(group, {
    integrationId: "integration-1", conferenceId: "conf", guestAttendeeId: null, guestRoles: ["参会嘉宾"],
    guestName: group.id === "group-1" ? "张老师" : "陈老师", guestForum: null
  });
  const prisma: any = {
    conference: { findUniqueOrThrow: async () => ({ title: "测试会议" }) },
    registrationAttendee: { findMany: async () => [] },
    customerGroupMessageLog: {
      createMany: async ({ data }: any) => {
        for (const row of data) logs.push({ id: "log-" + logs.length, ...row });
      },
      updateMany: async ({ where, data }: any) => {
        for (const row of logs) if (row.taskId === where.taskId && where.id.in.includes(row.id) && row.status === where.status) Object.assign(row, data);
      },
      findMany: async ({ where }: any) => logs.filter((row) => row.taskId === where.taskId)
    },
    customerGroupMessageTask: {
      create: async ({ data }: { data: any }) => {
        const task = { id: `task-${tasks.length + 1}`, createdAt: now, updatedAt: now, sentAt: null, wecomTaskId: null, wecomMsgId: null, externalResultJson: null, errorCode: null, errorMessage: null, providerSource: null, ...data };
        tasks.push(task);
        return task;
      },
      findUnique: async ({ where, include }: any) => {
        const task = tasks.find((item) => item.id === where.id);
        if (!task) return null;
        return { ...task, ...(include?.logs ? { logs: logs.filter((row) => row.taskId === where.id) } : {}) };
      },
      updateMany: async ({ where, data }: any) => {
        const task = tasks.find((item) => item.id === where.id);
        if (!task || task.updatedAt !== where.updatedAt || (where.status && task.status !== where.status)) return { count: 0 };
        if (where.OR && !where.OR.some((rule: any) => task.status === rule.status &&
          (!rule.scheduledAt || (task.scheduledAt && task.scheduledAt <= rule.scheduledAt.lte)))) return { count: 0 };
        Object.assign(task, data);
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: any }) => {
        const task = tasks.find((item) => item.id === where.id);
        if (!task) throw new Error("missing task");
        Object.assign(task, data, { updatedAt: now });
        return task;
      }
    },
    wecomCustomerGroup: {
      findMany: async ({ where }: { where?: any }) => {
        if (where?.id?.in) return groups.filter((item) => where.id.in.includes(item.id));
        return groups;
      }
    },
    auditLog: {
      create: async ({ data }: { data: any }) => {
        auditLogs.push(data);
        return data;
      }
    },
    $transaction: async (ops: any) => typeof ops === "function" ? ops(prisma) : Promise.all(ops)
  };
  const config = { ensureDefaultIntegration: async () => ({ id: "integration-1", enabled: options.enabled ?? true }) };
  const token = { getConfiguredAccessToken: async () => ({ accessToken: "token" }) };
  const clientCalls: Array<{ groups: Array<{ chatId: string; ownerUserId: string }>; contentJson: any }> = [];
  const queries: string[][] = [];
  const results = new Map<string, any[]>();
  const client = {
    getGroupMessageSendResult: async (_accessToken: string, msgId: string, owner: string) => {
      queries.push([msgId, owner]);
      return results.get(msgId) ?? [];
    },
    createCustomerGroupMessageTask: async (_accessToken: string, input: typeof clientCalls[number]) => {
      clientCalls.push(input);
      return options.apiResult ?? { ok: true, msgId: "msg-" + clientCalls.length, raw: { errcode: 0 } };
    }
  };
  return {
    service: new WecomGroupMessageService(prisma as PrismaService, config as any, token as any, client as any),
    tasks,
    logs,
    auditLogs, groups, results, queries, prisma, client,
    clientCalls
  };
}
