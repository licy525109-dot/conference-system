import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { SUPER_ADMIN_ROLE_CODE } from "../admin/admin-permissions";
import type { PrismaService } from "../prisma.service";

type Position = { seq: number; page: number; total: number; deck: string };
type Owner = { keyHash: string; tokenHash: string; boardKey: string; adminUserId: string };
type Frame = Owner & Position & { image: string; frameId: string; expires: number; configVersion: number; revision: number };
type Publication = {
  frame: Frame; sid: string; itemId: string; version: number; until: number;
  selectedSid: string | null; selectedItem: string | null; allowed: boolean[];
};
type Eligibility = {
  configVersion: number; slidesVersion: number; selectedSid: string | null; selectedItem: string | null;
  done: boolean; seq: number;
};
type Agenda = {
  sid: string; itemId: string; enabled: boolean; speaker: string; basePages: number;
  roleVisible: boolean[]; frameRoles: boolean[] | null; legacyPage: number | null;
  report: { page: number; total: number; speaker: string; basePages: number } | null;
};
const stale = () => new ConflictException("画面已变更，请重新确认放映状态");
const samePage = (a: Position, b: Position) => a.page === b.page && a.total === b.total && a.deck === b.deck;
const validId = (s: unknown) => typeof s === "string" && (s === "" || /^[a-f0-9]{32}$/.test(s));
export function checkFrameId(id: unknown): asserts id is string {
  if (!validId(id)) throw new BadRequestException("画面编号无效");
}

// Only accept bounded 8-bit baseline/progressive JPEGs, not arbitrary data URLs or remote links.
function validJpeg(data: string) {
  if (data.length > 350000 || !data.startsWith("data:image/jpeg;base64,")) return false;
  const encoded = data.slice(23);
  if (encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return false;
  const b = Buffer.from(encoded, "base64");
  if (b.length < 24 || b.readUInt16BE(0) !== 0xffd8 || b.readUInt16BE(b.length - 2) !== 0xffd9) return false;
  let sizeFound = false;
  for (let p = 2; p + 4 < b.length;) {
    if (b[p++] !== 0xff) return false;
    while (b[p] === 0xff) p++;
    if (p + 3 >= b.length) return false;
    const marker = b[p++], len = b.readUInt16BE(p);
    if (len < 2 || p + len >= b.length - 2) return false;
    if (marker === 0xda) return sizeFound && len >= 8;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4) {
      if (sizeFound || (marker !== 0xc0 && marker !== 0xc2) || len < 11 || b[p + 2] !== 8) return false;
      const h = b.readUInt16BE(p + 3), w = b.readUInt16BE(p + 5);
      if (!h || !w || h > 1600 || w > 1600) return false;
      sizeFound = true;
    }
    p += len;
  }
  return false;
}

function source(boardKey: string) {
  const external = boardKey.startsWith("external:");
  const id = external ? boardKey.slice("external:".length) : boardKey;
  return {
    table: external ? Prisma.sql`"external_board_meetings" b WHERE b."id" = ${id}`
      : Prisma.sql`"live_boards" b WHERE b."conferenceId" = ${id}`,
    scope: external ? Prisma.sql`"admin_external_board_grants" g WHERE g."externalBoardId" = ${id}`
      : Prisma.sql`"admin_conference_grants" g WHERE g."conferenceId" = ${id}`
  };
}

// No persistence or public object URL. If a process restarts, only page numbers survive.
// The WPS client refreshes a still image every 20 s. Publication additionally needs a
// short, independently renewed lease from the signed-in playback desk.
export class WpsFrames {
  private readonly frames = new Map<string, Frame>();
  private readonly live = new Map<string, Publication>();
  private readonly cursors = new Map<string, { seq: number; at: number; stopped: boolean }>();
  constructor(private readonly prisma: PrismaService) {}

  private drop(frame: Frame) {
    if (this.frames.get(frame.tokenHash) === frame) this.frames.delete(frame.tokenHash);
    if (this.live.get(frame.boardKey)?.frame === frame) this.live.delete(frame.boardKey);
  }

  purge(now = Date.now()) {
    for (const frame of this.frames.values()) if (frame.expires <= now) this.drop(frame);
    for (const [key, entry] of this.live) if (entry.until <= now) this.live.delete(key);
    for (const [hash, cursor] of this.cursors) if (cursor.at <= now - 15000) this.cursors.delete(hash);
  }

  forget(boardKey: string, adminUserId: string, keyHash?: string) {
    for (const frame of this.frames.values()) {
      if (frame.boardKey === boardKey && frame.adminUserId === adminUserId && (!keyHash || frame.keyHash === keyHash)) {
        this.drop(frame);
        this.cursors.delete(frame.tokenHash);
      }
    }
  }

  page(hash: string, pos: Position) {
    const prev = this.cursors.get(hash);
    if (prev && pos.seq < prev.seq) return;
    const current = this.frames.get(hash);
    if (current && (!samePage(current, pos) || !prev || Date.now() - prev.at >= 15000)) this.drop(current);
    this.cursors.delete(hash);
    this.cursors.set(hash, { seq: pos.seq, at: Date.now(), stopped: prev?.seq === pos.seq && prev.stopped });
    if (this.cursors.size > 512) this.cursors.delete(this.cursors.keys().next().value!);
  }

  // Recheck the original publisher as well as the viewing account. A paired sender
  // cannot keep sharing after its staff account, grant or PPT role is revoked.
  private async eligible(owner: Owner, pos: Position) {
    const { table, scope } = source(owner.boardKey);
    const [row] = await this.prisma.$queryRaw<Eligibility[]>`
      SELECT b."configVersion", b."slidesVersion", b.timing->>'sid' AS "selectedSid",
             b.timing->'live'->(b.timing->>'sid')->>'id' AS "selectedItem",
             (b.timing->'live'->(b.timing->>'sid')->>'done')::boolean AS done,
             (SELECT w.seq FROM "wps_relays" w WHERE w."tokenHash" = ${owner.tokenHash}
              AND w."boardKey" = ${owner.boardKey} AND w."keyHash" = ${owner.keyHash}
              AND w."adminUserId" = ${owner.adminUserId} AND w."expiresAt" > (NOW() AT TIME ZONE 'UTC')
              AND w."heartbeatAt" > (NOW() AT TIME ZONE 'UTC') - interval '15 seconds'
              AND w.page = ${pos.page} AND w.total = ${pos.total} AND w.deck = ${pos.deck}) AS seq
      FROM ${table} AND b."pptVisible" AND b."configVersion" > 0 AND EXISTS (
        SELECT 1 FROM "admin_users" u
        JOIN "admin_user_roles" ur ON ur."adminUserId" = u.id
        JOIN "roles" r ON r.id = ur."roleId" AND r.enabled
        LEFT JOIN "role_permissions" rp ON rp."roleId" = r.id
        LEFT JOIN "permissions" p ON p.id = rp."permissionId"
        WHERE u.id = ${owner.adminUserId} AND u.enabled AND (u."conferenceScopeMode" = 'ALL'
              OR EXISTS (SELECT 1 FROM ${scope} AND g."adminUserId" = u.id))
        HAVING bool_or(r.code = ${SUPER_ADMIN_ROLE_CODE}) OR
               (bool_or(p.code = 'live-board:view') AND bool_or(p.code IN ('live-board:direct','live-board:ppt')))
      )`;
    return row?.seq ? row : undefined;
  }

  // Only initial sharing and changes of page read the agenda. No portrait blobs
  // or notes leave the database, even when a board contains a large theme.
  private async agenda(frame: Frame, version: number) {
    const { table } = source(frame.boardKey);
    const [row] = await this.prisma.$queryRaw<Agenda[]>`
      WITH board AS (
        SELECT b.config->'sessions' AS sessions, b.config->'frameRoles' AS "frameRoles",
               b.config->'roleVisible' AS "roleVisible", b.timing, b.slides
        FROM ${table} AND b."configVersion" = ${frame.configVersion} AND b."slidesVersion" = ${version}
      )
      SELECT s.val->>'id' AS sid, i.val->>'id' AS "itemId", (i.val->>'ppt')::boolean AS enabled,
             COALESCE(i.val->>'speaker','') AS speaker, COALESCE((i.val->>'pages')::integer,0) AS "basePages",
             a."frameRoles", a."roleVisible", a.slides->(i.val->>'id') AS report,
             (a.timing->'live'->(s.val->>'id')->'ppt'->>(i.val->>'id'))::integer AS "legacyPage"
      FROM board a CROSS JOIN LATERAL (
        SELECT val FROM jsonb_array_elements(a.sessions) WITH ORDINALITY AS x(val,ord)
        ORDER BY (val->>'id' = a.timing->>'sid') DESC NULLS LAST, ord LIMIT 1
      ) s CROSS JOIN LATERAL (
        SELECT val FROM jsonb_array_elements(s.val->'items') WITH ORDINALITY AS x(val,ord)
        ORDER BY (val->>'id' = a.timing->'live'->(s.val->>'id')->>'id') DESC NULLS LAST, ord LIMIT 1
      ) i`;
    return row;
  }

  async upload(hash: string, pos: Position, image: unknown) {
    if (typeof image !== "string" || (image && !pos.page)) throw new BadRequestException("请检查画面字段");
    const owner = await this.prisma.wpsRelay.findFirst({
      where: { tokenHash: hash, expiresAt: { gt: new Date() }, ...pos },
      select: { boardKey: true, adminUserId: true, keyHash: true }
    });
    if (!owner) throw new ForbiddenException("放映页码已失效");
    const cursor = this.cursors.get(hash);
    if (!cursor || cursor.seq !== pos.seq) throw stale();
    const current = this.frames.get(hash);
    if (!image) {
      cursor.stopped = true;
      if (current) this.drop(current);
      return;
    }
    if (cursor.stopped) throw stale();
    if (!validJpeg(image)) throw new BadRequestException("请提供有效的 JPEG 幻灯片缩略图");
    const sender = { ...owner, tokenHash: hash };
    const status = await this.eligible(sender, pos);
    if (!status || status.seq !== pos.seq) throw stale();
    const { table } = source(owner.boardKey);
    const [allowed] = await this.prisma.$queryRaw<{ enabled: boolean }[]>`
      SELECT COALESCE(b.config->'frameRoles'->4, 'true'::jsonb) = 'true'::jsonb
         AND COALESCE(b.config->'roleVisible'->4, 'true'::jsonb) = 'true'::jsonb AS enabled
      FROM ${table} AND b."configVersion" = ${status.configVersion}`;
    if (!allowed?.enabled) throw new ForbiddenException("播放岗未开启画面权限");
    if (cursor !== this.cursors.get(hash) || cursor.stopped || current !== this.frames.get(hash)) throw stale();
    if (current?.image === image && current.configVersion === status.configVersion && current.expires > Date.now()) {
      current.expires = Date.now() + 45000;
      return;
    }
    if (current) this.drop(current);
    if (this.frames.size >= 64) this.drop(this.frames.values().next().value!);
    this.frames.set(hash, { ...sender, ...pos, image, configVersion: status.configVersion, revision: 0,
      frameId: randomBytes(16).toString("hex"), expires: Date.now() + 45000 });
  }

  private preview(frame: Frame, known: string) {
    return { frameId: frame.frameId, ...(known === frame.frameId ? {} : { image: frame.image }) };
  }

  read(keyHash: string, pos: Position, configVersion: number, known: string) {
    const frame = [...this.frames.values()].find(f => f.keyHash === keyHash);
    if (!frame || frame.expires <= Date.now() || !samePage(frame, pos) || frame.configVersion !== configVersion) {
      return { frameId: "" };
    }
    return this.preview(frame, known);
  }

  async share(boardKey: string, adminUserId: string, keyHash: string, id: string, sid: string, itemId: string, version: number) {
    this.purge();
    const previous = this.live.get(boardKey);
    const frame = [...this.frames.values()].find(f => f.keyHash === keyHash
      && f.boardKey === boardKey && f.adminUserId === adminUserId);
    if (!frame || (previous && previous.frame !== frame)) return false;
    // A stop request invalidates an initial publish or renewal awaiting the database.
    if (!id) {
      frame.revision++;
      this.live.delete(boardKey);
      return false;
    }
    if (frame.frameId !== id) return false;
    const revision = ++frame.revision;
    const active = await this.eligible(frame, frame);
    if (!active || active.done || active.configVersion !== frame.configVersion || active.slidesVersion !== version) return false;
    let allowed = previous?.allowed;
    if (!previous || previous.frame !== frame || previous.itemId !== itemId || previous.sid !== sid ||
        previous.version !== version || previous.selectedSid !== active.selectedSid || previous.selectedItem !== active.selectedItem) {
      const a = await this.agenda(frame, version);
      if (!a?.enabled || a.sid !== sid || a.itemId !== itemId) return false;
      const r = a.report;
      const valid = r && r.speaker === a.speaker && r.basePages === a.basePages;
      const page = valid ? r.page : r ? 1 : (a.legacyPage ?? 1);
      if (frame.page !== page || frame.total !== (valid ? r.total : a.basePages)) return false;
      allowed = (a.frameRoles ?? [true, false, false, false, true]).map((v, i) =>
        v === true && (a.roleVisible[i] ?? i === 4));
    }
    if (!allowed?.[4] || frame.revision !== revision || this.live.get(boardKey) !== previous || this.frames.get(frame.tokenHash) !== frame
      || frame.expires <= Date.now()) return false;
    this.live.set(boardKey, { frame, sid, itemId, version, allowed, until: Date.now() + 12000,
      selectedSid: active.selectedSid, selectedItem: active.selectedItem });
    return true;
  }

  async view(boardKey: string, role: number, known: string) {
    this.purge();
    const entry = this.live.get(boardKey);
    if (!entry?.allowed[role]) return { frameId: "" };
    const { frame, sid, itemId } = entry;
    const active = await this.eligible(frame, frame);
    if (this.live.get(boardKey)?.frame !== frame) return { frameId: "" };
    if (!active || active.done || active.configVersion !== frame.configVersion || active.slidesVersion !== entry.version
      || active.selectedSid !== entry.selectedSid || active.selectedItem !== entry.selectedItem
      || entry.until <= Date.now() || frame.expires <= Date.now()) {
      if (this.live.get(boardKey) === entry) this.live.delete(boardKey);
      return { frameId: "" };
    }
    return { ...this.preview(frame, known), sid, itemId, page: frame.page, total: frame.total };
  }
}
