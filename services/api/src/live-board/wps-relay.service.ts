import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus,
  Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { createHash, randomBytes, randomInt } from "node:crypto";
import type { CurrentAdmin } from "../admin/current-admin";
import { PrismaService } from "../prisma.service";
import { checkFrameId, WpsFrames } from "./wps-frames";
import { resolveBoard, rights } from "./live-board.service";

const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const pairTTL = 180;
const senderTTL = 8 * 60 * 60;
const staleMs = 15_000;
const idle = { page: 0, total: 0, deck: "", seq: 0 };
const secret = () => randomBytes(32).toString("base64url");
const digest = (kind: "key" | "code" | "token", value: string) =>
  createHash("sha256").update("live-board-wps:" + kind + ":" + value).digest("hex");
const unavailable = () => new ForbiddenException("配对无效或已过期，请重新连接");

function fields(body: unknown, names: string[]): asserts body is Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).length !== names.length || names.some(k => !Object.hasOwn(body, k))) {
    throw new BadRequestException("请检查 WPS 配对字段");
  }
}

function reader(boardKey: string, admin: CurrentAdmin, body: unknown) {
  fields(body, ["key"]);
  if (typeof body.key !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(body.key)) throw unavailable();
  return { boardKey, adminUserId: admin.id, keyHash: digest("key", body.key), expiresAt: { gt: new Date() } };
}

function pageInput(body: unknown) {
  fields(body, ["page", "total", "deck", "seq"]);
  const { page, total, deck, seq } = body;
  if (typeof page !== "number" || typeof total !== "number" || typeof seq !== "number" || typeof deck !== "string"
    || !Number.isInteger(page) || !Number.isInteger(total) || !Number.isInteger(seq) || seq < 1 || seq > 2147483647
    || !(page === 0 && total === 0 && deck === ""
      || page >= 1 && page <= total && total <= 9999 && /^[a-fA-F0-9]{16}$/.test(deck))) {
    throw new BadRequestException("页码、文稿标识或序号有误");
  }
  return { page, total, deck, seq };
}

@Injectable()
export class WpsRelayService implements OnModuleInit, OnModuleDestroy {
  private cleanup?: NodeJS.Timeout;

  private sweep?: NodeJS.Timeout;
  private readonly frames: WpsFrames;
  constructor(private readonly prisma: PrismaService) {
    this.frames = new WpsFrames(prisma);
  }

  onModuleInit() {
    // Every access checks expiry. Cleanup is only for retention and tolerates concurrent workers.
    const purge = () => void this.prisma.wpsRelay.deleteMany({ where: { expiresAt: { lte: new Date() } } })
      .catch(() => { /* Retry on the next sweep, without logging credentials. */ });
    purge();
    this.cleanup = setInterval(purge, 5 * 60_000);
    this.cleanup.unref();
    this.sweep = setInterval(() => this.frames.purge(), 2000);
    this.sweep.unref();
  }

  onModuleDestroy() {
    clearInterval(this.cleanup);
    clearInterval(this.sweep);
  }

  private async authorize(boardKey: string, admin: CurrentAdmin) {
    const grant = rights(admin);
    if (!admin.id || !grant.ppt) throw unavailable();
    const { id, external } = resolveBoard(boardKey, admin);
    const select = { configVersion: true, pptVisible: true } as const;
    const board = external
      ? await this.prisma.externalBoardMeeting.findUnique({ where: { id }, select })
      : await this.prisma.liveBoard.findUnique({ where: { conferenceId: id }, select });
    if (!board?.configVersion || (!grant.direct && !board.pptVisible)) throw unavailable();
    return board;
  }

  async create(boardKey: string, body: unknown, admin: CurrentAdmin) {
    await this.authorize(boardKey, admin);
    fields(body, []);
    const key = secret();
    const code = Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join("");
    const now = Date.now();
    // One channel per account and board. Rotation revokes all previous credentials atomically.
    const count = await this.prisma.$executeRaw`
      INSERT INTO "wps_relays" ("adminUserId", "boardKey", "keyHash", "codeHash", "createdAt", "expiresAt")
      VALUES (${admin.id}, ${boardKey}, ${digest("key", key)}, ${digest("code", code)},
              ${new Date(now)}, ${new Date(now + pairTTL * 1000)})
      ON CONFLICT ("adminUserId", "boardKey") DO UPDATE SET
        "keyHash" = EXCLUDED."keyHash", "codeHash" = EXCLUDED."codeHash", "tokenHash" = NULL,
        "createdAt" = EXCLUDED."createdAt", "expiresAt" = EXCLUDED."expiresAt",
        "heartbeatAt" = NULL, "seq" = 0, "page" = 0, "total" = 0, "deck" = ''
      WHERE "wps_relays"."createdAt" <= ${new Date(now - 2000)}`;
    if (!count) throw new HttpException("请稍后再生成配对码", HttpStatus.TOO_MANY_REQUESTS);
    this.frames.forget(boardKey, admin.id);
    return { key, code, expiresIn: pairTTL };
  }

  async pair(body: unknown) {
    fields(body, ["code"]);
    if (typeof body.code !== "string" || body.code.length !== 10 || ![...body.code].every(c => alphabet.includes(c))) {
      throw unavailable();
    }
    const token = secret();
    const now = new Date();
    const { count } = await this.prisma.wpsRelay.updateMany({
      where: { codeHash: digest("code", body.code), tokenHash: null, expiresAt: { gt: now } },
      data: { codeHash: null, tokenHash: digest("token", token), expiresAt: new Date(now.getTime() + senderTTL * 1000),
        heartbeatAt: now }
    });
    if (!count) throw unavailable();
    return { token };
  }

  async page(authorization: string | undefined, body: unknown) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization ?? "")?.[1];
    if (!token) throw unavailable();
    const input = pageInput(body);
    const now = new Date();
    const active = { tokenHash: digest("token", token), expiresAt: { gt: now } };
    // Retries may refresh the heartbeat only for exactly the same payload. All other writes
    // must start at 1 and advance the sequence, including when the slide show stops.
    const { count } = await this.prisma.wpsRelay.updateMany({
      where: { ...active, OR: [input, { seq: input.seq === 1 ? 0 : { gt: 0, lt: input.seq } }] },
      data: { ...input, heartbeatAt: now }
    });
    if (!count) {
      if (!await this.prisma.wpsRelay.findFirst({ where: active, select: { seq: true } })) throw unavailable();
      throw new ConflictException("页码序号已失效");
    }
    this.frames.page(active.tokenHash, input);
    return { accepted: true };
  }

  async frame(authorization: string | undefined, body: unknown) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization ?? "")?.[1];
    if (!token) throw unavailable();
    fields(body, ["page", "total", "deck", "seq", "image"]);
    const { image, ...position } = body;
    await this.frames.upload(digest("token", token), pageInput(position), image);
    return { accepted: true };
  }

  async read(boardKey: string, body: unknown, admin: CurrentAdmin) {
    const board = await this.authorize(boardKey, admin);
    const wantFrame = !!body && typeof body === "object" && Object.hasOwn(body, "known");
    fields(body, wantFrame ? ["key", "known"] : ["key"]);
    const { known } = body;
    if (wantFrame) checkFrameId(known);
    const where = reader(boardKey, admin, { key: body.key });
    const record = await this.prisma.wpsRelay.findFirst({
      where, select: { page: true, total: true, deck: true, seq: true, heartbeatAt: true }
    });
    if (!record) throw unavailable();
    const { heartbeatAt, ...position } = record;
    const empty = wantFrame ? { frameId: "" } : {};
    if (!heartbeatAt) return { status: "waiting", ...idle, ...empty };
    if (Date.now() - heartbeatAt.getTime() > staleMs) return { status: "stale", ...idle, ...empty };
    const preview = record.page && board.pptVisible && typeof known === "string"
      ? this.frames.read(where.keyHash, position, board.configVersion, known) : empty;
    return { status: "connected", ...(record.page ? position : idle), ...preview };
  }

  async share(boardKey: string, body: unknown, admin: CurrentAdmin) {
    const grant = rights(admin);
    resolveBoard(boardKey, admin);
    fields(body, ["key", "frameId", "sid", "itemId", "version"]);
    const { key, frameId, sid, itemId, version } = body;
    checkFrameId(frameId);
    if (frameId && !grant.ppt) throw unavailable();
    if (typeof sid !== "string" || typeof itemId !== "string" || typeof version !== "number"
      || (frameId && (!/^[a-zA-Z0-9-]{1,100}$/.test(sid) || !/^[a-zA-Z0-9-]{1,100}$/.test(itemId)
        || !Number.isInteger(version) || version < 0 || version > 2147483647))) throw new BadRequestException("画面环节无效");
    const { keyHash } = reader(boardKey, admin, { key });
    return { shared: await this.frames.share(boardKey, admin.id, keyHash, frameId, sid, itemId, version) };
  }

  async view(boardKey: string, body: unknown, admin: CurrentAdmin) {
    const grant = rights(admin);
    resolveBoard(boardKey, admin);
    fields(body, ["role", "known"]);
    const { role, known } = body;
    checkFrameId(known);
    if (typeof role !== "number" || !Number.isInteger(role) || role < 0 || role > 4) {
      throw new BadRequestException("岗位编号无效");
    }
    if (![grant.direct, true, grant.time, grant.notes, grant.ppt][role]) throw new ForbiddenException("无权使用此岗位");
    return this.frames.view(boardKey, role, known);
  }

  async close(boardKey: string, body: unknown, admin: CurrentAdmin) {
    await this.authorize(boardKey, admin);
    const where = reader(boardKey, admin, body);
    const { count } = await this.prisma.wpsRelay.deleteMany({ where });
    if (!count) throw unavailable();
    this.frames.forget(boardKey, admin.id, where.keyHash);
    return { closed: true };
  }
}
