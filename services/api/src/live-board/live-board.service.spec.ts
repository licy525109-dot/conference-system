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
  const prisma = {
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
        external.set(id, { id, configVersion: 0, timingVersion: 0, notesVersion: 0,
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
      create: ({ data }: { data: { conferenceId: string } }) => {
        if (rows.has(data.conferenceId)) throw new Prisma.PrismaClientKnownRequestError("duplicate", {
          code: "P2002", clientVersion: "test"
        });
        rows.set(data.conferenceId, { timingVersion: 0, timing: null, notesVersion: 0, notes: null, ...data });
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
      if (statement.text.includes('FROM "external_board_meetings" b WHERE b."id"')) {
        return external.has(id) ? [external.get(id)] : [];
      }
      if (!conferences.some(c => c.id === id)) return [];
      return [rows.get(id) ?? { configVersion: 0, timingVersion: 0, notesVersion: 0, timeVisible: false,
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

  it("rejects unsafe images, prototype keys, malformed clocks and overlapping items", async () => {
    const { patch } = setup();
    for (const bad of [
      { ...config, assets: { logo: "", cover: "", heart: "" } },
      { ...config, assets: { portraits: {} } },
      { ...config, assets: { logo: "", cover: "", heart: "", portraits: { A: "https://example.invalid/a.png" } } },
      { ...config, back: "data:image/svg+xml;base64,PHN2Zz4=" },
      { ...config, logo: "data:image/png;base64,PHN2Zz4=" },
      { ...config, roleVisible: [true, false] },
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
