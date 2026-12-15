import { BadRequestException, ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import type { CurrentAdmin } from "../admin/current-admin";
import { PrismaService } from "../prisma.service";
import { resolveBoard, rights } from "./live-board.service";
import { hostRequest, type HostDoc, type Page, type Target } from "./host.validation";
import { hostDraft } from "./host.ai";

type Db = Pick<Prisma.TransactionClient, "$queryRaw">;
type Source = ReturnType<typeof resolveBoard> & { direct: boolean };
interface Snapshot {
  meeting: string;
  hostAiEnabled: boolean;
  script: string;
  quote: string;
  version: number;
  deckVersion: number;
  doc: HostDoc | null;
  name: string;
  pages: number;
  page: Page | null;
  extracts: string[] | null;
}

const stale = () => new ConflictException("内容已更新，请保留本地修改并重新读取");
const denied = () => new ForbiddenException("需要本会议的主持人或导演权限");

// Include the speaker and title so a reassigned agenda slot cannot inherit another guest's material.
function identity(source: Source, t: Target) {
  return createHash("sha256").update(JSON.stringify([source.external, source.id, t.sid, t.itemId, t.speaker, t.title])).digest("hex");
}

function board(source: Source) {
  return source.external
    ? Prisma.sql`"external_board_meetings" b`
    : Prisma.sql`"live_boards" b`;
}

function allowed(source: Source) {
  const column = source.external ? Prisma.sql`b."id"` : Prisma.sql`b."conferenceId"`;
  return Prisma.sql`${column} = ${source.id} AND b."configVersion" > 0
    AND (${source.direct} OR (b.config->'roleVisible'->1) = 'true'::jsonb)`;
}

// Keep slides out of the poll. Even the AI action only extracts text, never the images.
async function snapshot(db: Db, source: Source, t: Target, action: string, page?: number) {
  const selectPage = page ? Prisma.sql`h.pages -> ${page - 1}::int` : Prisma.sql`NULL::jsonb`;
  const selectText = action === "ai" ? Prisma.sql`ARRAY(
    SELECT left(p->>'text', greatest(24, 8500 / greatest(1, h."pageCount")))
    FROM jsonb_array_elements(h.pages) p
  )` : Prisma.sql`NULL::text[]`;
  const lock = action === "save" || action === "deck" ? Prisma.sql`FOR SHARE OF b` : Prisma.empty;
  const [row] = await db.$queryRaw<Snapshot[]>`
    SELECT b."hostAiEnabled", b.config->>'name' AS meeting, coalesce(i->>'script', '') AS script,
      CASE WHEN b.notes->${t.itemId}->'ok' = 'true'::jsonb AND b."notesVisible"
           THEN coalesce(b.notes->${t.itemId}->>'draft', '') ELSE '' END AS quote,
      coalesce(h.version, 0) AS version, coalesce(h."deckVersion", 0) AS "deckVersion",
      h.doc, coalesce(h.name, '') AS name, coalesce(h."pageCount", 0) AS pages,
      ${selectPage} AS page, ${selectText} AS extracts
    FROM ${board(source)}
    LEFT JOIN "live_host_materials" h ON h.identity = ${identity(source, t)}
    CROSS JOIN LATERAL jsonb_array_elements(b.config->'sessions') s
    CROSS JOIN LATERAL jsonb_array_elements(s->'items') i
    WHERE ${allowed(source)} AND s->>'id' = ${t.sid} AND i->>'id' = ${t.itemId}
      AND coalesce(i->>'speaker', '') = ${t.speaker} AND i->>'title' = ${t.title}
    ${lock}`;
  if (!row) throw new ConflictException("环节或主持岗位已变更，请重新选择");
  return row;
}

function documentOf(row: Snapshot): HostDoc {
  return row.doc ?? { script: row.script, summary: "", rounds: [], history: [] };
}

function response(row: Snapshot, direct: boolean, version = -1, deckVersion = -1) {
  return {
    direct, aiEnabled: row.hostAiEnabled === true, version: row.version, deckVersion: row.deckVersion, quote: row.quote,
    ...(version !== row.version ? { doc: documentOf(row) } : {}),
    ...(deckVersion !== row.deckVersion ? { deck: { name: row.name, pages: row.pages } } : {})
  };
}

@Injectable()
export class HostService {
  constructor(private readonly prisma: PrismaService) {}

  async handle(key: string, action: string, body: unknown, admin: CurrentAdmin) {
    const source = { ...resolveBoard(key, admin), direct: rights(admin).direct };
    // The other positions have live-board:view as well; that permission alone cannot open a script.
    const host = source.direct || !!await this.prisma.adminUserRole.findFirst({
      where: { adminUserId: admin.id, adminUser: { enabled: true }, role: { code: "LIVE_BOARD_HOST", enabled: true, system: true } },
      select: { id: true }
    });
    if (action === "access") {
      if (!host) return { allowed: false };
      const rows = await this.prisma.$queryRaw`SELECT 1 FROM ${board(source)} WHERE ${allowed(source)}`;
      return { allowed: Array.isArray(rows) && rows.length === 1 };
    }
    if (!host) throw denied();
    const r = hostRequest(action, body);
    if (r.action === "read") {
      return response(await snapshot(this.prisma, source, r, action), source.direct, r.version, r.deckVersion);
    }
    if (r.action === "page") {
      const row = await snapshot(this.prisma, source, r, action, r.page);
      if (r.deckVersion !== row.deckVersion) throw stale();
      if (!row.page) throw new BadRequestException("该参考页不存在");
      return row.page;
    }
    if (r.action === "ai") {
      const row = await snapshot(this.prisma, source, r, action);
      if (row.hostAiEnabled !== true) throw new ForbiddenException("本会议未启用主持 AI");
      const next = r.draft.next && await snapshot(this.prisma, source, r.draft.next, action);
      return hostDraft(this.prisma, admin.id, r.draft, row.meeting, r, row.extracts ?? [], next?.extracts ?? []);
    }

    // Serialize against agenda edits, but compare-and-swap only the edited section.
    // A simultaneous deck replacement must never replace the host's manuscript or vice versa.
    return this.prisma.$transaction(async tx => {
      const row = await snapshot(tx, source, r, action);
      const keyValues = Prisma.sql`${identity(source, r)}, ${source.external ? null : source.id}, ${source.external ? source.id : null}`;
      if (r.action === "deck") {
        if (row.deckVersion !== r.deckVersion) throw stale();
        const changed = await tx.$executeRaw`
          INSERT INTO "live_host_materials" (identity, "conferenceId", "externalId", "deckVersion", name, pages, "pageCount")
          VALUES (${keyValues}, 1, ${r.name}, ${JSON.stringify(r.pages)}::jsonb, ${r.pages.length})
          ON CONFLICT (identity) DO UPDATE SET
            "deckVersion" = "live_host_materials"."deckVersion" + 1, name = excluded.name,
            pages = excluded.pages, "pageCount" = excluded."pageCount", "updatedAt" = now()
          WHERE "live_host_materials"."deckVersion" = ${r.deckVersion}`;
        if (!changed) throw stale();
        return { deckVersion: r.deckVersion + 1, deck: { name: r.name, pages: r.pages.length } };
      }
      if (row.version !== r.version) throw stale();
      const old = documentOf(row);
      let history = old.history;
      if (old.script !== r.doc.script) {
        history = history.filter(h => h.script !== old.script && h.script !== r.doc.script);
        if (old.script.trim()) history = [{ script: old.script, at: Date.now() }, ...history].slice(0, 8);
      }
      const doc: HostDoc = { ...r.doc, history };
      const changed = await tx.$executeRaw`
        INSERT INTO "live_host_materials" (identity, "conferenceId", "externalId", version, doc)
        VALUES (${keyValues}, 1, ${JSON.stringify(doc)}::jsonb)
        ON CONFLICT (identity) DO UPDATE SET version = "live_host_materials".version + 1,
          doc = excluded.doc, "updatedAt" = now()
        WHERE "live_host_materials".version = ${r.version}`;
      if (!changed) throw stale();
      return response({ ...row, version: row.version + 1, doc }, source.direct);
    });
  }
}
