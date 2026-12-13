import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { isDeepStrictEqual } from "node:util";
import { requireConferenceGrant } from "../admin/conference-scope";
import type { CurrentAdmin } from "../admin/current-admin";
import { PrismaService } from "../prisma.service";
import { validatePatch, type SlideInput } from "./live-board.validation";

interface BoardRead {
  configVersion: number;
  timingVersion: number;
  notesVersion: number;
  slidesVersion: number;
  pptVisible: boolean;
  slides: Prisma.JsonValue;
  timeVisible: boolean;
  notesVisible: boolean;
  config: Prisma.JsonValue;
  timing: Prisma.JsonValue;
  notes: Prisma.JsonValue;
}

export function rights(admin: CurrentAdmin) {
  const has = (code: string) => admin.permissions?.includes(code) === true;
  const direct = has("*") || has("live-board:direct");
  if (!has("*") && !has("live-board:view")) throw new ForbiddenException("无权查看现场看板");
  return {
    direct, time: direct || has("live-board:time"),
    notes: direct || has("live-board:notes"), ppt: direct || has("live-board:ppt")
  };
}

type Page = { page: number; total: number; basePages: number; speaker: string };
interface SlideContext {
  sid: string | null;
  itemId: string | null;
  enabled: boolean;
  speaker: string;
  basePages: number;
  timeVisible: boolean;
  pptVisible: boolean;
  slidesVersion: number;
  slides: Record<string, Page> | null;
}

function legacyPages(value: unknown) {
  const timing = value as { live?: Record<string, { ppt: Record<string, number> }> } | null;
  return Object.fromEntries(Object.entries(timing?.live ?? {})
    .filter(([, session]) => Object.keys(session.ppt).length)
    .map(([sid, session]) => [sid, session.ppt]));
}

const externalPrefix = "external:";
const externalEntry = (meeting: { id: string; title: string }) => ({
  id: externalPrefix + meeting.id, title: meeting.title
});

export function resolveBoard(key: string, admin: CurrentAdmin) {
  if (!key.startsWith(externalPrefix)) {
    requireConferenceGrant(admin, key);
    return { id: key, external: false };
  }
  const id = key.slice(externalPrefix.length);
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new BadRequestException("外部会议编号无效");
  if (admin.conferenceScopeMode !== "ALL" && !admin.externalBoardIds?.includes(id)) {
    throw new ForbiddenException("无权访问该外部会议");
  }
  return { id, external: true };
}

// A negative sentinel requests the entire section, including a not-yet-initialized null.
function version(value: unknown) {
  if (value === undefined || value === "-1") return -1;
  if (typeof value !== "string" || !/^\d{1,10}$/.test(value) || Number(value) > 2147483647) {
    throw new BadRequestException("看板版本号无效");
  }
  return Number(value);
}

const conflict = () => new ConflictException("看板已更新，请刷新后重试");
const forbidden = () => new ForbiddenException("当前账号无权修改该看板内容或对应岗位已隐藏");

@Injectable()
export class LiveBoardService {
  constructor(private readonly prisma: PrismaService) {}

  async list(admin: CurrentAdmin) {
    rights(admin);
    const all = admin.conferenceScopeMode === "ALL";
    const select = { id: true, title: true } as const;
    const [conferences, external] = await Promise.all([
      this.prisma.conference.findMany({
        where: all ? {} : { id: { in: admin.conferenceIds ?? [] } },
        select, orderBy: [{ startsAt: "desc" }, { id: "asc" }]
      }),
      this.prisma.externalBoardMeeting.findMany({
        where: all ? {} : { id: { in: admin.externalBoardIds ?? [] } },
        select, orderBy: [{ createdAt: "desc" }, { id: "asc" }]
      })
    ]);
    return [...conferences, ...external.map(externalEntry)];
  }

  async createExternal(body: unknown, admin: CurrentAdmin) {
    const grant = rights(admin);
    if (!grant.direct || admin.conferenceScopeMode !== "ALL") {
      throw new ForbiddenException("仅有全部会议权限的导演可新建外部会议");
    }
    if (!body || typeof body !== "object" || Array.isArray(body) || !("title" in body)
      || Object.keys(body).some(k => !["title", "config"].includes(k))) throw new BadRequestException("请填写外部会议名称");
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title || title.length > 160 || /[\x00-\x1f\x7f]/.test(title)) {
      throw new BadRequestException("外部会议名称须为 1 至 160 个字符");
    }
    const data: Prisma.ExternalBoardMeetingCreateInput = { title };
    if ("config" in body && body.config != null) {
      const patch = validatePatch({ area: "config", version: 0, data: body.config }, grant);
      if (patch.area !== "config") throw new BadRequestException("看板配置无效");
      data.config = patch.data;
      data.configVersion = 1;
      data.timeVisible = patch.data.roleVisible[2];
      data.notesVisible = patch.data.roleVisible[3];
      data.pptVisible = patch.data.roleVisible[4] ?? true;
    }
    try {
      // A unique title and a single insert cover concurrent submissions and initial configuration.
      const meeting = await this.prisma.externalBoardMeeting.create({ data, select: { id: true, title: true } });
      return externalEntry(meeting);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new ConflictException("已存在同名外部会议，请选择已有会议");
      }
      throw e;
    }
  }

  async read(key: string, query: Record<string, unknown>, admin: CurrentAdmin) {
    const { id, external } = resolveBoard(key, admin);
    const grant = rights(admin);
    const cv = version(query.configVersion), tv = version(query.timingVersion), nv = version(query.notesVersion);
    const sv = version(query.slidesVersion);
    // A single database snapshot keeps role visibility, versions and payloads consistent.
    // PostgreSQL evaluates only the selected CASE arm, avoiding large JSON reads on unchanged polls.
    const source = external
      ? Prisma.sql`"external_board_meetings" b WHERE b."id"`
      : Prisma.sql`"conferences" c LEFT JOIN "live_boards" b ON b."conferenceId" = c."id" WHERE c."id"`;
    const [board] = await this.prisma.$queryRaw<BoardRead[]>`
      SELECT COALESCE(b."configVersion", 0) AS "configVersion",
             COALESCE(b."timingVersion", 0) AS "timingVersion",
             COALESCE(b."notesVersion", 0) AS "notesVersion",
             COALESCE(b."slidesVersion", 0) AS "slidesVersion",
             COALESCE(b."pptVisible", false) AS "pptVisible",
             COALESCE(b."timeVisible", false) AS "timeVisible",
             COALESCE(b."notesVisible", false) AS "notesVisible",
             CASE WHEN b."configVersion" <> ${cv} THEN b."config" END AS "config",
             CASE WHEN b."slidesVersion" <> ${sv} THEN b."slides" END AS "slides",
             CASE WHEN b."timingVersion" <> ${tv} THEN b."timing" END AS "timing",
             CASE WHEN b."notesVersion" <> ${nv} AND (${grant.direct} OR (${grant.notes} AND b."notesVisible"))
                  THEN b."notes" END AS "notes"
      FROM ${source} = ${id}`;
    if (!board) throw new NotFoundException("会议不存在");
    const permissions = {
      direct: grant.direct,
      time: grant.direct || (grant.time && board.timeVisible),
      ppt: grant.direct || (grant.ppt && board.pptVisible && board.configVersion > 0),
      notes: grant.direct || (grant.notes && board.notesVisible)
    };
    const { configVersion, timingVersion, slidesVersion } = board;
    const notesVersion = permissions.notes ? board.notesVersion : 0;
    return {
      serverTime: Date.now(), permissions, configVersion, timingVersion, notesVersion, slidesVersion,
      ...(sv !== slidesVersion && { slides: board.slides ?? {} }),
      ...(cv !== configVersion && { config: board.config }),
      ...(tv !== timingVersion && { timing: board.timing }),
      ...(nv !== notesVersion && { notes: permissions.notes ? board.notes : null })
    };
  }

  async patch(key: string, body: unknown, admin: CurrentAdmin) {
    const { id, external } = resolveBoard(key, admin);
    const grant = rights(admin);
    const { area, version, data } = validatePatch(body, grant);
    if (area === "slides") return this.saveSlides(id, external, version, data, grant);
    if (area === "timing" && !grant.direct) {
      // Legacy PPT positions remain readable, but may not be edited through the timer.
      const select = { timing: true, timingVersion: true } as const;
      const saved = external
        ? await this.prisma.externalBoardMeeting.findUnique({ where: { id }, select })
        : await this.prisma.liveBoard.findUnique({ where: { conferenceId: id }, select });
      if (saved?.timingVersion === version && !isDeepStrictEqual(legacyPages(saved.timing), legacyPages(data))) {
        throw new ForbiddenException("请使用独立的 PPT 翻页功能");
      }
    }
    const visibility = area === "config"
      ? { timeVisible: data.roleVisible[2], notesVisible: data.roleVisible[3], pptVisible: data.roleVisible[4] ?? true }
      : {};
    if (!external && area === "config" && version === 0) {
      // Only directors can initialize a conference. The primary key serializes first writes.
      try {
        await this.prisma.liveBoard.create({
          data: { conferenceId: id, config: data, configVersion: 1, ...visibility },
          select: { conferenceId: true }
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError) {
          if (e.code === "P2002") throw conflict();
          if (e.code === "P2003") throw new NotFoundException("会议不存在");
        }
        throw e;
      }
    } else {
      // Test the role switch and section version in the UPDATE itself. A simultaneous
      // change in another section cannot overwrite this data or resurrect a hidden role.
      const versionField = `${area}Version`;
      const gate = grant.direct ? {} : area === "notes" ? { notesVisible: true } : { timeVisible: true };
      const match = { [versionField]: version, ...gate };
      const changes = { [area]: data, [versionField]: { increment: 1 }, ...visibility };
      const { count } = external
        ? await this.prisma.externalBoardMeeting.updateMany({
          where: { id, ...match, ...(area === "config" ? {} : { configVersion: { gt: 0 } }) }, data: changes
        })
        : await this.prisma.liveBoard.updateMany({ where: { conferenceId: id, ...match }, data: changes });
      if (!count) {
        const select = { timeVisible: true, notesVisible: true } as const;
        const board = external
          ? await this.prisma.externalBoardMeeting.findUnique({ where: { id }, select })
          : (await this.prisma.conference.findUnique({
            where: { id }, select: { liveBoard: { select } }
          }))?.liveBoard;
        if (external ? !board : board === undefined) throw new NotFoundException("会议不存在");
        if (!grant.direct && !(area === "notes" ? board?.notesVisible : board?.timeVisible)) throw forbidden();
        throw conflict();
      }
    }
    return { version: version + 1, serverTime: Date.now() };
  }

  private async saveSlides(id: string, external: boolean, version: number, data: SlideInput,
    grant: ReturnType<typeof rights>) {
    const source = external
      ? Prisma.sql`"external_board_meetings" b WHERE b."id"`
      : Prisma.sql`"live_boards" b WHERE b."conferenceId"`;
    return this.prisma.$transaction(async tx => {
      // Lock the board before resolving the live selection. Match the client's first-session /
      // first-item fallback if timing is empty or an agenda edit removed the selection.
      // Only scalar item metadata and the compact slides map cross the database connection.
      const [board] = await tx.$queryRaw<SlideContext[]>`
        WITH locked AS (
          SELECT b."config"->'sessions' AS sessions, b."timing", b."slides", b."slidesVersion",
                 b."timeVisible", b."pptVisible"
          FROM ${source} = ${id} FOR UPDATE
        )
        SELECT s.val->>'id' AS sid, i.val->>'id' AS "itemId", (i.val->>'ppt')::boolean AS enabled,
               COALESCE(i.val->>'speaker', '') AS speaker, COALESCE((i.val->>'pages')::integer, 0) AS "basePages",
               l."timeVisible", l."pptVisible", l."slidesVersion", l."slides"
        FROM locked l
        LEFT JOIN LATERAL (
          SELECT val FROM jsonb_array_elements(l.sessions) WITH ORDINALITY AS x(val, ord)
          ORDER BY (val->>'id' = l."timing"->>'sid') DESC NULLS LAST, ord LIMIT 1
        ) s ON true
        LEFT JOIN LATERAL (
          SELECT val FROM jsonb_array_elements(s.val->'items') WITH ORDINALITY AS x(val, ord)
          ORDER BY (val->>'id' = l."timing"->'live'->(s.val->>'id')->>'id') DESC NULLS LAST, ord LIMIT 1
        ) i ON true`;
      if (!board) throw new NotFoundException("看板不存在");
      if (!grant.direct && (!board.pptVisible || !(grant.ppt || grant.time && board.timeVisible))) throw forbidden();
      if (board.slidesVersion !== version || board.sid !== data.sid || board.itemId !== data.itemId) throw conflict();
      if (!board.enabled) throw new BadRequestException("当前环节未启用 PPT");
      const { page, total, itemId } = data;
      const { basePages, speaker } = board;
      const previous = board.slides?.[itemId];
      const currentTotal = previous && previous.basePages === basePages && previous.speaker === speaker
        ? previous.total : basePages;
      if (!grant.ppt && total !== currentTotal) throw new ForbiddenException("计时岗只能翻页，不能修改 PPT 总页数");
      const slides = { ...board.slides, [itemId]: { page, total, basePages, speaker } };
      const changes = { slides, slidesVersion: { increment: 1 } };
      const { count } = external
        ? await tx.externalBoardMeeting.updateMany({ where: { id, slidesVersion: version }, data: changes })
        : await tx.liveBoard.updateMany({ where: { conferenceId: id, slidesVersion: version }, data: changes });
      if (!count) throw conflict();
      return { version: version + 1, serverTime: Date.now() };
    });
  }
}
