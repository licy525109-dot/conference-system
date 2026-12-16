import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { AuditAction, type GuestLookup, Prisma } from "@prisma/client";
import {
  GUEST_LOOKUP_IMAGE_LIMITS, guestLookupKey, guestLookupMeta, guestLookupResult, parseGuestLookupDraft, reviewGuestLookup,
  type GuestLookupAppearance, type GuestLookupDraft, type GuestLookupMeta
} from "@conference/shared";
import { PrismaService } from "../prisma.service";
import type { CurrentAdmin } from "../admin/current-admin";
import { imageDimensions } from "../certificates/certificate-renderer";

type Summary = Omit<GuestLookup, "draft" | "publishedMeta" | "createdAt"> & { liveTitle: string | null };

function summary({ publicToken, ...data }: Summary) {
  return { ...data, publicPath: `/api/guest-lookups/${publicToken}/page` };
}
function detail(event: GuestLookup) {
  const { draft, createdAt, publishedMeta, ...data } = event;
  const liveTitle = (publishedMeta as unknown as GuestLookupMeta | null)?.title ?? null;
  return { ...summary({ ...data, liveTitle }), draft };
}

// The shared parser limits the encoded data. Verify the binary format and pixel dimensions before storing it.
function checkImages(appearance: GuestLookupAppearance) {
  for (const slot of ["cover", "logo"] as const) {
    const url = appearance[slot];
    if (!url) continue;
    const label = slot === "cover" ? "封面" : "Logo";
    const { bytes, side } = GUEST_LOOKUP_IMAGE_LIMITS[slot];
    const mime = url.slice(5, url.indexOf(";"));
    const encoded = url.slice(url.indexOf(",") + 1);
    const image = Buffer.from(encoded, "base64");
    if (image.length > bytes || image.toString("base64") !== encoded ||
        (mime === "image/png" && (image.length < 45 || image.readUInt32BE(8) !== 13 || image.toString("ascii", 12, 16) !== "IHDR"))) {
      throw new BadRequestException(`${label}图片无效，请重新上传 JPG 或 PNG 图片`);
    }
    const { width, height } = imageDimensions(image, mime);
    if (width > side || height > side) throw new BadRequestException(`${label}宽高均不能超过 ${side} 像素`);
  }
}

function access(admin: CurrentAdmin, write = false) {
  const permissions = admin.permissions ?? [];
  if (admin.conferenceScopeMode !== "ALL" || (!permissions.includes("*") &&
    (!permissions.includes("guest-lookup:view") || (write && !permissions.includes("guest-lookup:write"))))) {
    throw new ForbiddenException("当前账号没有管理嘉宾现场查询的权限");
  }
}

function bodyOf(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new BadRequestException("请求格式无效");
  return input as Record<string, unknown>;
}

function revisionOf(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value >= 2147483647) throw new BadRequestException("版本号无效");
  return value;
}

function digest(...values: string[]) {
  return createHash("sha256").update(JSON.stringify(values)).digest("hex");
}

function audit(tx: Prisma.TransactionClient, admin: CurrentAdmin, id: string, summary: string) {
  return tx.auditLog.create({ data: { adminUserId: admin.id, action: AuditAction.UPDATE, entityType: "GuestLookup", entityId: id, summary } });
}

async function replaceEntries(tx: Prisma.TransactionClient, lookupId: string, draft: GuestLookupDraft, repeated: Set<string>) {
  await tx.guestLookupEntry.deleteMany({ where: { lookupId } });
  for (let i = 0; i < draft.rows.length; i += 250) {
    const data = draft.rows.slice(i, i + 250).map(row => {
      const name = guestLookupKey(row[draft.nameColumn]);
      const nameKey = digest(lookupId, name);
      const codeKey = draft.requireCode || repeated.has(name) ? digest(nameKey, guestLookupKey(row[draft.codeColumn])) : "";
      return { lookupId, nameKey, codeKey, result: guestLookupResult(draft, row) as unknown as Prisma.InputJsonValue };
    });
    await tx.guestLookupEntry.createMany({ data });
  }
}

const stale = () => new ConflictException("查询页已被其他人修改，请重新打开后再操作");
const unavailable = () => new NotFoundException("查询尚未开放或已暂停，请联系现场工作人员");

@Injectable()
export class GuestLookupService {
  constructor(private readonly prisma: PrismaService) {}

  async list(admin: CurrentAdmin) {
    access(admin);
    // Extract only the live title in PostgreSQL. A published snapshot may contain two inline images.
    const events = await this.prisma.$queryRaw<Summary[]>`
      SELECT "id", "publicToken", "title", "enabled", "revision", "rowCount", "publishedRevision",
             "publishedCount", "updatedAt", "publishedMeta"->>'title' AS "liveTitle"
        FROM "GuestLookup" ORDER BY "updatedAt" DESC, "id" ASC`;
    return { items: events.map(summary) };
  }

  async detail(admin: CurrentAdmin, id: string) {
    access(admin);
    const event = await this.prisma.guestLookup.findUnique({ where: { id } });
    if (!event) throw new NotFoundException("查询页不存在");
    return detail(event);
  }

  async save(admin: CurrentAdmin, input: unknown, id?: string) {
    access(admin, true);
    const body = bodyOf(input), publish = body.publish;
    if (typeof publish !== "boolean") throw new BadRequestException("请指定保存草稿或发布");
    const previous = id ? revisionOf(body.revision) : 0;
    let draft: GuestLookupDraft;
    try { draft = parseGuestLookupDraft(body.draft); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : "名单格式无效"); }
    if (draft.appearance) checkImages(draft.appearance);
    const review = publish ? reviewGuestLookup(draft) : null;
    if (review?.errors.length) throw new BadRequestException(review.errors[0]);

    const revision = previous + 1;
    const data = {
      title: draft.title, rowCount: draft.rows.length, draft: draft as unknown as Prisma.InputJsonValue, revision,
      ...(publish ? {
        enabled: true, publishedCount: draft.rows.length, publishedRevision: revision,
        publishedMeta: { ...guestLookupMeta(draft, revision) }
      } : {})
    };
    return this.prisma.$transaction(async tx => {
      let event: GuestLookup;
      if (id) {
        const change = await tx.guestLookup.updateMany({ where: { id, revision: previous }, data });
        if (!change.count) throw stale();
        event = await tx.guestLookup.findUniqueOrThrow({ where: { id } });
      } else {
        event = await tx.guestLookup.create({ data: { ...data, publicToken: randomBytes(24).toString("base64url") } });
      }
      if (review) await replaceEntries(tx, event.id, draft, review.repeated);
      await audit(tx, admin, event.id, `${publish ? "发布嘉宾现场查询" : "保存查询草稿"}，共 ${draft.rows.length} 人`);
      return detail(event);
    }, { timeout: 30_000 });
  }

  async pause(admin: CurrentAdmin, id: string, input: unknown) {
    access(admin, true);
    const revision = revisionOf(bodyOf(input).revision);
    return this.prisma.$transaction(async tx => {
      const changed = await tx.guestLookup.updateMany({
        where: { id, revision, enabled: true }, data: { enabled: false, revision: { increment: 1 } }
      });
      if (!changed.count) throw stale();
      await tx.guestLookupEntry.deleteMany({ where: { lookupId: id } });
      await audit(tx, admin, id, "暂停嘉宾现场查询");
      return detail(await tx.guestLookup.findUniqueOrThrow({ where: { id } }));
    });
  }

  async meta(token: string) {
    if (!/^[A-Za-z0-9_-]{32}$/.test(token)) throw unavailable();
    const event = await this.prisma.guestLookup.findUnique({
      where: { publicToken: token, enabled: true }, select: { publishedMeta: true }
    });
    if (!event?.publishedMeta) throw unavailable();
    return event.publishedMeta as unknown as GuestLookupMeta;
  }

  // Many guests may share one venue IP. Keep the tighter challenge limit specific to one normalized name.
  private readonly attempts = new Map<string, { count: number; until: number }>();
  private checkCodeRate(ip: string, nameKey: string) {
    const now = Date.now();
    for (const [key, item] of this.attempts) {
      if (item.until > now) break;
      this.attempts.delete(key);
    }
    const key = digest(ip, nameKey);
    const item = this.attempts.get(key);
    if (item) {
      if (++item.count > 12) throw new HttpException("核验次数过多，请稍后重试", 429);
    } else {
      if (this.attempts.size >= 30_000) throw new HttpException("查询繁忙，请稍后重试", 429);
      this.attempts.set(key, { count: 1, until: now + 60_000 });
    }
  }

  async query(token: string, input: unknown, ip: string) {
    if (!/^[A-Za-z0-9_-]{32}$/.test(token)) throw unavailable();
    // Never transfer the page's images to the API process to verify a name or code.
    const [meta] = await this.prisma.$queryRaw<{ id: string; version: number; requireCode: boolean }[]>`
      SELECT "id", "publishedRevision" AS "version", "publishedMeta"->'requireCode' AS "requireCode"
        FROM "GuestLookup" WHERE "publicToken" = ${token} AND "enabled" = TRUE`;
    if (!meta || !Number.isInteger(meta.version) || typeof meta.requireCode !== "boolean") throw unavailable();
    const { id } = meta;
    const { name, code = "", version } = bodyOf(input);
    if (version !== meta.version) throw new ConflictException("安排已更新，请刷新后重新查询");
    if (typeof name !== "string" || !guestLookupKey(name) || name.length > 80 || typeof code !== "string" || code.length > 64) {
      throw new BadRequestException("请检查姓名和核验信息");
    }
    const proof = guestLookupKey(code);
    if (meta.requireCode && !proof) return { status: "needCode" };
    const nameKey = digest(id, guestLookupKey(name));
    if (proof) this.checkCodeRate(ip, nameKey);
    // The parent condition also guards against a concurrent pause or publication after the metadata read.
    const where = { lookupId: id, nameKey, lookup: { enabled: true, publishedRevision: meta.version } };
    const hit = await this.prisma.guestLookupEntry.findFirst({
      where: { ...where, codeKey: proof ? { in: [digest(nameKey, proof), ...(meta.requireCode ? [] : [""])] } : "" },
      select: { result: true }
    });
    if (hit) return { status: "matched", result: hit.result };
    if (!proof && await this.prisma.guestLookupEntry.findFirst({ where, select: { nameKey: true } })) return { status: "needCode" };
    return { status: "notFound" };
  }
}
