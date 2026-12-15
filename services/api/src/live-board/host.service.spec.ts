import "reflect-metadata";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { AdminJwtAuthGuard } from "../admin/admin-jwt-auth.guard";
import { AdminPermissionGuard } from "../admin/admin-permission.guard";
import { CONFERENCE_SCOPED_ACCESS } from "../admin/conference-scope";
import type { CurrentAdmin } from "../admin/current-admin";
import { REQUIRED_ADMIN_PERMISSIONS } from "../admin/require-permissions.decorator";
import type { PrismaService } from "../prisma.service";
import { HostController } from "./host.controller";
import { HostService } from "./host.service";
import { hostRequest } from "./host.validation";

const viewer: CurrentAdmin = {
  id: "op", username: "op", displayName: null, permissions: ["live-board:view"],
  conferenceScopeMode: "ASSIGNED", externalBoardIds: ["ex"], conferenceIds: ["event"]
};
const director = { ...viewer, permissions: ["live-board:view", "live-board:direct"] };
const target = { sid: "s", itemId: "a", speaker: "A", title: "分享" };
const script = { script: "下一版", summary: "记录", rounds: [], version: 0 };
const page = { image: "", text: "课件标题" };
const ref = { deckVersion: 0, pages: [page], name: "参考" };

function setup(host = false) {
  const state = {
    matched: true, hostAiEnabled: false, changed: 1, writes: 0, script: "原稿", version: 0, deckVersion: 0,
    quote: "", pages: 0, name: "", page, doc: null as object | null
  };
  const db = {
    adminUserRole: { findFirst(args: { where: object }) {
      assert.deepEqual(args.where, { adminUserId: "op", adminUser: { enabled: true },
        role: { code: "LIVE_BOARD_HOST", enabled: true, system: true } });
      return host ? { id: "r" } : null;
    } },
    $transaction(fn: (tx: object) => unknown) { return fn(db); },
    $queryRaw() { return state.matched ? [state] : []; },
    $executeRaw() { state.writes++; return state.changed; }
  };
  return { service: new HostService(db as unknown as PrismaService), state };
}

describe("host materials", () => {
  it("checks the board grant and enabled host role, not just general view or timing access", async () => {
    assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, HostController), [AdminJwtAuthGuard, AdminPermissionGuard]);
    assert.deepEqual(Reflect.getMetadata(REQUIRED_ADMIN_PERMISSIONS, HostController), ["live-board:view"]);
    assert.equal(Reflect.getMetadata(CONFERENCE_SCOPED_ACCESS, HostController), true);
    const { service } = setup();
    assert.deepEqual(await service.handle("event", "access", {}, viewer), { allowed: false });
    for (const action of ["read", "save", "deck", "page", "ai"]) {
      for (const key of ["event", "external:ex"]) {
        await assert.rejects(service.handle(key, action, target, {
          ...viewer, permissions: ["live-board:view", "live-board:time", "live-board:ppt", "live-board:notes"]
        }), ForbiddenException);
      }
      for (const key of ["ex", "external:event"]) {
        await assert.rejects(service.handle(key, action, target, director), ForbiddenException);
      }
    }
    const host = setup(true).service;
    assert.deepEqual(await host.handle("external:ex", "access", {}, viewer), { allowed: true });
    await assert.rejects(host.handle("event", "read", target, { ...viewer, permissions: [] }), ForbiddenException);
  });

  it("starts with the base script, returns lightweight polls, rejects missing or reassigned agenda items", async () => {
    const { service, state } = setup(true);
    assert.deepEqual(await service.handle("event", "read", target, viewer), {
      version: 0, deckVersion: 0, direct: false, aiEnabled: false, quote: "", deck: { name: "", pages: 0 },
      doc: { script: "原稿", summary: "", rounds: [], history: [] }
    });
    state.quote = "已确认";
    assert.deepEqual(await service.handle("event", "read", { ...target, version: 0, deckVersion: 0 }, director),
      { version: 0, deckVersion: 0, direct: true, aiEnabled: false, quote: "已确认" });
    state.matched = false;
    await assert.rejects(service.handle("event", "save", { ...target, ...script }, viewer), ConflictException);
    assert.equal(state.writes, 0);
  });

  it("requires a server-side meeting opt-in and explicit approval for each generation", async () => {
    const { service, state } = setup(true);
    const draft = { ...target, type: "script", confirmed: true, hostAiEnabled: true };
    await assert.rejects(service.handle("external:ex", "ai", draft, director), ForbiddenException);
    state.hostAiEnabled = true;
    const result = await service.handle("external:ex", "read", target, viewer);
    assert("aiEnabled" in result && result.aiEnabled);
    await assert.rejects(service.handle("external:ex", "ai", { ...draft, confirmed: false }, viewer), BadRequestException);
    await assert.rejects(service.handle("external:ex", "ai", { ...target, type: "summary" }, director), BadRequestException);
  });

  it("keeps server-owned script history and detects both preexisting changes and racing writers", async () => {
    const { service, state } = setup(true);
    state.doc = { ...script, script: "原稿", history: Array.from({ length: 8 }, (_, i) => ({ script: String(i), at: i })) };
    const save = (version: number) => service.handle("event", "save", { ...target, ...script, version, history: [] }, viewer);
    const result = await save(0);
    assert("doc" in result && result.doc);
    assert.equal(result.doc.history[0].script, "原稿");
    assert.equal(result.doc.history.length, 8);
    assert.equal(result.version, 1);
    state.version = 1;
    await assert.rejects(save(0), ConflictException);
    assert.equal(state.writes, 1);
    state.changed = 0;
    await assert.rejects(save(1), ConflictException);
    await assert.rejects(service.handle("event", "deck", { ...target, ...ref }, viewer), ConflictException);
  });

  it("reads single reference pages by deck revision, rejects invalid or oversized payloads", async () => {
    const { service, state } = setup(true);
    state.version = 17;
    assert.deepEqual(await service.handle("event", "deck", { ...target, ...ref }, viewer),
      { deckVersion: 1, deck: { name: "参考", pages: 1 } });
    state.deckVersion = 1;
    const get = (deckVersion: number) => service.handle("event", "page", { ...target, deckVersion, page: 1 }, viewer);
    await assert.rejects(get(0), ConflictException);
    assert.deepEqual(await get(1), page);
    for (const pages of [[{ image: "https://example.invalid", text: "" }], [{ image: "", text: "" }],
      [{ ...page, text: "a".repeat(3001) }], Array(301).fill(page)]) {
      assert.throws(() => hostRequest("deck", { ...target, ...ref, pages }), BadRequestException);
    }
    for (const invalid of [{ rounds: Array(41).fill({}) }, { script: "a".repeat(12001) }, { version: -1 }, { summary: "\0" }]) {
      assert.throws(() => hostRequest("save", { ...target, ...script, ...invalid }), BadRequestException);
    }
    assert.throws(() => hostRequest("ai", { ...target, type: "script", confirmed: true, next: {} }), BadRequestException);
    assert.throws(() => hostRequest("ai", { ...target, type: "publish", confirmed: true }), BadRequestException);
  });
});
