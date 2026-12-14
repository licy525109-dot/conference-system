import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { Prisma } from "@prisma/client";
import { AdminJwtAuthGuard } from "../admin/admin-jwt-auth.guard";
import { AdminPermissionGuard } from "../admin/admin-permission.guard";
import { CONFERENCE_SCOPED_ACCESS } from "../admin/conference-scope";
import type { CurrentAdmin } from "../admin/current-admin";
import { REQUIRED_ADMIN_PERMISSIONS } from "../admin/require-permissions.decorator";
import type { PrismaService } from "../prisma.service";
import { LiveBoardController } from "./live-board.controller";
import { LiveBoardService } from "./live-board.service";

const viewer: CurrentAdmin = {
  id: "a", username: "staff", displayName: null, permissions: ["live-board:view"],
  conferenceScopeMode: "ASSIGNED", conferenceIds: ["one"]
};
const as = (role: string): CurrentAdmin => ({ ...viewer, permissions: ["live-board:view", "live-board:" + role] });
const director = as("direct"), timer = as("time"), writer = as("notes");
const config = {
  name: "会议", tag: "", city: "", brand: "#123456", accent: "#654321", art: true, dark: false,
  photos: true, logo: "", back: "", scale: 100, artOpacity: 90, alerts: [15, 5], hold: 10,
  early: "提前", due: "到点", over: "超时", cue: "", roles: ["导演", "主持", "计时", "金句"],
  roleVisible: [true, true, true, true], sessions: [{ id: "s", date: "2026-12-16", name: "上午", venue: "杭州",
    items: [{ id: "a", start: "09:15", end: "09:45", type: "分享", title: "故事", speaker: "A", count: true, ppt: true }] }]
};
const timing = { sid: "s", live: { s: { id: "a", tick: 1797383900000, started: 33480, spent: 75,
  target: 1800, origin: 1797379200, extra: 0, done: false, prep: {}, ppt: {}, records: [] } } };
const notes = { a: { draft: "草稿", original: "摘录", ok: false } };

function setup() {
  const rows = new Map<string, Record<string, unknown>>();
  // Deliberately reuse the registration conference ID to exercise namespace isolation.
  const external = new Map<string, Record<string, unknown>>();
  const conferences = [{ id: "one", title: "第一场" }, { id: "two", title: "第二场" }];
  const emptySlides = { slidesVersion: 0, slides: null, pptVisible: true };
  const prisma = {
    $transaction: (fn: (tx: unknown) => unknown): unknown => fn(prisma),
    conference: {
      findMany: ({ where }: { where: { id?: { in: string[] } } }) =>
        conferences.filter(c => !where.id || where.id.in.includes(c.id)),
      findUnique: ({ where }: { where: { id: string } }) => conferences.some(c => c.id === where.id)
        ? { liveBoard: rows.get(where.id) ?? null } : null
    },
    externalBoardMeeting: {
      findMany: ({ where }: { where: { id?: { in: string[] } } }) =>
        [...external.values()].filter(c => !where.id || where.id.in.includes(String(c.id))),
      findUnique: ({ where }: { where: { id: string } }) => external.get(where.id) ?? null,
      create: ({ data }: { data: { title: string } }) => {
        if ([...external.values()].some(row => row.title === data.title)) {
          throw new Prisma.PrismaClientKnownRequestError("duplicate", { code: "P2002", clientVersion: "test" });
        }
        const id = external.size ? "two" : "one";
        external.set(id, { ...emptySlides, id, configVersion: 0, timingVersion: 0, notesVersion: 0,
          config: null, timing: null, notes: null, timeVisible: false, notesVisible: false, ...data });
        return { id, title: data.title };
      },
      updateMany: ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const row = external.get(String(where.id));
        if (!row || Object.entries(where).some(([k, v]) =>
          k === "configVersion" && typeof v === "object" ? !row.configVersion : row[k] !== v)) return { count: 0 };
        for (const [k, v] of Object.entries(data)) row[k] = k.endsWith("Version")
          ? Number(row[k]) + (v as { increment: number }).increment : v;
        return { count: 1 };
      }
    },
    liveBoard: {
      findUnique: ({ where }: { where: { conferenceId: string } }) => rows.get(where.conferenceId) ?? null,
      create: ({ data }: { data: { conferenceId: string } }) => {
        if (rows.has(data.conferenceId)) throw new Prisma.PrismaClientKnownRequestError("duplicate", {
          code: "P2002", clientVersion: "test"
        });
        rows.set(data.conferenceId, { ...emptySlides, timingVersion: 0, timing: null, notesVersion: 0, notes: null, ...data });
      },
      updateMany: ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const row = rows.get(String(where.conferenceId));
        if (!row || Object.entries(where).some(([k, v]) => row[k] !== v)) return { count: 0 };
        for (const [k, v] of Object.entries(data)) row[k] = k.endsWith("Version")
          ? Number(row[k]) + (v as { increment: number }).increment : v;
        return { count: 1 };
      }
    },
    // Return the whole fake row, even for viewers, to test redaction in the response separately.
    $queryRaw: (_sql: TemplateStringsArray, ...params: unknown[]) => {
      const statement = Prisma.sql(_sql, ...params);
      const id = String(statement.values.at(-1));
      const outside = statement.text.includes('FROM "external_board_meetings" b WHERE b."id"');
      if (statement.text.includes("WITH locked AS")) {
        const row = (outside ? external : rows).get(id);
        if (!row) return [];
        const agenda = row.config as typeof config;
        const live = row.timing as { sid: string; live: Record<string, { id: string }> } | null;
        const s = agenda.sessions.find(s => s.id === live?.sid) ?? agenda.sessions[0];
        const i = s.items.find(i => i.id === live?.live[s.id]?.id) ?? s.items[0];
        return [{ ...row, sid: s.id, itemId: i.id, enabled: i.ppt, speaker: i.speaker,
          basePages: "pages" in i ? i.pages : 0 }];
      }
      if (outside) {
        return external.has(id) ? [external.get(id)] : [];
      }
      if (!conferences.some(c => c.id === id)) return [];
      return [rows.get(id) ?? { ...emptySlides, configVersion: 0, timingVersion: 0, notesVersion: 0, timeVisible: false,
        notesVisible: false, config: null, timing: null, notes: null }];
    }
  };
  const service = new LiveBoardService(prisma as unknown as PrismaService);
  const patch = (area: string, data: unknown, admin = director, version = 0) =>
    service.patch("one", { area, version, data }, admin);
  return { service, patch };
}

describe("live board", () => {
  it("requires authenticated board viewers even for direct writes, scoped to the granted conference", async () => {
    assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, LiveBoardController), [AdminJwtAuthGuard, AdminPermissionGuard]);
    assert.deepEqual(Reflect.getMetadata(REQUIRED_ADMIN_PERMISSIONS, LiveBoardController), ["live-board:view"]);
    assert.equal(Reflect.getMetadata(CONFERENCE_SCOPED_ACCESS, LiveBoardController), true);
    const { service } = setup();
    const star = { ...viewer, permissions: ["*"] };
    assert.deepEqual(await service.list(star), [{ id: "one", title: "第一场" }]);
    assert.deepEqual(await service.list({ ...viewer, conferenceIds: [] }), []);
    await assert.rejects(service.list({ ...viewer, permissions: ["live-board:direct"] }), ForbiddenException);
    await assert.rejects(service.read("two", {}, star), ForbiddenException);
    await assert.rejects(service.patch("two", { area: "config", version: 0, data: config }, star), ForbiddenException);
    await assert.rejects(service.read("missing", {}, { ...star, conferenceScopeMode: "ALL" }), NotFoundException);
  });

  it("returns nulls before initialization, omits unchanged sections and separates notes from timing", async () => {
    const { service, patch } = setup();
    const start = await service.read("one", {}, viewer);
    assert.deepEqual([start.config, start.timing, start.notes, start.configVersion, start.timingVersion, start.notesVersion],
      [null, null, null, 0, 0, 0]);
    await assert.rejects(patch("timing", timing, timer), ForbiddenException);
    await patch("config", config);
    await patch("notes", notes, writer);
    await patch("timing", timing, timer);
    for (const actor of [viewer, timer]) {
      const result = await service.read("one", {}, actor);
      assert.equal(result.notes, null);
      assert.equal(result.notesVersion, 0);
      assert.deepEqual(result.timing, timing);
    }
    const poll = await service.read("one", { configVersion: "1", timingVersion: "1", notesVersion: "0" }, writer);
    assert.equal("config" in poll, false);
    assert.equal("timing" in poll, false);
    assert.deepEqual(poll.notes, notes);
    const other = await service.read("two", {}, { ...director, conferenceScopeMode: "ALL" });
    assert.equal(other.config, null);
    assert.equal(other.notes, null);
  });

  it("rejects cross-role writes and checks visibility at write time, preserving previous progress", async () => {
    const { service, patch } = setup();
    await patch("config", config);
    for (const actor of [viewer, timer, writer]) await assert.rejects(patch("config", config, actor, 1), ForbiddenException);
    await assert.rejects(patch("notes", notes, timer), ForbiddenException);
    await assert.rejects(patch("timing", timing, writer), ForbiddenException);
    await assert.rejects(patch("timing", timing, viewer), ForbiddenException);
    await patch("timing", timing, timer);
    await patch("notes", notes, writer);
    await patch("config", { ...config, roleVisible: [true, true, false, false] }, director, 1);
    await assert.rejects(patch("timing", timing, timer, 1), ForbiddenException);
    await assert.rejects(patch("notes", notes, writer, 1), ForbiddenException);
    assert.equal((await service.read("one", {}, writer)).notes, null);
    assert.equal((await service.read("one", {}, timer)).permissions.time, false);
    assert.deepEqual((await service.read("one", {}, director)).timing, timing);
    assert.equal((await patch("notes", notes, director, 1)).version, 2);
  });

  it("detects duplicate first writes and independent stale versions", async () => {
    const { patch, service } = setup();
    await patch("config", config);
    await assert.rejects(patch("config", config), ConflictException);
    const writes = await Promise.allSettled([patch("timing", timing), patch("timing", timing), patch("notes", notes)]);
    assert.equal(writes.filter(w => w.status === "fulfilled").length, 2);
    assert.ok(writes.some(w => w.status === "rejected" && w.reason instanceof ConflictException));
    const read = await service.read("one", {}, director);
    assert.deepEqual([read.configVersion, read.timingVersion, read.notesVersion], [1, 1, 1]);
    await assert.rejects(patch("notes", notes), ConflictException);
  });

  it("preserves session reminder overrides without changing conference defaults", async () => {
    const { patch, service } = setup();
    const withAlerts = (alerts: unknown) => ({ ...config, sessions: [{ ...config.sessions[0], alerts }] });
    for (const invalid of [null, "3", [], [0], [-1], [1.5], [721], [3, "5"]]) {
      await assert.rejects(patch("config", withAlerts(invalid)), BadRequestException);
    }
    await patch("config", withAlerts([3]));
    assert.deepEqual((await service.read("one", {}, viewer)).config, withAlerts([3]));
    await patch("config", config, director, 1);
    assert.deepEqual((await service.read("one", {}, viewer)).config, config);
  });

  it("rejects unsafe images, prototype keys, malformed clocks and overlapping items", async () => {
    const { patch } = setup();
    for (const bad of [
      { ...config, assets: { logo: "", cover: "", heart: "" } },
      { ...config, assets: { portraits: {} } },
      { ...config, assets: { logo: "", cover: "", heart: "", portraits: { A: "https://example.invalid/a.png" } } },
      { ...config, back: "data:image/svg+xml;base64,PHN2Zz4=" },
      { ...config, logo: "data:image/png;base64,PHN2Zz4=" },
      { ...config, roleVisible: [true, false] },
      { ...config, frameRoles: [true, false, false, false] },
      { ...config, frameRoles: [true, 1, false, false, true] },
      { ...config, sessions: [{ ...config.sessions[0], items: [...config.sessions[0].items, { ...config.sessions[0].items[0], id: "b" }] }] }
    ]) await assert.rejects(patch("config", bad), BadRequestException);
    await patch("config", { ...config, assets: { logo: "", cover: "", heart: "", portraits: {} } });
    await assert.rejects(patch("notes", JSON.parse('{"__proto__":{}}')), BadRequestException);
    await assert.rejects(patch("timing", { sid: "s", live: { s: { ...timing.live.s, spent: "0" } } }), BadRequestException);
    await assert.rejects(patch("timing", { ...timing, config }), BadRequestException);
    await assert.rejects(patch("timing", timing, timer, -1), BadRequestException);
  });
});

describe("external live board meetings", () => {
  const all: CurrentAdmin = { ...director, conferenceScopeMode: "ALL" };
  const scoped = (actor: CurrentAdmin): CurrentAdmin => ({ ...actor, conferenceIds: [], externalBoardIds: ["one"] });

  it("limits creation to ALL directors and validates the configuration before any insert", async () => {
    assert.deepEqual(Reflect.getMetadata(REQUIRED_ADMIN_PERMISSIONS, LiveBoardController.prototype.createExternal),
      ["live-board:view", "live-board:direct"]);
    const { service } = setup();
    for (const who of [director, { ...director, permissions: ["*"] }, { ...viewer, conferenceScopeMode: "ALL" as const },
      { ...all, permissions: ["live-board:direct"] }]) {
      await assert.rejects(service.createExternal({ title: "年会" }, who), ForbiddenException);
    }
    for (const body of [{ title: " " }, { title: "年会", conferenceId: "one" }, { title: "年会", config: { ...config, sessions: [] } }]) {
      await assert.rejects(service.createExternal(body, all), BadRequestException);
    }
    assert.equal((await service.list(all)).length, 2);
    const response = await new LiveBoardController(service).createExternal({ title: " 年会 ", config }, { currentAdmin: all });
    assert.deepEqual(response, { code: "OK", message: "ok", data: { id: "external:one", title: "年会" } });
    await assert.rejects(service.createExternal({ title: "年会" }, all), ConflictException);
    const read = await service.read("external:one", {}, all);
    assert.deepEqual(read.config, config);
    assert.equal(read.configVersion, 1);
    assert.equal((await service.read("one", {}, all)).config, null);
  });

  it("separates grants and data even when both kinds of meeting have the same raw ID", async () => {
    const { service, patch } = setup();
    await patch("config", { ...config, name: "内部" });
    await service.createExternal({ title: "外部", config }, all);
    await service.createExternal({ title: "未授权" }, all);
    assert.deepEqual(await service.list(scoped(viewer)), [{ id: "external:one", title: "外部" }]);
    assert.deepEqual(await service.list(viewer), [{ id: "one", title: "第一场" }]);
    assert.equal((await service.list(all)).length, 4);
    await assert.rejects(service.read("external:two", {}, scoped(viewer)), ForbiddenException);
    await assert.rejects(service.read("external:one", {}, { ...viewer, permissions: ["*"] }), ForbiddenException);
    await assert.rejects(service.read("one", {}, scoped(director)), ForbiddenException);
    await assert.rejects(service.read("external:missing", {}, all), NotFoundException);
    await assert.rejects(service.read("external:external:one", {}, all), BadRequestException);
    const data = { area: "timing", version: 0, data: timing };
    await assert.rejects(service.patch("external:one", data, director), ForbiddenException);
    await assert.rejects(service.patch("one", data, scoped(director)), ForbiddenException);
    await service.patch("external:one", data, scoped(timer));
    assert.deepEqual((await service.read("external:one", {}, scoped(viewer))).timing, timing);
    assert.equal((await service.read("one", {}, viewer)).timing, null);
  });

  it("supports empty meetings, atomic initialization, hidden roles and a stable external title", async () => {
    const { service } = setup();
    const { id } = await service.createExternal({ title: "独立会议" }, all);
    const start = await service.read(id, {}, scoped(viewer));
    assert.deepEqual([start.config, start.configVersion, start.permissions.time], [null, 0, false]);
    const save = (area: string, version: number, data: unknown, actor = scoped(director)) =>
      service.patch(id, { area, version, data }, actor);
    await assert.rejects(save("timing", 0, timing, scoped(timer)), ForbiddenException);
    assert.equal((await save("config", 0, config)).version, 1);
    await assert.rejects(save("config", 0, config), ConflictException);
    await save("timing", 0, timing, scoped(timer));
    await save("notes", 0, notes, scoped(writer));
    await assert.rejects(save("timing", 0, timing, scoped(timer)), ConflictException);
    assert.deepEqual((await service.read(id, {}, scoped(writer))).notes, notes);
    assert.equal((await service.read(id, {}, scoped(timer))).notes, null);
    await save("config", 1, { ...config, name: "更改看板标题", roleVisible: [true, true, false, false] });
    await assert.rejects(save("notes", 1, notes, scoped(writer)), ForbiddenException);
    await assert.rejects(save("timing", 1, timing, scoped(timer)), ForbiddenException);
    const read = await service.read(id, { configVersion: "2" }, scoped(writer));
    assert.equal("config" in read, false);
    assert.equal(read.notes, null);
    assert.deepEqual(read.timing, timing);
    assert.deepEqual(await service.list(scoped(viewer)), [{ id, title: "独立会议" }]);
  });
});

describe("independent PPT progress", () => {
  const operator = as("ppt");
  const first = { sid: "s", itemId: "a", page: 3, total: 20 };
  const five = { ...config, roles: [...config.roles, "PPT"], roleVisible: [...config.roleVisible, true] };

  it("supports four-role boards and writes only the selected slide entry, independent of timing and notes", async () => {
    const { service, patch } = setup();
    await patch("config", config);
    await patch("timing", timing, timer);
    await patch("notes", notes, writer);
    const initial = await service.read("one", {}, operator);
    assert.equal(initial.permissions.ppt, true);
    assert.deepEqual(initial.slides, {});
    assert.equal(initial.slidesVersion, 0);
    for (const [area, data] of [["config", config], ["notes", notes], ["timing", timing]] as const)
      await assert.rejects(patch(area, data, operator, 1), ForbiddenException);
    for (const actor of [viewer, writer]) await assert.rejects(patch("slides", first, actor), ForbiddenException);
    assert.equal((await patch("slides", first, operator)).version, 1);
    const snapshot = await service.read("one", {}, director);
    assert.deepEqual(snapshot.slides, { a: { page: 3, total: 20, basePages: 0, speaker: "A" } });
    assert.deepEqual([snapshot.config, snapshot.notes, snapshot.timing], [config, notes, timing]);
    assert.deepEqual([snapshot.configVersion, snapshot.notesVersion, snapshot.timingVersion], [1, 1, 1]);
    const poll = await service.read("one", { slidesVersion: "1" }, viewer);
    assert.equal("slides" in poll, false);
    await assert.rejects(patch("slides", first, operator), ConflictException);
    const results = await Promise.allSettled([4, 5].map(page => patch("slides", { ...first, page }, operator, 1)));
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.ok(results.some(result => result.status === "rejected" && result.reason instanceof ConflictException));
  });

  it("permits a visible timer to turn pages only with an established total, and blocks hidden roles and timing bypasses", async () => {
    const { service, patch } = setup();
    await patch("config", five);
    await assert.rejects(patch("slides", first, timer), ForbiddenException);
    await patch("slides", first, operator);
    await patch("slides", { ...first, page: 4 }, timer, 1);
    await assert.rejects(patch("slides", { ...first, total: 21 }, timer, 2), ForbiddenException);
    await patch("config", { ...five, roleVisible: [true, true, true, true, false] }, director, 1);
    assert.equal((await service.read("one", {}, operator)).permissions.ppt, false);
    for (const actor of [timer, operator]) await assert.rejects(patch("slides", first, actor, 2), ForbiddenException);
    const changed = { ...timing, live: { s: { ...timing.live.s, ppt: { a: 7 } } } };
    await assert.rejects(patch("timing", changed, timer), ForbiddenException);
    await patch("timing", timing, timer);
    assert.equal((await patch("slides", first, director, 2)).version, 3);
  });

  it("validates exact body, current session and item, PPT enabled state and integral page bounds", async () => {
    const { service, patch } = setup();
    await patch("config", config);
    for (const invalid of [{ sid: "__proto__" }, { page: 0 }, { page: 1.5 }, { total: 10000 }, { page: 21 },
      { total: "20" }, { speaker: "B" }, { basePages: 3 }, { timing }]) {
      await assert.rejects(patch("slides", { ...first, ...invalid }, operator), BadRequestException);
    }
    await assert.rejects(service.patch("one", { area: "slides", version: 0, data: first, timing }, operator), BadRequestException);
    await assert.rejects(patch("slides", { ...first, sid: "other" }, operator), ConflictException);
    await assert.rejects(patch("slides", { ...first, itemId: "other" }, operator), ConflictException);
    const session = config.sessions[0];
    await patch("config", { ...five, sessions: [{ ...session, items: [{ ...session.items[0], ppt: false }] }] }, director, 1);
    await assert.rejects(patch("slides", first, operator), BadRequestException);
  });

  it("keeps data isolated across external meetings, individual talks and changes of speaker or planned total", async () => {
    const { service } = setup();
    const all: CurrentAdmin = { ...director, conferenceScopeMode: "ALL" };
    const session = config.sessions[0], talk = { ...session.items[0], pages: 17 };
    const second = { ...talk, id: "b", start: "09:45", end: "10:00", speaker: "B" };
    const agenda = { ...five, sessions: [{ ...session, items: [talk, second] }] };
    await service.createExternal({ title: "外部", config: agenda }, all);
    const send = (data: unknown, version: number, admin: CurrentAdmin) =>
      service.patch("external:one", { area: "slides", data, version }, admin);
    const staff = { ...operator, externalBoardIds: ["one"] };
    await assert.rejects(send(first, 0, operator), ForbiddenException);
    await send(first, 0, staff);
    const next = { ...timing, live: { s: { ...timing.live.s, id: "b" } } };
    await service.patch("external:one", { area: "timing", version: 0, data: next }, all);
    await assert.rejects(send(first, 1, staff), ConflictException);
    const b = { ...first, itemId: "b", page: 2 };
    await send(b, 1, staff);
    const snapshot = await service.read("external:one", {}, staff);
    assert.deepEqual(snapshot.slides, { a: { page: 3, total: 20, speaker: "A", basePages: 17 },
      b: { page: 2, total: 20, speaker: "B", basePages: 17 } });
    const changed = { ...agenda, sessions: [{ ...session, items: [talk, { ...second, speaker: "C", pages: 15 }] }] };
    await service.patch("external:one", { area: "config", version: 1, data: changed }, all);
    const clock = { ...timer, externalBoardIds: ["one"] };
    await assert.rejects(send(b, 2, clock), ForbiddenException);
    await send({ ...b, total: 15 }, 2, clock);
    assert.deepEqual((await service.read("external:one", {}, staff)).slides, {
      a: { page: 3, total: 20, speaker: "A", basePages: 17 },
      b: { page: 2, total: 15, speaker: "C", basePages: 15 }
    });
    assert.deepEqual((await service.read("one", {}, all)).slides, {});
  });
});
