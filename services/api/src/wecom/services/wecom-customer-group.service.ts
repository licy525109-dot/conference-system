import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { AuditAction, Prisma } from "@prisma/client";
import { CurrentAdmin } from "../../admin/current-admin";
import { PrismaService } from "../../prisma.service";
import { WecomClientAdapter } from "../adapters/wecom-client.adapter";
import { ok, readObject, readNullableString } from "./wecom-config.service";
import { WecomConfigService } from "./wecom-config.service";
import { WecomTokenService } from "./wecom-token.service";

@Injectable()
export class WecomCustomerGroupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: WecomConfigService,
    private readonly tokenService: WecomTokenService,
    private readonly client: WecomClientAdapter
  ) {}

  async list(query: Record<string, unknown>) {
    const { page, pageSize, skip } = readPage(query);
    const keyword = typeof query.keyword === "string" ? query.keyword.trim() : "";
    const where: Prisma.WecomCustomerGroupWhereInput = keyword ? { name: { contains: keyword, mode: "insensitive" } } : {};
    const [items, total] = await this.prisma.$transaction([
      this.prisma.wecomCustomerGroup.findMany({ where, orderBy: [{ updatedAt: "desc" }, {id:"asc"}], skip, take: pageSize, omit: { guestAttendeeId: true, guestName: true, guestRoles: true, guestForum: true, rawPayload: true }, include: { conference: { select: { title: true } } } }),
      this.prisma.wecomCustomerGroup.count({ where })
    ]);
    return ok({ items: items.map((item) => ({ ...formatDateFields(item), conferenceTitle: item.conference?.title ?? null })), total, page, pageSize });
  }

  async sync(admin: CurrentAdmin) {
    const integration = await this.config.ensureDefaultIntegration();
    if (!integration.enabled) return ok({ synced: 0, skippedReason: "请先启用企微客户群能力" });
    const token = await this.tokenService.getConfiguredAccessToken(integration, true);
    const startedAt = new Date();
    const groups = await this.client.listCustomerGroups(token.accessToken);
    let synced = 0;
    let unavailable = 0;
    for (const group of groups) {
      const chatId = firstString(group, ["chat_id", "chatId"]);
      if (!chatId) continue;
      const detailUnavailable = group.detailUnavailable === true;
      if (detailUnavailable) unavailable += 1;
      const owner = typeof group.owner === "object" && group.owner ? group.owner as Record<string, unknown> : undefined;
      const ownerUserId = firstString(group, ["owner", "owner_userid"]) || firstString(owner, ["userid"]);
      const member = ownerUserId && Array.isArray(group.member_list)
        ? group.member_list.find((row) => row && row.userid === ownerUserId && (row.type == null || row.type === 1))
        : undefined;
      const fields = {
        ownerUserId: ownerUserId || null,
        ownerName: firstString(owner, ["name"]) || firstString(member, ["name"]) || null,
        status: normalizeGroupStatus(group.status),
        syncStatus: detailUnavailable ? "DETAIL_UNAVAILABLE" : "SYNCED",
        lastSyncedAt: new Date(),
        rawPayload: group as Prisma.InputJsonValue
      };
      const name = firstString(group, ["name"]);
      await this.prisma.wecomCustomerGroup.upsert({
        where: { chatId },
        update: { ...fields, name: name || undefined },
        create: { ...fields, integrationId: integration.id, chatId, name: name || chatId }
      });
      synced += 1;
    }
    // A group outside the current visibility scope is not necessarily dissolved.
    // Keep its binding, but require a successful sync before sending to it again.
    await this.prisma.wecomCustomerGroup.updateMany({
      where: { integrationId: integration.id, lastSyncedAt: { lt: startedAt }, syncStatus: { in: ["SYNCED", "DETAIL_UNAVAILABLE"] } },
      data: { syncStatus: "NOT_VISIBLE", status: "UNKNOWN" }
    });
    await this.prisma.wecomIntegration.update({ where: { id: integration.id }, data: { lastGroupSyncedAt: new Date() } });
    await this.writeAudit(admin, AuditAction.SYSTEM, "WecomCustomerGroup", null, "Sync WeCom customer groups", { synced, unavailable, effectiveAuthMode: this.tokenService.getEffectiveMode(integration) });
    return ok({ synced, unavailable, effectiveAuthMode: this.tokenService.getEffectiveMode(integration) });
  }

  async bindConference(id: string, input: unknown, admin: CurrentAdmin) {
    const body = readObject(input);
    const conferenceId = readNullableString(body.conferenceId);
    if (conferenceId) {
      const conference = await this.prisma.conference.findUnique({ where: { id: conferenceId }, select: { id: true } });
      if (!conference) throw new BadRequestException("会议不存在");
    }
    const current = await this.prisma.wecomCustomerGroup.findUnique({ where: { id }, select: { conferenceId: true } });
    if (!current) throw new NotFoundException("客户群不存在");
    const group = await this.prisma.wecomCustomerGroup.update({
      where: { id, conferenceId: current.conferenceId },
      omit: { guestAttendeeId: true, guestName: true, guestRoles: true, guestForum: true, rawPayload: true },
      data: {
        conferenceId,
        ...(current.conferenceId !== conferenceId ? { guestName: null, guestAttendeeId: null, guestRoles: [], guestForum: null } : {}),
        ...(typeof body.groupQrUrl !== "undefined" ? { groupQrUrl: readNullableString(body.groupQrUrl) } : {}),
        ...(typeof body.joinLink !== "undefined" ? { joinLink: readNullableString(body.joinLink) } : {})
      }
    }).catch(() => null);
    if (!group) throw new NotFoundException("客户群不存在");
    await this.writeAudit(admin, AuditAction.UPDATE, "WecomCustomerGroup", id, "Bind WeCom customer group to conference", { conferenceId });
    return ok(formatDateFields(group));
  }

  private async writeAudit(admin: CurrentAdmin, action: AuditAction, entityType: string, entityId: string | null, summary: string, metadata?: unknown) {
    await this.prisma.auditLog.create({
      data: { adminUserId: admin.id, action, entityType, entityId, summary, metadataJson: (metadata ?? {}) as Prisma.InputJsonValue }
    });
  }
}

export function readPage(query: Record<string, unknown>) {
  const page = Math.max(1, Number(query.page ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20));
  return { page, pageSize, skip: (page - 1) * pageSize };
}

export function formatDateFields<T extends Record<string, unknown>>(item: T): T {
  return Object.fromEntries(Object.entries(item).map(([key, value]) => [key, value instanceof Date ? value.toISOString() : value])) as T;
}

function firstString(record: Record<string, unknown> | undefined, keys: string[]): string {
  if (!record) return "";
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return "";
}

function normalizeGroupStatus(status: unknown): string {
  // The numeric status describes owner handover, not dissolution of the group.
  if (status === 0 || status === "0" || status === 3 || status === "3" || status === "ACTIVE") return "ACTIVE";
  if (status === 1 || status === "1" || status === 2 || status === "2") return "TRANSFERRING";
  if (status === "DISMISSED") return "DISMISSED";
  return "UNKNOWN";
}
