import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException, ConflictException, ForbiddenException, HttpException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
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
  const active = { slidesVersion: 7, selectedSid: "morning", selectedItem: "talk", done: false, granted: true };
  const agenda = {
    sid: "morning", itemId: "talk", enabled: true, speaker: "A", basePages: 15, roleVisible: [true, true, true, true, true],
    report: { page: 4, total: 15, speaker: "A", basePages: 15 } as Row | null, frameRoles: null as boolean[] | null
  };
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
    $queryRaw: (_sql: TemplateStringsArray, ...values: unknown[]) => {
      const query = Prisma.sql(_sql, ...values);
      if (!row || !board.pptVisible || !active.granted) return [];
      if (query.text.includes("WITH board AS")) return [agenda];
      if (query.text.includes("FROM \"wps_relays\" w")) {
        assert.ok(query.text.includes("admin_user_roles") && query.text.includes("admin_users"));
        assert.ok(query.text.includes(String(row.boardKey).startsWith("external:") ? "admin_external_board_grants" : "admin_conference_grants"));
        if (!query.values.includes(row.tokenHash) || !query.values.includes(row.keyHash)
          || !query.values.includes(row.boardKey) || !query.values.includes(row.adminUserId)
          || Number(row.expiresAt) <= Date.now() || Number(row.heartbeatAt) <= Date.now() - 15000) return [];
        return [{ ...active, ...board, seq: row.seq }];
      }
      return [{ enabled: agenda.frameRoles?.[4] !== false && agenda.roleVisible[4] !== false }];
    },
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
  return { board, active, agenda, record: () => row!, service: new WpsRelayService(prisma), peer: new WpsRelayService(prisma) };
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

// One white pixel, encoded as a grayscale JPEG.
const image = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8Af3//2Q==";
const viewer = { ...operator, id: "host", permissions: ["live-board:view"] };
const blank = { frameId: "" };
async function preview(boardKey = "one", position = slide) {
  const fixtures = setup(), { service } = fixtures;
  const { key, code } = await service.create(boardKey, {}, operator);
  const { token } = await service.pair({ code });
  const bearer = "Bearer " + token;
  await service.page(bearer, position);
  const read = (known = "") => service.read(boardKey, { key, known }, operator) as Promise<{ frameId: string; image?: string }>;
  const view = (role = 0, known = "", account: CurrentAdmin = director) => service.view(boardKey, { role, known }, account);
  const share = (frameId: string, extra: Row = {}, account: CurrentAdmin = operator) => service.share(boardKey,
    { frameId, sid: "morning", itemId: "talk", version: 7, key, ...extra }, account);
  const upload = async () => {
    assert.deepEqual(await service.frame(bearer, { ...position, image }), { accepted: true });
    const result = await read();
    assert.equal(result.image, image);
    assert.match(result.frameId, /^[a-f0-9]{32}$/);
    return result.frameId;
  };
  return { ...fixtures, read, view, share, upload, key, bearer };
}

describe("WPS current-slide images", () => {
  it("keeps a preview private until published and omits unchanged bytes and all credentials", async () => {
    const { upload, service, record, read, share, view, key } = await preview("external:one");
    const id = await upload();
    assert.ok(!JSON.stringify(record()).includes(image));
    assert.deepEqual(await service.read("external:one", { key }, operator), { status: "connected", ...slide });
    assert.deepEqual(await read(id), { status: "connected", ...slide, frameId: id });
    assert.deepEqual(await view(), blank);
    await assert.rejects(service.read("external:one", { key, known: "" }, { ...director, id: "other" }), ForbiddenException);
    assert.deepEqual(await share(id), { shared: true });
    const response = { frameId: id, sid: "morning", itemId: "talk", page: 4, total: 15 };
    assert.deepEqual(await view(), { ...response, image });
    assert.deepEqual(await view(4, id, operator), response);
    assert.deepEqual(await view(1, "", viewer), blank);
    await assert.rejects(view(4, "", viewer), ForbiddenException);
    await assert.rejects(view(0, "", operator), ForbiddenException);
    await assert.rejects(view(1, "", { ...viewer, externalBoardIds: [] }), ForbiddenException);
    await assert.rejects(view(-1), BadRequestException);
    await assert.rejects(view(0, "invalid"), BadRequestException);
    assert.deepEqual(await service.view("one", { role: 0, known: "" }, director), blank);
    await assert.rejects(share(id, {}, viewer), ForbiddenException);
    assert.deepEqual(await share("", {}, viewer), { shared: false });
    assert.deepEqual(await view(0, id), response);
    assert.deepEqual(await share(""), { shared: false });
    assert.deepEqual(await view(), blank);
    assert.equal((await read()).frameId, id);
    const publishing = share(id);
    await share("");
    assert.deepEqual(await publishing, { shared: false });
    assert.deepEqual(await view(), blank);
    await share(id);
    await service.close("external:one", { key }, operator);
    assert.deepEqual(await view(), blank);
  });

  it("checks operator, JPEG dimensions, sequence, content, meeting and live item", async () => {
    const { upload, service, bearer, share, agenda, view, key, active } = await preview();
    const oversized = Buffer.from(image.slice(23), "base64");
    oversized.writeUInt16BE(1601, oversized.indexOf(Buffer.from([255, 192])) + 5);
    const send = (extra: Row, auth = bearer) => service.frame(auth, { ...slide, image, ...extra });
    for (const bad of [{ image: null }, { image: "data:image/jpeg;base64,/9j/2Q==" }, { image: "data:image/png;base64,AAAA" },
      { image: "data:image/jpeg;base64," + oversized.toString("base64") }, { image: image.repeat(2000) },
      { image: "https://example.invalid/image.jpg" }, { filename: "deck.pptx" }]) {
      await assert.rejects(send(bad), BadRequestException);
    }
    await assert.rejects(send({}, "Bearer " + key), ForbiddenException);
    await assert.rejects(send({ seq: 2 }), ForbiddenException);
    await assert.rejects(send({ page: 3 }), ForbiddenException);
    await assert.rejects(send({ deck: "5555555555555555" }), ForbiddenException);
    const id = await upload();
    for (const extra of [{ version: 6 }, { sid: "later" }, { itemId: "other" }, { key: "q".repeat(43) }]) {
      assert.deepEqual(await share(id, extra), { shared: false });
    }
    agenda.enabled = false;
    assert.deepEqual(await share(id), { shared: false });
    agenda.enabled = true;
    agenda.report = { ...agenda.report, page: 3 };
    assert.deepEqual(await share(id), { shared: false });
    agenda.report = null;
    assert.deepEqual(await share(id), { shared: false });
    assert.deepEqual(await view(), blank);
    active.granted = false;
    await assert.rejects(send({}), ConflictException);
  });

  it("honors the meeting audience, visible roles and first page fallback, revoking on any source change", async () => {
    for (const change of ["speaker", "session", "roles", "page", "grant", "done", "stale", "hidden"]) {
      const { upload, board, agenda, active, record, share, view } = await preview("one", { ...slide, page: 1 });
      agenda.report = null;
      agenda.frameRoles = [false, true, true, true, true];
      agenda.roleVisible[3] = false;
      const id = await upload();
      assert.deepEqual(await share(id), { shared: true });
      assert.deepEqual(await view(), blank);
      assert.deepEqual(await view(3), blank);
      assert.equal((await view(1, "", viewer)).frameId, id);
      assert.equal((await view(2)).frameId, id);
      if (change === "speaker") active.selectedItem = "later";
      if (change === "session") active.selectedSid = "later";
      if (change === "roles") board.configVersion++;
      if (change === "page") active.slidesVersion++;
      if (change === "grant") active.granted = false;
      if (change === "done") active.done = true;
      if (change === "stale") record().heartbeatAt = new Date(0);
      if (change === "hidden") board.pptVisible = false;
      assert.deepEqual(await view(1, "", viewer), blank);
    }
  });

  it("never exposes disabled preview and clears it on stop, document change or page change", async () => {
    const { upload, agenda, read, service, bearer, share, view } = await preview();
    agenda.frameRoles = [true, true, true, true, false];
    await assert.rejects(upload(), ForbiddenException);
    assert.equal((await read()).frameId, "");
    agenda.frameRoles[4] = true;
    const id = await upload();
    await share(id);
    await service.frame(bearer, { ...slide, image: "" });
    assert.deepEqual(await view(), blank);
    assert.equal((await read()).frameId, "");
    await assert.rejects(upload(), ConflictException);
    const next = { ...slide, seq: 2 };
    await service.page(bearer, next);
    await service.frame(bearer, { ...next, image });
    assert.equal((await read()).image, image);
    await service.page(bearer, { ...slide, deck: "0123456789abcdef", seq: 3 });
    assert.equal((await read()).frameId, "");
    await service.page(bearer, { ...slide, seq: 4 });
    assert.equal((await read()).frameId, "");
    await service.frame(bearer, { ...slide, seq: 4, image });
    await service.page(bearer, { ...slide, page: 5, seq: 5 });
    assert.equal((await read()).frameId, "");
  });

  it("expires public and private previews independently despite ongoing page heartbeats", async t => {
    const now = Date.now();
    t.mock.method(Date, "now", () => now);
    const { upload, read, record, view, share, bearer, service } = await preview();
    const id = await upload();
    assert.deepEqual(await share(id), { shared: true });
    t.mock.method(Date, "now", () => now + 12001);
    assert.deepEqual(await view(), blank);
    assert.equal((await read()).frameId, id);
    for (let i = 0; i <= 4; i++) {
      t.mock.method(Date, "now", () => now + 12001 + i * 9000);
      await service.page(bearer, { ...slide, seq: i + 2 });
      record().heartbeatAt = new Date(Date.now());
      if (i < 4) assert.equal((await read()).frameId, id);
    }
    assert.equal((await read()).frameId, "");
  });
});
