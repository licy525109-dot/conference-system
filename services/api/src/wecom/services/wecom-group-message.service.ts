import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { AuditAction, CustomerGroupMessageStatus, CustomerGroupMessageLog, CustomerGroupMessageTask, Prisma } from "@prisma/client";
import { CurrentAdmin } from "../../admin/current-admin";
import { PrismaService } from "../../prisma.service";
import { bindingKey, checkGuestPlan, has } from "./guest-service-plan";
import { WecomClientAdapter, WecomGroupSendRecord } from "../adapters/wecom-client.adapter";
import { formatDateFields, readPage } from "./wecom-customer-group.service";
import { WecomConfigService } from "./wecom-config.service";
import { WecomTokenService } from "./wecom-token.service";
import { jsonObject, requiredString } from "./wecom-welcome-template.service";
import { ok, readObject } from "./wecom-config.service";

@Injectable()
export class WecomGroupMessageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: WecomConfigService,
    private readonly tokenService: WecomTokenService,
    private readonly client: WecomClientAdapter
  ) {}

  async listTasks(query: Record<string, unknown>) {
    const { page, pageSize, skip } = readPage(query);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.customerGroupMessageTask.findMany({ where: {guestPlan: {equals: Prisma.DbNull}}, orderBy: { updatedAt: "desc" }, skip, take: pageSize, include: { logs: true, conference: { select: { title: true } } } }),
      this.prisma.customerGroupMessageTask.count({where:{guestPlan:{equals:Prisma.DbNull}}})
    ]);
    return ok({ items: items.map((item) => formatTask(item)), total, page, pageSize });
  }

  async createTask(input: unknown, admin: CurrentAdmin) {
    const body = readObject(input);
    const sendMode = nullableString(body.sendMode) ?? "CUSTOMER_GROUP";
    if (sendMode !== "CUSTOMER_GROUP") throw new BadRequestException(robotWarning);
    const targetScope = normalizeTargetScope(body.targetScope, body.conferenceId);
    const targetGroupIds = readStringArray(body.targetGroupIds);
    if (targetScope === "SELECTED_GROUPS" && targetGroupIds.length === 0) throw new BadRequestException("请选择至少一个客户群");
    if (targetScope === "CONFERENCE_GROUPS" && !nullableString(body.conferenceId)) throw new BadRequestException("按会议关联群发送时必须选择会议");
    const item = await this.prisma.customerGroupMessageTask.create({
      data: {
        name: requiredString(body.name, "任务名称"),
        conferenceId: nullableString(body.conferenceId),
        contentJson: withSendMode(buildWecomContentJson(body), sendMode),
        targetScope,
        targetGroupIds: targetGroupIds.length ? (targetGroupIds as Prisma.InputJsonArray) : Prisma.JsonNull,
        status: CustomerGroupMessageStatus.DRAFT,
        needConfirm: sendMode === "CUSTOMER_GROUP",
        providerSource: sendMode,
        createdById: admin.id
      }
    });
    await this.writeAudit(admin, AuditAction.CREATE, "CustomerGroupMessageTask", item.id, "Create WeCom group message task");
    return ok(formatTask(item));
  }

  async createWecomTask(id: string, admin: CurrentAdmin) {
    const task = await this.prisma.customerGroupMessageTask.findUnique({ where: { id } });
    if (!task) throw new NotFoundException("群发任务不存在");
    if (task.guestPlan) requireGuestSender(admin);
    const claim = await this.prisma.customerGroupMessageTask.updateMany({
      where: {
        id, updatedAt: task.updatedAt,
        OR: [{ status: "DRAFT" }, { status: "CREATED", scheduledAt: { lte: new Date() } }]
      },
      data: { status: "SENDING" }
    });
    if (claim.count !== 1) throw new ConflictException("任务未到时间、已变更或已提交，请刷新后核对，不能重复发送");

    const logs: DispatchLog[] = [];
    const record = async (rows: DispatchLog[]) => {
      if (!rows.length) return;
      // Persist each accepted batch before issuing the next external request.
      await this.prisma.customerGroupMessageLog.createMany({ data: rows });
      logs.push(...rows);
    };
    let failure: Failure | undefined;
    try {
      if (readTaskSendMode(task) === "GROUP_WEBHOOK") throw new BadRequestException(robotWarning);
      if (task.guestPlan != null) await checkGuestPlan(this.prisma, task);
      const integration = await this.config.ensureDefaultIntegration();
      const { valid, rejected } = await this.resolveTargetGroups(task, integration.id);
      await record(rejected);
      if (!valid.length && !rejected.length) failure = { code: "NO_TARGET_GROUPS", message: "未找到可发送的客户群", skipped: true };
      if (valid.length && !integration.enabled) {
        failure = { code: "WECOM_DISABLED", message: "企微客户群能力未启用", skipped: true };
        await record(valid.map(({ group }) => dispatchLog(task.id, group, failure)));
      } else if (valid.length) {
        let accessToken: string | undefined;
        try {
          accessToken = (await this.tokenService.getConfiguredAccessToken(integration, true)).accessToken;
        } catch {
          failure = { code: "WECOM_TOKEN_ERROR", message: "无法获取企微访问凭证，请核对企微配置" };
          await record(valid.map(({ group }) => dispatchLog(task.id, group, failure)));
        }
        if (accessToken) {
          for (const batch of groupBatches(valid)) {
            // Token acquisition and previous personalized batches can take time.
            // Fence each individual send against a newly changed group binding.
            const pending = task.guestPlan ? await this.recheckBindings(task.id, batch) : { ready: batch, stale: [] };
            await record(pending.stale);
            if (pending.ready.length) await record(await this.submitBatch(task, pending.ready, accessToken));
          }
        }
      }
    } catch (error) {
      // Never requeue an ambiguous request. It may already have reached WeCom.
      failure = { code: "DISPATCH_ERROR", message: error instanceof BadRequestException || error instanceof ConflictException ? error.message : "任务中断，请在企微核对已创建的任务，勿重复发送" };
    }
    const accepted = logs.filter((row) => row.status === "WAITING_CONFIRM");
    const msgIds = [...new Set(accepted.map((row) => row.providerMessageId!))];
    const firstError = logs.find((row) => row.status === "FAILED");
    const errorCode = firstError?.resultJson.errorCode ?? failure?.code ?? null;
    const errorMessage = firstError?.errorReason ?? failure?.message ?? null;
    const status = accepted.length
      ? errorCode ? "PARTIAL_FAILED" : "WAITING_CONFIRM"
      : !firstError && failure?.skipped ? "SKIPPED" : "FAILED";
    const summary = { msgIds, acceptedCount: accepted.length, groupCount: logs.length, failedCount: logs.length - accepted.length };
    const updated = await this.prisma.customerGroupMessageTask.update({
      where: { id },
      data: {
        status, errorCode, errorMessage, needConfirm: accepted.length > 0,
        wecomTaskId: msgIds[0] ?? null, wecomMsgId: msgIds[0] ?? null,
        externalResultJson: summary, providerSource: readTaskSendMode(task) === "GROUP_WEBHOOK" ? "GROUP_WEBHOOK" : "WECOM_API"
      }
    });
    await this.writeAudit(admin, AuditAction.SYSTEM, "CustomerGroupMessageTask", id, "Submit WeCom group message task", { ...summary, status });
    const message = accepted.length
      ? `已提交 ${accepted.length} 个群，请各群主在企微核对并确认。${errorMessage ? "部分群未提交：" + errorMessage : ""}`
      : errorMessage || "未创建企微群发任务";
    return ok({
      task: formatTask(updated),
      result: { created: accepted.length > 0, status, message, reason: errorMessage, msgId: msgIds[0], ...summary }
    });
  }

  private async recheckBindings(taskId: string, batch: Target[]) {
    const groups = await this.prisma.wecomCustomerGroup.findMany({
      where: { id: { in: batch.map(({ group }) => group.id) } },
      select: groupSelect
    });
    const byId = new Map(groups.map((group) => [group.id, group]));
    const ready: Target[] = [];
    const stale: DispatchLog[] = [];
    for (const target of batch) {
      const group = byId.get(target.group.id);
      if (group && group.enabled && group.status === "ACTIVE" && group.integrationId === target.group.integrationId &&
          group.chatId === target.group.chatId && group.ownerUserId === target.group.ownerUserId && bindingKey(group) === target.binding) {
        ready.push(target);
      } else {
        stale.push(dispatchLog(taskId, group, { code: "BINDING_CHANGED", message: "提交期间群绑定发生变化，请重新预览" }, undefined, target.group.id));
      }
    }
    return { ready, stale };
  }

  private async submitBatch(task: CustomerGroupMessageTask, batch: Target[], accessToken: string) {
    const content = isRecord(task.contentJson) ? task.contentJson : {};
    const text = batch[0].text;
    try {
      const result = await this.client.createCustomerGroupMessageTask(accessToken, {
        groups: batch.map(({ group }) => ({ chatId: group.chatId!, ownerUserId: group.ownerUserId })),
        contentJson: text ? { ...content, text: { content: text }, content: text } : content
      });
      if (!result.ok || !result.msgId?.trim()) {
        const failure = result.ok
          ? { code: "NO_MSGID", message: "企微未返回任务编号，请人工核实，不要重复发送" }
          : { code: String(result.errcode ?? "WECOM_API_ERROR"), message: result.errmsg || "企微返回失败" };
        return batch.map(({ group }) => dispatchLog(task.id, group, failure));
      }
      const failList = result.raw.fail_list ?? [];
      const failed = new Set(Array.isArray(failList) ? failList.map((item) => isRecord(item) ? item.chat_id : item) : []);
      const requested = new Set(batch.map(({ group }) => group.chatId));
      const unknownFailures = !Array.isArray(failList) || [...failed].some((chatId) => typeof chatId !== "string" || !requested.has(chatId));
      return batch.map(({ group }) => {
        const failure = failed.has(group.chatId)
          ? { code: "FAIL_LIST", message: "企微未接受该群，请核对群主、群状态和消息额度" }
          : unknownFailures ? { code: "UNKNOWN_FAIL_LIST", message: "无法匹配企微失败名单，请人工核实" } : undefined;
        return dispatchLog(task.id, group, failure, result.msgId);
      });
    } catch (error) {
      const failure = { code: "WECOM_API_ERROR", message: error instanceof BadRequestException ? error.message : "企微任务提交异常，请人工核实" };
      return batch.map(({ group }) => dispatchLog(task.id, group, failure));
    }
  }

  private async resolveTargetGroups(task: CustomerGroupMessageTask, integrationId: string) {
    const ids = [...new Set(readStringArray(task.targetGroupIds))];
    const selected = task.targetScope === "SELECTED_GROUPS";
    if (!selected && !["CONFERENCE_GROUPS", "ALL_GROUPS"].includes(task.targetScope)) throw new BadRequestException("群发范围无效");
    if ((task.targetScope === "CONFERENCE_GROUPS" || task.guestPlan) && !task.conferenceId) throw new BadRequestException("任务关联会议缺失");
    const plan = new Map<string, Record<string, unknown>>();
    if (task.guestPlan != null) {
      if (!selected || !isRecord(task.guestPlan) || !Array.isArray(task.guestPlan.targets)) throw new BadRequestException("嘉宾服务任务快照无效");
      for (const target of task.guestPlan.targets) {
        if (!isRecord(target) || typeof target.groupId !== "string" || plan.has(target.groupId)) throw new BadRequestException("嘉宾服务群重复或缺失");
        plan.set(target.groupId, target);
      }
      if (!ids.length || plan.size !== ids.length || ids.some((id) => !plan.has(id))) throw new BadRequestException("嘉宾服务群名单已变更，请重新预览");
    }
    const groups = await this.prisma.wecomCustomerGroup.findMany({
      where: selected ? { id: { in: ids } } : { integrationId, ...(task.conferenceId ? { conferenceId: task.conferenceId } : {}) },
      select: groupSelect
    });
    const byId = new Map(groups.map((group) => [group.id, group]));
    const rejected: DispatchLog[] = [];
    const valid: Target[] = [];
    const seen = new Set<string>();
    for (const id of selected ? ids : [...byId.keys()]) {
      const group = byId.get(id);
      const target = plan.get(id);
      const text = nullableString(target?.text);
      let reason: string | null = null;
      if (!group) reason = "客户群不存在或已删除";
      else if (group.integrationId !== integrationId || (task.conferenceId && group.conferenceId !== task.conferenceId)) reason = "群所属会议或企微配置不匹配";
      else if (!group.enabled || group.status !== "ACTIVE") reason = "群已禁用或状态异常，请重新同步";
      else if (!group.ownerUserId?.trim() || !group.chatId?.trim()) reason = "群主或群标识缺失";
      else if (target && (!text || target.chatId !== group.chatId || target.ownerUserId !== group.ownerUserId ||
        target.attendeeId !== group.guestAttendeeId || target.bindingKey !== bindingKey(group))) reason = "群绑定、群主或话术已变更，请重新预览";
      else if (seen.has(group.chatId)) reason = "重复的企微群标识，已跳过";
      if (!group || reason) {
        rejected.push(dispatchLog(task.id, group, { code: "INVALID_GROUP", message: reason || "群不可用" }, undefined, id));
        continue;
      }
      seen.add(group.chatId!);
      valid.push({ group, text, binding: nullableString(target?.bindingKey) });
    }
    return { valid, rejected };
  }

  async sendTestToGroups(input: unknown, admin: CurrentAdmin) {
    const body = readObject(input);
    const targetGroupIds = readStringArray(body.targetGroupIds);
    if (targetGroupIds.length === 0) throw new BadRequestException("请选择测试客户群");
    const created = await this.createTask(
      {
        name: requiredString(body.name, "任务名称"),
        sendMode: nullableString(body.sendMode) ?? "CUSTOMER_GROUP",
        targetScope: "SELECTED_GROUPS",
        targetGroupIds,
        contentJson: buildWecomContentJson(body)
      },
      admin
    );
    return this.createWecomTask(String(created.data.id), admin);
  }

  async refreshResult(id: string, admin: CurrentAdmin | null) {
    const task = await this.prisma.customerGroupMessageTask.findUnique({ where: { id }, include: { logs: true } });
    if (!task) throw new NotFoundException("群发任务不存在");
    if (task.guestPlan && admin) requireGuestSender(admin);
    const batches = new Map<string, { msgId: string; owner: string; logs: CustomerGroupMessageLog[] }>();
    if (task.status === "WAITING_CONFIRM" || task.status === "PARTIAL_FAILED") {
      for (const log of task.logs) {
        if (log.status !== "WAITING_CONFIRM" || !log.providerMessageId || !log.ownerUserId) continue;
        const key = JSON.stringify([log.providerMessageId, log.ownerUserId]);
        const batch = batches.get(key) ?? { msgId: log.providerMessageId, owner: log.ownerUserId, logs: [] as CustomerGroupMessageLog[] };
        batch.logs.push(log);
        batches.set(key, batch);
      }
    }
    if (!batches.size) return ok({ task: formatTask(task), logs: task.logs.map(formatDateFields), message: "暂无待核对的企微群发记录" });
    const integration = await this.config.ensureDefaultIntegration();
    if (!integration.enabled) throw new BadRequestException("企微客户群能力未启用");
    const { accessToken } = await this.tokenService.getConfiguredAccessToken(integration, true);
    const changes = new Map<string, { ids: string[]; data: { status: string; sentAt: Date | null; errorReason: string | null } }>();
    for (const { msgId, owner, logs } of batches.values()) {
      const records = new Map<string, WecomGroupSendRecord>();
      let unavailable = false;
      try {
        for (const row of await this.client.getGroupMessageSendResult(accessToken, msgId, owner)) {
          if (!row.chat_id || (row.userid && row.userid !== owner)) continue;
          if (records.get(row.chat_id)?.status !== 1) records.set(row.chat_id, row);
        }
      } catch {
        unavailable = true;
      }
      for (const log of logs) {
        const chatId = isRecord(log.resultJson) ? nullableString(log.resultJson.chatId) : null;
        const record = chatId ? records.get(chatId) : undefined;
        const data = deliveryStatus(record, unavailable);
        const key = JSON.stringify(data);
        const change = changes.get(key) ?? { ids: [] as string[], data };
        change.ids.push(log.id);
        changes.set(key, change);
      }
    }
    // Only pending logs may advance. Serialize aggregation against concurrent refreshes.
    const updated = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.customerGroupMessageTask.updateMany({
        where: { id, status: task.status, updatedAt: task.updatedAt },
        data: { updatedAt: new Date() }
      });
      if (claim.count !== 1) throw new ConflictException("任务已更新，请刷新后核对");
      for (const change of changes.values()) {
        await tx.customerGroupMessageLog.updateMany({ where: { taskId: id, status: "WAITING_CONFIRM", id: { in: change.ids } }, data: change.data });
      }
      const logs = await tx.customerGroupMessageLog.findMany({ where: { taskId: id } });
      const sent = logs.filter((log) => log.status === "SENT");
      const pending = logs.filter((log) => log.status === "WAITING_CONFIRM");
      const failed = logs.filter((log) => log.status === "FAILED" || log.status === "SKIPPED");
      const interrupted = task.errorCode === "DISPATCH_ERROR";
      const status = failed.length || interrupted ? sent.length || pending.length ? "PARTIAL_FAILED" : "FAILED"
        : sent.length === logs.length ? "SENT" : "WAITING_CONFIRM";
      const latest = sent.reduce<Date | null>((last, row) => row.sentAt && (!last || row.sentAt > last) ? row.sentAt : last, null);
      const item = await tx.customerGroupMessageTask.update({
        where: { id },
        data: {
          status, needConfirm: pending.length > 0, sentAt: status === "SENT" ? latest : null,
          errorCode: failed.length ? task.errorCode || "DELIVERY_FAILED" : task.errorCode,
          errorMessage: failed[0]?.errorReason || task.errorMessage
        }
      });
      return { item, logs, sent: sent.length, pending: pending.length, failed: failed.length };
    }, { timeout: 20000 });
    if (admin) await this.writeAudit(admin, AuditAction.SYSTEM, "CustomerGroupMessageTask", id, "Refresh WeCom group message result", { status: updated.item.status });
    return ok({
      task: formatTask({ ...updated.item, logs: updated.logs }), logs: updated.logs.map(formatDateFields),
      message: `企微已发送 ${updated.sent} 群，待核实 ${updated.pending} 群，未成功 ${updated.failed} 群`
    });
  }

  async logs(query: Record<string, unknown>) {
    const { page, pageSize, skip } = readPage(query);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.customerGroupMessageLog.findMany({ where: {task:{guestPlan: {equals: Prisma.DbNull}}}, orderBy: { createdAt: "desc" }, skip, take: pageSize, include: { task: { select: { name: true, status: true } }, wecomGroup: { select: { name: true, chatId: true } } } }),
      this.prisma.customerGroupMessageLog.count({where:{task:{guestPlan:{equals:Prisma.DbNull}}}})
    ]);
    return ok({ items: items.map((item) => ({ ...formatDateFields(item), taskName: item.task.name, taskStatus: item.task.status, groupName: item.wecomGroup?.name ?? null, chatId: item.wecomGroup?.chatId ?? null })), total, page, pageSize });
  }

  private async writeAudit(admin: CurrentAdmin, action: AuditAction, entityType: string, entityId: string | null, summary: string, metadata?: unknown) {
    await this.prisma.auditLog.create({
      data: { adminUserId: admin.id, action, entityType, entityId, summary, metadataJson: (metadata ?? {}) as Prisma.InputJsonValue }
    });
  }
}

function requireGuestSender(admin: CurrentAdmin) {
  if (!["conference:view", "wecom:view", "wecom:send"].every(code => has(admin, code))) {
    throw new ForbiddenException("没有本次嘉宾通知的发送权限");
  }
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim()) : [];
}

function normalizeTargetScope(value: unknown, conferenceId: unknown): string {
  const scope = typeof value === "string" && value.trim() ? value.trim().toUpperCase() : conferenceId ? "CONFERENCE_GROUPS" : "SELECTED_GROUPS";
  if (["ALL_GROUPS", "SELECTED_GROUPS", "CONFERENCE_GROUPS"].includes(scope)) return scope;
  throw new BadRequestException("发送范围必须是 ALL_GROUPS / SELECTED_GROUPS / CONFERENCE_GROUPS");
}

function buildWecomContentJson(body: Record<string, unknown>): Prisma.InputJsonObject {
  if (isRecord(body.contentJson) && !hasStructuredMessageFields(body)) return jsonObject(body.contentJson);
  const messageType = (nullableString(body.messageType) ?? "TEXT").toUpperCase();
  const content = nullableString(body.textContent) ?? nullableString(body.content) ?? "";
  const attachments: Array<Record<string, unknown>> = [];
  if (messageType === "IMAGE") {
    const url = requiredString(body.imageUrl ?? body.materialUrl, "图片素材");
    attachments.push({ msgtype: "image", image: { pic_url: url } });
  } else if (messageType === "FILE") {
    const url = requiredString(body.fileUrl ?? body.materialUrl, "文件素材");
    attachments.push({ msgtype: "file", file: { file_url: url, title: nullableString(body.fileName) ?? "会务资料" } });
  } else if (messageType === "LINK") {
    attachments.push({
      msgtype: "link",
      link: {
        title: requiredString(body.linkTitle, "链接标题"),
        desc: nullableString(body.linkDescription) ?? "",
        url: requiredString(body.linkUrl, "链接 URL"),
        picurl: nullableString(body.coverUrl) ?? nullableString(body.materialUrl) ?? undefined
      }
    });
  } else if (messageType === "MINIPROGRAM") {
    attachments.push({
      msgtype: "miniprogram",
      miniprogram: {
        title: requiredString(body.linkTitle, "小程序标题"),
        appid: requiredString(body.appid, "小程序 appid"),
        page: requiredString(body.pagePath, "小程序页面路径"),
        pic_media_id: nullableString(body.mediaId) ?? undefined
      }
    });
  } else if (messageType !== "TEXT") {
    throw new BadRequestException("消息类型只支持文字 / 图片 / 文件 / 链接 / 小程序");
  }
  const text = content || (messageType === "TEXT" ? requiredString(body.textContent ?? body.content, "正文内容") : `${messageType} 消息，请在企业微信中确认后发送。`);
  return {
    msgtype: messageType.toLowerCase(),
    text: { content: text },
    content: text,
    attachments: attachments as Prisma.InputJsonArray,
    allowMemberModifyRange: readOptionalBoolean(body.allowMemberModifyRange) ?? false,
    remark: nullableString(body.remark)
  };
}

function withSendMode(contentJson: Prisma.InputJsonObject, sendMode: string): Prisma.InputJsonObject {
  return { ...contentJson, sendMode };
}

function readTaskSendMode(task: { providerSource?: string | null; contentJson: Prisma.JsonValue }): "CUSTOMER_GROUP" | "GROUP_WEBHOOK" {
  if (task.providerSource === "GROUP_WEBHOOK") return "GROUP_WEBHOOK";
  if (isRecord(task.contentJson) && task.contentJson.sendMode === "GROUP_WEBHOOK") return "GROUP_WEBHOOK";
  return "CUSTOMER_GROUP";
}

const robotWarning = "单个机器人 Webhook 无法验证所选客户群，请改用企微官方客户群群发任务";
const groupSelect = {
  id: true, name: true, integrationId: true, conferenceId: true, enabled: true, status: true,
  chatId: true, ownerUserId: true, guestAttendeeId: true, guestRoles: true, guestName: true, guestForum: true
} as const;
type Group = Prisma.WecomCustomerGroupGetPayload<{ select: typeof groupSelect }>;
type Target = { group: Group; text: string | null; binding: string | null };
type Failure = { code: string; message: string; skipped?: boolean };
type DispatchLog = ReturnType<typeof dispatchLog>;

function dispatchLog(taskId: string, group: Group | undefined, failure?: Failure, msgId?: string, missingGroupId?: string) {
  return {
    taskId,
    wecomGroupId: group?.id ?? null,
    ownerUserId: group?.ownerUserId ?? null,
    providerMessageId: msgId ?? null,
    status: failure ? failure.skipped ? "SKIPPED" : "FAILED" : "WAITING_CONFIRM",
    errorReason: failure?.message ?? null,
    resultJson: {
      groupId: group?.id ?? missingGroupId ?? null, chatId: group?.chatId ?? null,
      groupName: group?.name ?? null, errorCode: failure?.code ?? null
    }
  };
}

function* groupBatches(targets: Target[]) {
  const buckets = new Map<string, Target[]>();
  for (const target of targets) {
    const key = JSON.stringify([target.group.ownerUserId, target.text]);
    const bucket = buckets.get(key) ?? [];
    bucket.push(target);
    buckets.set(key, bucket);
  }
  for (const bucket of buckets.values()) {
    for (let i = 0; i < bucket.length; i += 2000) yield bucket.slice(i, i + 2000);
  }
}

function deliveryStatus(record: WecomGroupSendRecord | undefined, unavailable: boolean) {
  if (record?.status === 1) {
    const time = Number(record.send_time) * 1000;
    return { status: "SENT", sentAt: time > 0 && time < 8.64e15 ? new Date(time) : null, errorReason: null };
  }
  if (record?.status === 2 || record?.status === 3) {
    return { status: "FAILED", sentAt: null, errorReason: record.status === 3 ? "企微群发已达接收上限" : "企微返回发送失败，请核对客户群状态" };
  }
  const reason = unavailable ? "查询企微失败，待核实" : record?.status === 0 ? "群主尚未发送" : "暂无对应群的企微发送记录，待核实";
  return { status: "WAITING_CONFIRM", sentAt: null, errorReason: reason };
}

function hasStructuredMessageFields(body: Record<string, unknown>): boolean {
  return ["messageType", "textContent", "content", "imageUrl", "fileUrl", "linkTitle", "linkUrl", "appid", "pagePath", "materialUrl"].some((key) => Object.prototype.hasOwnProperty.call(body, key));
}

function readOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === "undefined" || value === null || value === "") return undefined;
  if (typeof value === "boolean") return value;
  throw new BadRequestException("Expected boolean");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatTask(item: Record<string, any>) {
  const { guestPlan: _guestPlan, ...publicTask } = item;
  const logs = Array.isArray(item.logs) ? item.logs : [];
  const targetGroupIds = Array.isArray(item.targetGroupIds) ? item.targetGroupIds : [];
  return {
    ...formatDateFields(publicTask),
    id: item.id as string,
    sendMode: readTaskSendMode({ providerSource: item.providerSource, contentJson: item.contentJson ?? {} }),
    conferenceTitle: item.conference?.title ?? null,
    logCount: logs.length,
    targetGroupCount: logs.length || targetGroupIds.length,
    sender: logs.find((log: Record<string, unknown>) => typeof log.ownerUserId === "string" && log.ownerUserId)?.ownerUserId ?? null,
    lastRefreshedAt: item.updatedAt instanceof Date ? item.updatedAt.toISOString() : item.updatedAt ?? null,
    troubleshooting:
      item.status === CustomerGroupMessageStatus.WAITING_CONFIRM
        ? "等待群主或成员在企业微信中确认。若没有收到确认，请检查自建应用客户联系权限、应用可见范围、群是否有效、频控和内容合规。"
        : item.errorMessage || null
  };
}
