import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException, ConflictException, ForbiddenException, HttpException } from "@nestjs/common";
import { GUARDS_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { AdminJwtAuthGuard } from "../admin/admin-jwt-auth.guard";
import { AdminPermissionGuard } from "../admin/admin-permission.guard";
import { CONFERENCE_SCOPED_ACCESS } from "../admin/conference-scope";
import type { CurrentAdmin } from "../admin/current-admin";
import { REQUIRED_ADMIN_PERMISSIONS } from "../admin/require-permissions.decorator";
import type { PrismaService } from "../prisma.service";
import { createSensitiveEndpointRateLimiter } from "../security/request-rate-limit";
import { WpsAdminController, WpsSenderController } from "./wps-relay.controller";
import { WpsRelayService } from "./wps-relay.service";

const operator: CurrentAdmin = {
  id: "staff", username: "operator", displayName: null, conferenceScopeMode: "ASSIGNED",
  conferenceIds: ["one"], externalBoardIds: ["one"], permissions: ["live-board:view", "live-board:ppt"]
};
const director = { ...operator, permissions: ["live-board:view", "live-board:direct"] };
const slide = { page: 4, total: 15, deck: "abcd0123456789ef", seq: 1 };
const empty = { page: 0, total: 0, deck: "", seq: 0 };
type Row = Record<string, unknown>;

function setup() {
  const board = { configVersion: 1, pptVisible: true };
  const readBoard = ({ select }: { select: Row }) => {
    assert.deepEqual(select, { configVersion: true, pptVisible: true });
    return board;
  };
  let row: Row | undefined;
  function matches(where: Row): boolean {
    if (!row) return false;
    return Object.entries(where).every(([k, v]) => {
      if (k === "OR") return (v as Row[]).some(matches);
      if (k === "expiresAt") return Number(row?.expiresAt) > Number((v as Row).gt);
      if (k === "seq" && typeof v === "object") return Number(row?.seq) > 0 && Number(row?.seq) < Number((v as Row).lt);
      return row?.[k] === v;
    });
  }
  const prisma = {
    liveBoard: { findUnique: readBoard },
    externalBoardMeeting: { findUnique: readBoard },
    $executeRaw: (_sql: TemplateStringsArray, ...values: unknown[]) => {
      const [adminUserId, boardKey, keyHash, codeHash, createdAt, expiresAt, cutoff] = values;
      if (row && Number(row.createdAt) > Number(cutoff)) return 0;
      row = { ...empty, adminUserId, boardKey, keyHash, codeHash, createdAt, expiresAt, heartbeatAt: null, tokenHash: null };
      return 1;
    },
    wpsRelay: {
      findFirst: ({ where, select }: { where: Row; select: Row }) => matches(where)
        ? Object.fromEntries(Object.keys(select).map(k => [k, row?.[k]])) : null,
      updateMany: ({ where, data }: { where: Row; data: Row }) => {
        if (!matches(where)) return { count: 0 };
        row = { ...row, ...data };
        return { count: 1 };
      },
      deleteMany: ({ where }: { where: Row }) => {
        if (!matches(where)) return { count: 0 };
        row = undefined;
        return { count: 1 };
      }
    }
  } as unknown as PrismaService;
  return { board, record: () => row!, service: new WpsRelayService(prisma), peer: new WpsRelayService(prisma) };
}

describe("WPS page relay", () => {
  it("enforces viewer authentication, PPT permission and independent per-account board access", async () => {
    assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, WpsAdminController), [AdminJwtAuthGuard, AdminPermissionGuard]);
    assert.deepEqual(Reflect.getMetadata(REQUIRED_ADMIN_PERMISSIONS, WpsAdminController), ["live-board:view"]);
    assert.equal(Reflect.getMetadata(CONFERENCE_SCOPED_ACCESS, WpsAdminController), true);
    assert.equal(Reflect.getMetadata(PATH_METADATA, WpsSenderController), "live-board-wps");
    const { board, service } = setup();
    for (const permissions of [["live-board:ppt"], ["live-board:view"], ["live-board:view", "live-board:time"]]) {
      await assert.rejects(service.create("one", {}, { ...operator, permissions }), ForbiddenException);
    }
    await assert.rejects(service.create("external:one", {}, { ...operator, externalBoardIds: [] }), ForbiddenException);
    await assert.rejects(service.create("two", {}, { ...operator, permissions: ["*"] }), ForbiddenException);
    await assert.rejects(service.create("one", { data: {} }, operator), BadRequestException);
    const { key } = await service.create("external:one", {}, operator);
    await assert.rejects(service.read("one", { key }, operator), ForbiddenException);
    await assert.rejects(service.read("external:one", { key }, { ...director, id: "other" }), ForbiddenException);
    await assert.rejects(service.close("external:one", { key }, { ...operator, id: "other" }), ForbiddenException);
    board.pptVisible = false;
    await assert.rejects(service.read("external:one", { key }, operator), ForbiddenException);
    await assert.rejects(service.create("one", {}, operator), ForbiddenException);
    assert.deepEqual(await service.close("external:one", { key }, director), { closed: true });
    board.configVersion = 0;
    await assert.rejects(service.create("one", {}, director), ForbiddenException);
  });

  it("stores no bearer credentials, redeems once across workers and revokes both ends on close", async () => {
    const { record, service, peer } = setup();
    const { key, code, expiresIn } = await service.create("one", {}, operator);
    assert.equal(expiresIn, 180);
    assert.ok(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$/.test(code) && /^[\w-]{43}$/.test(key));
    assert.ok(!JSON.stringify(record()).includes(code) && !JSON.stringify(record()).includes(key));
    assert.deepEqual(await peer.read("one", { key }, operator), { status: "waiting", ...empty });
    const { token } = await peer.pair({ code });
    assert.ok(/^[\w-]{43}$/.test(token) && !JSON.stringify(record()).includes(token));
    assert.equal(record().codeHash, null);
    await assert.rejects(service.pair({ code }), ForbiddenException);
    await assert.rejects(service.read("one", { key: token }, operator), ForbiddenException);
    await assert.rejects(service.page("Bearer " + key, slide), ForbiddenException);
    assert.deepEqual(await service.read("one", { key }, operator), { status: "connected", ...empty });
    const bearer = "Bearer " + token;
    assert.deepEqual(await service.page(bearer, slide), { accepted: true });
    assert.deepEqual(await peer.read("one", { key }, operator), { status: "connected", ...slide });
    await service.close("one", { key }, operator);
    await assert.rejects(peer.page(bearer, slide), ForbiddenException);
    await assert.rejects(service.read("one", { key }, operator), ForbiddenException);
  });

  it("accepts identical retries but rejects wrong sequence, malformed fields and arbitrary content", async () => {
    const { service } = setup();
    const { key, code } = await service.create("one", {}, operator);
    const { token } = await service.pair({ code });
    const bearer = "Bearer " + token;
    for (const invalid of [{ deck: "file.pptx" }, { deck: "" }, { page: 0 }, { page: 16 }, { total: 10000 },
      { total: "15" }, { page: 3.3 }, { seq: 0 }, { seq: 2147483648 }, { name: "hidden" }]) {
      await assert.rejects(service.page(bearer, { ...slide, ...invalid }), BadRequestException);
    }
    await assert.rejects(service.page(bearer, { ...slide, seq: 2 }), ConflictException);
    await service.page(bearer, slide);
    await service.page(bearer, slide);
    await assert.rejects(service.page(bearer, { ...slide, page: 5 }), ConflictException);
    await service.page(bearer, { ...empty, seq: 3 });
    await assert.rejects(service.page(bearer, slide), ConflictException);
    assert.deepEqual(await service.read("one", { key }, operator), { status: "connected", ...empty });
  });

  it("expires pending and paired channels, hides stale data and rotates the channel atomically", async () => {
    const { service, record } = setup();
    const old = await service.create("one", {}, operator);
    await assert.rejects(service.create("one", {}, operator), e => e instanceof HttpException && e.getStatus() === 429);
    record().expiresAt = new Date(0);
    await assert.rejects(service.pair({ code: old.code }), ForbiddenException);
    await assert.rejects(service.read("one", { key: old.key }, operator), ForbiddenException);
    record().createdAt = new Date(0);
    const { key, code } = await service.create("one", {}, operator);
    const { token } = await service.pair({ code });
    const expires = Number(record().expiresAt);
    assert.ok(expires > Date.now() + 28_799_000 && expires <= Date.now() + 28_800_000);
    await service.page("Bearer " + token, slide);
    record().heartbeatAt = new Date(Date.now() - 15001);
    assert.deepEqual(await service.read("one", { key }, operator), { status: "stale", ...empty });
    await service.page("Bearer " + token, slide);
    assert.deepEqual(await service.read("one", { key }, operator), { status: "connected", ...slide });
    assert.equal(Number(record().expiresAt), expires);
    record().expiresAt = new Date(0);
    await assert.rejects(service.page("Bearer " + token, slide), ForbiddenException);
    await assert.rejects(service.close("one", { key }, operator), ForbiddenException);
  });

  it("limits pairing attempts across case and slash variants separately from authenticated page traffic", () => {
    const limiter = createSensitiveEndpointRateLimiter();
    let accepted = 0, limited = 0;
    const response = { setHeader() {}, status(status: number) { return { json() { limited = status; } }; } };
    const post = (path: string) => limiter({ method: "POST", path, socket: {}, ip: "192.0.2.3" }, response, () => accepted++);
    for (let i = 0; i < 13; i++) post(i % 2 ? "/api/live-board-wps/pair" : "/API/LIVE-BOARD-WPS/PAIR/");
    assert.equal(accepted, 12);
    assert.equal(limited, 429);
    post("/api/live-board-wps/page");
    assert.equal(accepted, 13);
  });
});
