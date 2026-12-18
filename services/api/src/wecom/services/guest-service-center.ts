import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AuditAction, Prisma } from "@prisma/client";
import { CurrentAdmin } from "../../admin/current-admin";
import { PrismaService } from "../../prisma.service";
import { ok, readObject } from "./wecom-config.service";
import { requiredString } from "./wecom-welcome-template.service";
import { WecomGroupMessageService } from "./wecom-group-message.service";
import {
  checkGuestPlan,
  buildPlan,
  digest,
  field,
  groupFields,
  GuestPlan,
  has,
  strings,
  templateInput
} from "./guest-service-plan";

function audit(admin: CurrentAdmin, action: AuditAction, entityId: string, summary: string) {
  return { adminUserId: admin.id, action, entityType: "GuestService", entityId, summary };
}
function parseBinding(input: unknown) {
  const row = readObject(input);
  const groupId = requiredString(row.groupId, "客户群");
  const updatedAt = new Date(requiredString(row.updatedAt, "群版本"));
  if (!Number.isFinite(updatedAt.valueOf())) throw new BadRequestException("请刷新群列表");
  if (row.unbind === true) return { groupId, updatedAt, unbind: true, attendeeId: null, guestName: null, roles: [], forum: null };
  const attendeeId = field(row.attendeeId, "报名嘉宾") || null;
  const roles = strings(row.roles, "嘉宾角色");
  const guestName = field(row.guestName, "嘉宾姓名");
  if (!roles.length || (!guestName && !attendeeId)) throw new BadRequestException("请填写嘉宾姓名或关联报名，并设置至少一个角色");
  return { groupId, updatedAt, unbind: false, attendeeId, guestName, roles, forum: field(row.forum, "分论坛") || null };
}

const previewHash = (plan: GuestPlan, admin: CurrentAdmin, nonce: string) => digest([plan, admin.id, nonce]);
export function previewSummary(plan: GuestPlan, admin: CurrentAdmin) {
  const { targets } = plan;
  const batches = new Map<string, number>();
  for (const t of targets) {
    const key = JSON.stringify([t.ownerUserId, t.text]);
    batches.set(key, (batches.get(key) ?? 0) + 1);
  }
  const nonce = randomUUID();
  return {
    targets: targets.map(({ groupId, groupName, ownerUserId, guestName, text }) => ({
      groupId,
      groupName,
      ownerUserId,
      guestName,
      text
    })),
    batchCount: Array.from(batches.values()).reduce((count, n) => count + Math.ceil(n / 2000), 0),
    ownerCount: new Set(targets.map((t) => t.ownerUserId)).size,
    previewKey: nonce + "." + previewHash(plan, admin, nonce)
  };
}

@Injectable()
export class GuestServiceCenter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly messages: WecomGroupMessageService
  ) {}

  async overview(conferenceId: string, admin: CurrentAdmin) {
    requiredString(conferenceId, "会议");
    const canViewAttendees = has(admin, "registration:view");
    const [groups, attendees, templates, tasks] = await Promise.all([
      this.prisma.wecomCustomerGroup.findMany({
        where: { OR: [{ conferenceId }, { conferenceId: null }] },
        select: groupFields,
        orderBy: [{ name: "asc" }, { id: "asc" }]
      }),
      canViewAttendees
        ? this.prisma.registrationAttendee.findMany({
            where: { registration: { conferenceId, status: "CONFIRMED" }, checkInStatus: { not: "CANCELLED" } },
            select: {
              id: true,
              name: true,
              registration: { select: { registrationNo: true } },
              guestProfile: { select: { userId: true } },
              guestScheduleAssignments: { where: { conferenceId, archivedAt: null }, select: { role: true } }
            },
            orderBy: { name: "asc" }
          })
        : [],
      this.prisma.guestServiceTemplate.findMany({ orderBy: { updatedAt: "desc" } }),
      this.prisma.customerGroupMessageTask.findMany({
        where: { conferenceId, guestPlan: { not: Prisma.DbNull } },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          name: true,
          status: true,
          scheduledAt: true,
          createdAt: true,
          errorMessage: true,
          guestPlan: true,
          receipts: { select: { response: true } },
          logs: { select: { status: true } }
        }
      })
    ]);
    return ok({
      groups,
      templates,
      canViewAttendees,
      attendees: attendees.map((a) => ({
        id: a.id,
        name: a.name,
        registrationNo: a.registration.registrationNo,
        canReceive: !!a.guestProfile?.userId,
        roles: has(admin, "guest-schedule:view")
          ? [...new Set(a.guestScheduleAssignments.flatMap((s) => (s.role ? [s.role] : [])))]
          : []
      })),
      tasks: tasks.map(({ guestPlan, receipts, logs, ...task }) => {
        const { targets, content, requireReceipt } = guestPlan as unknown as GuestPlan;
        return {
          ...task,
          content,
          requireReceipt,
          total: targets.length,
          sent: logs.filter((l) => l.status === "SENT").length,
          failed: ["FAILED", "SKIPPED"].includes(task.status)
            ? targets.length
            : logs.filter((l) => l.status === "FAILED" || l.status === "SKIPPED").length,
          confirmed: receipts.filter((r) => r.response !== "HELP").length,
          help: receipts.filter((r) => r.response === "HELP").length
        };
      })
    });
  }

  async bind(input: unknown, admin: CurrentAdmin) {
    const body = readObject(input);
    const conferenceId = requiredString(body.conferenceId, "会议");
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 1000)
      throw new BadRequestException("每次可保存 1 至 1000 个服务群");
    const rows = body.items.map(parseBinding);
    const ids = rows.map((r) => r.groupId);
    const attendeeIds = rows.flatMap((r) => (r.attendeeId ? [r.attendeeId] : []));
    if (new Set(ids).size !== rows.length || new Set(attendeeIds).size !== attendeeIds.length)
      throw new BadRequestException("同一批次内客户群或报名嘉宾重复");
    if (attendeeIds.length && !has(admin, "registration:view")) throw new ForbiddenException("请先申请查看报名权限");
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const people = await tx.registrationAttendee.findMany({
            where: {
              id: { in: attendeeIds },
              registration: { conferenceId, status: "CONFIRMED" },
              checkInStatus: { not: "CANCELLED" }
            },
            select: { id: true, name: true }
          });
          if (attendeeIds.length !== people.length) throw new BadRequestException("报名已失效或不属于本会议");
          const names = new Map(people.map((a) => [a.id, a.name]));
          for (const row of rows) {
            const guestName = row.attendeeId ? names.get(row.attendeeId)! : row.guestName;
            const result = await tx.wecomCustomerGroup.updateMany({
              where: {
                id: row.groupId,
                updatedAt: row.updatedAt,
                OR: row.unbind ? [{ conferenceId }] : [{ conferenceId }, { conferenceId: null }],
                ...(!has(admin, "registration:view") ? { guestAttendeeId: null } : {})
              },
              data: {
                conferenceId: row.unbind ? null : conferenceId,
                guestName,
                guestAttendeeId: row.attendeeId,
                guestRoles: row.roles,
                guestForum: row.forum
              }
            });
            if (result.count !== 1) throw new ConflictException("群归属或版本有变，或无权限修改此绑定，请刷新列表核实");
          }
          await tx.auditLog.create({
            data: audit(admin, AuditAction.UPDATE, conferenceId, "更新嘉宾服务群绑定 " + rows.length + " 个")
          });
        },
        { timeout: 30000 }
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        throw new ConflictException("嘉宾已有专属群，请先解绑再更换");
      throw error;
    }
    return ok({ count: rows.length });
  }

  async saveTemplate(input: unknown, admin: CurrentAdmin) {
    const body = readObject(input);
    const id = field(body.id, "模板编号");
    const data = templateInput(body);
    const item = await this.prisma.$transaction(async (tx) => {
      const saved = id
        ? await tx.guestServiceTemplate.update({ where: { id }, data })
        : await tx.guestServiceTemplate.create({ data });
      await tx.auditLog.create({
        data: audit(admin, id ? AuditAction.UPDATE : AuditAction.CREATE, saved.id, "保存嘉宾通知模板")
      });
      return saved;
    });
    return ok(item);
  }

  async removeTemplate(id: string, admin: CurrentAdmin) {
    await this.prisma.$transaction([
      this.prisma.guestServiceTemplate.delete({ where: { id } }),
      this.prisma.auditLog.create({ data: audit(admin, AuditAction.DELETE, id, "删除嘉宾通知模板") })
    ]);
    return ok({ id });
  }

  async preview(input: unknown, admin: CurrentAdmin) {
    const body = readObject(input);
    const plan = await buildPlan(this.prisma, requiredString(body.conferenceId, "会议"), body, admin);
    return ok(previewSummary(plan, admin));
  }

  async create(input: unknown, admin: CurrentAdmin) {
    const body = readObject(input);
    const conferenceId = requiredString(body.conferenceId, "会议");
    const mode = requiredString(body.mode, "创建方式");
    if (!["DRAFT", "NOW", "SCHEDULED"].includes(mode)) throw new BadRequestException("创建方式无效");
    if (mode !== "DRAFT" && !has(admin, "wecom:send")) throw new ForbiddenException("需要企微群发权限");
    const scheduledAt = mode === "SCHEDULED" ? new Date(requiredString(body.scheduledAt, "发送时间")) : null;
    if (scheduledAt && !(scheduledAt.getTime() > Date.now())) throw new BadRequestException("定时时间必须晚于当前时间");
    const plan = await buildPlan(this.prisma, conferenceId, body, admin);
    const key = requiredString(body.previewKey, "预览标识");
    const nonce = key.split(".")[0];
    if (!/^[a-f0-9-]{36}$/.test(nonce) || key !== nonce + "." + previewHash(plan, admin, nonce))
      throw new ConflictException("消息或范围已变，请重新预览");
    const { name, text, linkUrl, linkTitle } = plan.content;
    // The same preview (including double clicks and HTTP retries) can create only one task.
    const id = "gs_" + nonce;
    try {
      await this.prisma.$transaction([
        this.prisma.customerGroupMessageTask.create({
          data: {
            id,
            conferenceId,
            name,
            scheduledAt,
            status: scheduledAt ? "CREATED" : "DRAFT",
            createdById: admin.id,
            targetScope: "SELECTED_GROUPS",
            targetGroupIds: plan.targets.map((t) => t.groupId),
            guestPlan: plan,
            providerSource: "CUSTOMER_GROUP",
            needConfirm: true,
            contentJson: {
              sendMode: "CUSTOMER_GROUP",
              text: { content: text },
              content: text,
              attachments: linkUrl ? [{ msgtype: "link", link: { title: linkTitle, url: linkUrl } }] : []
            }
          }
        }),
        this.prisma.auditLog.create({ data: audit(admin, AuditAction.CREATE, id, "新建嘉宾通知 " + mode) })
      ]);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        throw new ConflictException("本次预览已创建通知，请查看执行记录");
      throw error;
    }
    if (mode === "NOW") return this.messages.createWecomTask(id, admin);
    return ok({ id, status: scheduledAt ? "CREATED" : "DRAFT" });
  }

  async detail(id: string) {
    const task = await this.prisma.customerGroupMessageTask.findUnique({
      where: { id },
      include: { logs: true, receipts: true }
    });
    if (!task?.guestPlan) throw new NotFoundException("通知不存在");
    const plan = task.guestPlan as unknown as GuestPlan;
    const logs = new Map(
      task.logs.map((log) => {
        const groupId = (log.resultJson as Prisma.JsonObject | null)?.groupId;
        return [log.wecomGroupId ?? (typeof groupId === "string" ? groupId : null), log];
      })
    );
    const receipts = new Map(task.receipts.map((r) => [r.attendeeId, r]));
    return ok({
      items: plan.targets.map(({ groupId, groupName, ownerUserId, guestName, text, attendeeId }) => {
        const log = logs.get(groupId);
        const receipt = attendeeId ? receipts.get(attendeeId) : null;
        return {
          groupId,
          groupName,
          ownerUserId,
          guestName,
          text,
          status: log?.status ?? task.status,
          errorReason: log ? log.errorReason : task.errorMessage,
          response: receipt?.response ?? null,
          respondedAt: receipt?.updatedAt ?? null
        };
      })
    });
  }

  async schedule(id: string, input: unknown, admin: CurrentAdmin) {
    const scheduledAt = new Date(requiredString(readObject(input).scheduledAt, "提交时间"));
    if (!(scheduledAt.getTime() > Date.now())) throw new BadRequestException("定时时间必须晚于当前时间");
    const task = await this.prisma.customerGroupMessageTask.findUnique({ where: { id } });
    if (!task?.guestPlan || task.status !== "DRAFT") throw new ConflictException("只有未提交的嘉宾通知草稿可设置时间");
    await checkGuestPlan(this.prisma, task);
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.customerGroupMessageTask.updateMany({
        where: { id, status: "DRAFT", updatedAt: task.updatedAt },
        data: { status: "CREATED", scheduledAt, createdById: admin.id }
      });
      if (!changed.count) throw new ConflictException("草稿已变更，请刷新核对");
      await tx.auditLog.create({ data: audit(admin, AuditAction.UPDATE, id, "嘉宾通知草稿设为定时任务") });
      return ok({ id, scheduledAt });
    });
  }

  async cancel(id: string, admin: CurrentAdmin) {
    return this.prisma.$transaction(async (tx) => {
      const changed = await tx.customerGroupMessageTask.updateMany({
        where: { id, guestPlan: { not: Prisma.DbNull }, status: { in: ["DRAFT", "CREATED"] } },
        data: { status: "CANCELLED", needConfirm: false }
      });
      if (!changed.count) throw new ConflictException("只能取消尚未提交给企微的草稿或定时任务");
      await tx.auditLog.create({ data: audit(admin, AuditAction.UPDATE, id, "取消嘉宾通知") });
      return ok({ id });
    });
  }
}
