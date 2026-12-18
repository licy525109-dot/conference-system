import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { CustomerGroupMessageTask, Prisma, WecomCustomerGroup } from "@prisma/client";
import { createHash } from "node:crypto";
import { CurrentAdmin } from "../../admin/current-admin";
import { PrismaService } from "../../prisma.service";
import { requiredString } from "./wecom-welcome-template.service";

type Body = Record<string, unknown>;
const speechFields = /【分享(?:主题|时间|会场)】/;
export const has = (admin: CurrentAdmin, permission: string) =>
  !!(admin.permissions?.includes("*") || admin.permissions?.includes(permission));

export const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function bindingKey(
  group: Pick<WecomCustomerGroup, "name" | "guestAttendeeId" | "guestName" | "guestRoles" | "guestForum" | "conferenceId">
) {
  return digest([group.conferenceId, group.name, group.guestAttendeeId, group.guestName, group.guestRoles, group.guestForum]);
}

export function field(value: unknown, label: string, max = 100) {
  if (value == null) return "";
  if (typeof value !== "string" || value.trim().length > max) throw new BadRequestException(label + "格式或长度不正确");
  return value.trim();
}

export function strings(value: unknown, label: string, max = 30) {
  if (!Array.isArray(value) || value.length > max) throw new BadRequestException(label + "列表无效");
  return [...new Set(value.map((v) => field(requiredString(v, label), label)))].sort();
}

export function templateInput(body: Body) {
  const linkUrl = field(body.linkUrl, "链接", 2048);
  const linkTitle = field(body.linkTitle, "链接标题");
  if (linkUrl || linkTitle) {
    if (
      !URL.canParse(linkUrl) ||
      !/^https?:\/\//i.test(linkUrl) ||
      !linkTitle ||
      Buffer.byteLength(linkUrl) > 2048 ||
      Buffer.byteLength(linkTitle) > 128
    ) {
      throw new BadRequestException("请填写有效的网页链接和标题，标题最多 128 字节");
    }
  }
  const text = requiredString(body.text, "通知正文");
  if (Buffer.byteLength(text) > 4000) throw new BadRequestException("通知正文最多 4000 字节");
  return {
    name: field(requiredString(body.name, "通知名称"), "通知名称"),
    text,
    roles: strings(body.roles ?? [], "角色"),
    forum: field(body.forum, "分论坛"),
    requireReceipt: body.requireReceipt === true,
    linkUrl,
    linkTitle
  };
}

export const groupFields = {
  id: true,
  name: true,
  conferenceId: true,
  ownerUserId: true,
  ownerName: true,
  chatId: true,
  status: true,
  enabled: true,
  guestRoles: true,
  guestForum: true,
  guestAttendeeId: true,
  guestName: true,
  updatedAt: true
} as const;
type Group = Prisma.WecomCustomerGroupGetPayload<{ select: typeof groupFields }>;
export type GuestTarget = {
  groupId: string;
  groupName: string;
  guestName: string;
  attendeeId: string | null;
  userId: string | null;
  chatId: string;
  ownerUserId: string;
  text: string;
  bindingKey: string;
};
export type GuestPlan = {
  content: ReturnType<typeof templateInput>;
  targets: GuestTarget[];
  requireReceipt: boolean;
};

export function selectGroups(groups: Group[], content: ReturnType<typeof templateInput>, body: Body) {
  const ids = body.groupIds === undefined ? null : new Set(strings(body.groupIds, "指定群", 10000));
  const owner = field(body.ownerUserId, "群主");
  const selected = groups.filter(
    (g) =>
      g.guestRoles.length &&
      (!ids || ids.has(g.id)) &&
      (!owner || g.ownerUserId === owner) &&
      (!content.forum || g.guestForum === content.forum) &&
      (!content.roles.length || g.guestRoles.some((role) => content.roles.includes(role)))
  );
  if (ids && selected.length !== ids.size) throw new ConflictException("部分指定群未绑定该会议或与筛选条件不符，请重新核对");
  if (!selected.length) throw new BadRequestException("未匹配到已设置嘉宾角色的服务群");
  return selected;
}

function render(text: string, values: Record<string, string | null | undefined>, groupName: string) {
  const rendered = text.replace(/【([^【】]+)】/g, (tag, key: string) => {
    // Allow ordinary Chinese bracketed headings, but never send an empty known field.
    if (!Object.hasOwn(values, key)) return tag;
    const value = values[key];
    if (!value) throw new BadRequestException(groupName + " 缺少" + tag + "，请完善资料后再预览");
    return value;
  });
  if (Buffer.byteLength(rendered) > 4000) throw new BadRequestException(groupName + " 展开后的内容超过 4000 字节");
  return rendered;
}

export async function buildPlan(
  prisma: PrismaService,
  conferenceId: string,
  body: Body,
  admin?: CurrentAdmin
): Promise<GuestPlan> {
  const content = templateInput(body);
  const needSpeech = speechFields.test(content.text);
  if (needSpeech && admin && !has(admin, "guest-schedule:view")) throw new ForbiddenException("使用演讲变量需要嘉宾会务查看权限");
  const [conference, groups] = await Promise.all([
    prisma.conference.findUniqueOrThrow({ where: { id: conferenceId }, select: { title: true } }),
    prisma.wecomCustomerGroup.findMany({ where: { conferenceId }, select: groupFields, orderBy: { id: "asc" } })
  ]);
  const selected = selectGroups(groups, content, body);
  const attendeeIds = selected.flatMap((g) => (g.guestAttendeeId ? [g.guestAttendeeId] : []));
  const attendees = await prisma.registrationAttendee.findMany({
    where: { id: { in: attendeeIds }, registration: { conferenceId, status: "CONFIRMED" }, checkInStatus: { not: "CANCELLED" } },
    select: { id: true, name: true, guestProfile: { select: { userId: true } } }
  });
  const byId = new Map(attendees.map((a) => [a.id, a]));
  const speeches = new Map<string, Prisma.JsonObject[]>();
  if (needSpeech) {
    const schedule = await prisma.guestScheduleAssignment.findMany({
      where: { conferenceId, attendeeId: { in: attendeeIds }, archivedAt: null, publishedSnapshotJson: { not: Prisma.DbNull } },
      select: { attendeeId: true, publishedSnapshotJson: true }
    });
    for (const row of schedule) {
      const snapshot = row.publishedSnapshotJson as Prisma.JsonObject | null;
      if (snapshot?.type === "SPEECH") speeches.set(row.attendeeId, [...(speeches.get(row.attendeeId) ?? []), snapshot]);
    }
  }
  const targets = selected.map((g) => {
    if (!g.enabled || !g.chatId || !g.ownerUserId || g.status !== "ACTIVE") {
      throw new BadRequestException(g.name + " 不可用或缺少群主，请同步企微并核实");
    }
    const person = g.guestAttendeeId ? byId.get(g.guestAttendeeId) : undefined;
    if (g.guestAttendeeId && (!person || person.name !== g.guestName)) {
      throw new ConflictException(g.name + " 的报名信息已变更，请重新绑定");
    }
    if (!g.guestName) throw new BadRequestException(g.name + " 缺少嘉宾姓名");
    const userId = person?.guestProfile?.userId ?? null;
    if (content.requireReceipt && !userId) throw new BadRequestException(g.name + " 尚未关联本人账号，无法收取回执");
    const items = speeches.get(g.guestAttendeeId ?? "") ?? [];
    if (needSpeech && items.length !== 1) throw new BadRequestException(g.name + " 需要恰好一条已发布的分享日程");
    const speech = items[0];
    const date = typeof speech?.startsAt === "string" ? new Date(speech.startsAt) : null;
    const values = {
      会议名称: conference.title,
      嘉宾姓名: g.guestName,
      分论坛: g.guestForum,
      角色: g.guestRoles.join("、"),
      负责人: g.ownerName,
      分享主题: typeof speech?.shareTopic === "string" ? speech.shareTopic : null,
      分享会场: typeof speech?.location === "string" ? speech.location : null,
      分享时间:
        date && Number.isFinite(date.valueOf())
          ? date.toLocaleString("zh-CN", {
              timeZone: "Asia/Shanghai",
              month: "long",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false
            })
          : null
    };
    const text = render(content.text, values, g.name);
    return {
      groupId: g.id,
      groupName: g.name,
      guestName: g.guestName,
      attendeeId: g.guestAttendeeId,
      userId: content.requireReceipt ? userId : null,
      ownerUserId: g.ownerUserId,
      chatId: g.chatId,
      text,
      bindingKey: bindingKey(g)
    };
  });
  return { targets, content, requireReceipt: content.requireReceipt };
}

// JSONB may reorder object keys. Compare ordered scalar fields, never raw JSON strings.
export function targetKey(targets: GuestTarget[]) {
  return digest(targets.map((t) => [t.groupId, t.chatId, t.ownerUserId, t.bindingKey, t.text, t.userId, t.attendeeId]));
}

export async function checkGuestPlan(prisma: PrismaService, task: CustomerGroupMessageTask) {
  if (!task.guestPlan) return;
  if (!task.conferenceId) throw new ConflictException("原会议已失效，请取消并重建通知");
  const plan = task.guestPlan as unknown as GuestPlan;
  const fresh = await buildPlan(prisma, task.conferenceId, { ...plan.content, groupIds: plan.targets.map((t) => t.groupId) });
  if (targetKey(fresh.targets) !== targetKey(plan.targets))
    throw new ConflictException("群归属、身份或已发布日程已变更，请重新预览");
}
