import assert from "node:assert/strict";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";

const draft = {
  title: "【测试】嘉宾会务安排", description: "请输入报名姓名", theme: "jade",
  codeLabel: "嘉宾编号", requireCode: false, nameColumn: 0, codeColumn: 1,
  headers: ["姓名", "编号", "晚宴地点", "桌号", "角色", "议程", "内部备注"],
  fields: [
    { column: 3, label: "您的桌号", kind: "highlight" },
    { column: 2, label: "晚宴地点", kind: "normal" },
    { column: 4, label: "角色", kind: "normal" },
    { column: 5, label: "参与议程", kind: "agenda" }
  ],
  rows: [
    ["测试同名", "0001", "云厅", "01桌", "主持人", "09:00 开场\n14:00 圆桌", "仅后台甲"],
    ["测试同名", "0002", "月厅", "02桌", "主讲人", "10:00 主旨演讲", "仅后台乙"],
    ["测试嘉宾", "0003", "星厅", "03桌", "", "16:00 交流", "仅后台丙"]
  ]
};

const base = "/api/admin/guest-lookups";
const view = "guest-lookup:view", write = "guest-lookup:write";
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=";
const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8Af3//2Q==";
const appearance = {
  layout: "artwork", logo: png, cover: jpeg, primary: "#113355", accent: "#FEAA22", ink: "#092042",
  background: "#FFFFFF", buttonText: "查看我的日程", eyebrow: "会务查询", footer: "如有疑问请联系会务组",
  align: "center", font: "sans", radius: 12
};
type RequestOptions = { token?: string; body?: unknown; method?: string; status?: number };

test("guest lookup API with isolated PostgreSQL", {
  skip: !process.env.GUEST_LOOKUP_TEST_DATABASE_URL, timeout: 120_000
}, async t => {
  const url = new URL(process.env.GUEST_LOOKUP_TEST_DATABASE_URL!);
  assert.ok(["postgresql:", "postgres:"].includes(url.protocol));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  assert.equal(url.pathname, "/guest_lookup_test");
  assert.ok(!url.searchParams.has("host"));
  process.env.DATABASE_URL = url.toString();
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = randomBytes(48).toString("hex");
  const req = createRequire(resolve("services/api/package.json"));
  const { NestFactory } = req("@nestjs/core"), { AppModule } = req("./dist/app.module.js");
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix("api");
  app.use(req("./dist/security/request-rate-limit.js").createSensitiveEndpointRateLimiter());
  const parseLookupJson = req("express").json({ limit: "5mb" });
  app.use("/api/admin/guest-lookups", (request: unknown, response: { setHeader(key: string, value: string): void }, next: () => void) => {
    response.setHeader("Cache-Control", "private, no-store");
    parseLookupJson(request, response, next);
  });
  app.use("/api/guest-lookup-assets", req("express").static(resolve("apps/admin/dist/assets")));
  await app.listen(0, "127.0.0.1");
  const origin = await app.getUrl(), db = new PrismaClient();
  const adminIds: string[] = [], roleIds: string[] = [], lookupIds: string[] = [];
  const suffix = randomBytes(6).toString("hex");

  function request(path: string, { token, body, method = body === undefined ? "GET" : "POST" }: RequestOptions) {
    return fetch(origin + path, {
      method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body)
    });
  }

  async function call(path: string, options: RequestOptions = {}) {
    const response = await request(path, options);
    const payload = await response.json();
    const expected = options.status ?? (options.body !== undefined && !options.method ? 201 : 200);
    assert.equal(response.status, expected, `${path}: ${payload.message}`);
    if (response.ok) {
      assert.equal(payload.code, "OK");
      if (path.startsWith("/api/guest-lookups/")) {
        assert.match(response.headers.get("cache-control") || "", /no-store/);
        assert.ok(Number(response.headers.get("ratelimit-limit")) > 0);
      }
    }
    return payload.data;
  }

  async function login(label: string, permissions: string[], conferenceScopeMode: "ALL" | "ASSIGNED" = "ALL") {
    const username = `lookup-${label}-${suffix}`;
    const password = randomBytes(24).toString("hex"), salt = randomBytes(16).toString("hex");
    const passwordHash = ["pbkdf2", "sha512", 10000, salt, pbkdf2Sync(password, salt, 10000, 64, "sha512").toString("hex")].join("$");
    const role = await db.role.create({ data: {
      code: username, name: "测试查询权限", permissions: { create: permissions.map(code => ({ permission: { connect: { code } } })) }
    } });
    roleIds.push(role.id);
    const admin = await db.adminUser.create({ data: {
      username, passwordHash, conferenceScopeMode, roles: { create: { roleId: role.id } }
    } });
    adminIds.push(admin.id);
    return (await call("/api/admin/auth/login", { body: { username, password } })).token as string;
  }

  function businessCounts() {
    return db.$transaction([
      db.order.count(), db.payment.count(), db.registration.count(), db.user.count(),
      db.checkinLog.count(), db.externalCheckinAttendee.count(), db.guestScheduleAssignment.count()
    ]);
  }

  try {
    const before = await businessCounts();
    await app.get(req("./dist/admin/admin-access.service.js").AdminAccessService).ensureBuiltInAccess();
    const manager = await login("manager", [view, write]), viewer = await login("viewer", [view]);
    const scoped = await login("scoped", [view, write], "ASSIGNED"), writeOnly = await login("write-only", [write]);

    async function create(content = draft, publish = true) {
      const item = await call(base, { token: manager, body: { draft: content, publish } });
      lookupIds.push(item.id);
      assert.equal(item.enabled, publish);
      assert.match(item.publicPath, /^\/api\/guest-lookups\/[A-Za-z0-9_-]{32}\/page$/);
      const path = item.publicPath.slice(0, -"/page".length);
      return { item, admin: `${base}/${item.id}`, path, query: `${path}/query` };
    }

    await t.test("every admin action requires the appropriate grants and global scope", async () => {
      const { item, admin } = await create();
      const summary = (await call(base, { token: viewer })).items.find((row: { id: string }) => row.id === item.id);
      assert.equal(summary.title, draft.title);
      assert.ok(!("draft" in summary));
      assert.deepEqual((await call(admin, { token: viewer })).draft.rows, draft.rows);
      for (const token of [undefined, scoped, writeOnly, viewer]) {
        const status = token ? 403 : 401;
        if (token !== viewer) {
          await call(base, { token, status });
          await call(admin, { token, status });
        }
        await call(base, { token, status, body: { draft, publish: true } });
        await call(admin, { token, status, method: "PATCH", body: { revision: item.revision, draft, publish: false } });
        await call(`${admin}/pause`, { token, status, body: { revision: item.revision } });
      }
      assert.equal((await call(admin, { token: manager })).revision, item.revision);
    });

    await t.test("unsafe field mappings, duplicate identities and missing codes cannot be published", async () => {
      const { item, admin, path } = await create();
      const { version } = await call(path);
      const [first, second, unique] = draft.rows;
      for (const change of [
        { codeColumn: -1 },
        { rows: [first, [second[0], "", ...second.slice(2)]] },
        { rows: [first, [second[0], first[1], ...second.slice(2)]] },
        { requireCode: true, rows: [[unique[0], "", ...unique.slice(2)]] },
        { rows: [] },
        ...[0, 1, 10].map(column => ({ fields: [{ ...draft.fields[0], column }] }))
      ]) {
        await call(admin, { token: manager, method: "PATCH", status: 400,
          body: { draft: { ...draft, ...change }, publish: true, revision: item.revision } });
      }
      assert.equal((await call(path)).version, version);
      assert.equal((await call(admin, { token: manager })).revision, item.revision);
    });

    await t.test("QR landing page loads built assets and metadata contains no roster or mappings", async () => {
      const { item, path } = await create();
      const page = await fetch(origin + item.publicPath);
      assert.equal(page.status, 200);
      assert.match(page.headers.get("cache-control") || "", /no-store/);
      const html = await page.text();
      const js = html.match(/src="(\/api\/guest-lookup-assets\/[^"]+\.js)"/);
      assert.ok(js);
      assert.equal((await fetch(origin + js[1])).status, 200);
      const meta = await call(path);
      const { title, description, theme, requireCode, codeLabel } = draft;
      assert.ok(Number.isInteger(meta.version));
      assert.deepEqual(meta, { title, description, theme, requireCode, codeLabel, version: meta.version });
      await call("/api/guest-lookups/invalid", { status: 404 });
    });

    await t.test("exact names only, duplicate challenge, selected values in configured order and no empty fields", async () => {
      const { path, query } = await create();
      const { version } = await call(path);
      const ask = (name: string, code?: string) => call(query, { body: { version, name, code } });
      assert.deepEqual(await ask("同名"), { status: "notFound" });
      assert.deepEqual(await ask("测试同名"), { status: "needCode" });
      assert.deepEqual(await ask("测试同名", "0003"), { status: "notFound" });
      assert.deepEqual(await ask("测试同名", "1"), { status: "notFound" });
      for (const row of draft.rows) {
        const matched = await ask(row[0], row[0] === "测试同名" ? row[1] : undefined);
        const items = draft.fields.filter(f => row[f.column]).map(({ column, label, kind }) => ({ label, kind, value: row[column] }));
        assert.deepEqual(matched, { status: "matched", result: { name: row[0], items } });
      }
    });

    await t.test("mandatory verification does not reveal unknown names and is isolated by link", async () => {
      const a = await create();
      const b = await create({ ...draft, title: "第二场", requireCode: true,
        rows: [["测试嘉宾", "0987", "湖厅", "08桌", "嘉宾", "19:00 晚宴", "仅后台丁"]] });
      assert.notEqual(a.path, b.path);
      const { version } = await call(b.path);
      for (const name of ["测试嘉宾", "不存在的人"]) {
        assert.deepEqual(await call(b.query, { body: { version, name } }), { status: "needCode" });
        assert.deepEqual(await call(b.query, { body: { version, name, code: "0003" } }), { status: "notFound" });
      }
      const result = await call(b.query, { body: { version, name: "测试嘉宾", code: "0987" } });
      assert.equal(result.result.items[0].value, "08桌");
      const original = await call(a.query, { body: { version: (await call(a.path)).version, name: "测试嘉宾" } });
      assert.equal(original.result.items[0].value, "03桌");
    });

    await t.test("draft saves preserve the live snapshot, republishing invalidates old forms and pause blocks reads", async () => {
      const { item, admin, path, query } = await create(draft, false);
      const patch = (revision: number, content: typeof draft, publish: boolean) =>
        call(admin, { token: manager, method: "PATCH", body: { revision, draft: content, publish } });
      const name = "测试嘉宾";
      await call(path, { status: 404 });
      await call(query, { body: { name, version: 1 }, status: 404 });
      const live = await patch(item.revision, draft, true);
      const meta = await call(path);
      const changed = { ...draft, title: "临时调整", codeColumn: -1, rows: [[name, "", "星厅", "09桌", "", "", "仅后台戊"]] };
      const pending = await patch(live.revision, changed, false);
      assert.equal(pending.enabled, true);
      assert.deepEqual((await call(admin, { token: manager })).draft.rows, changed.rows);
      assert.deepEqual(await call(path), meta);
      const oldForm = { name, version: meta.version };
      assert.equal((await call(query, { body: oldForm })).result.items[0].value, "03桌");
      const updated = await patch(pending.revision, changed, true);
      assert.equal(updated.publicPath, item.publicPath);
      await call(query, { body: oldForm, status: 409 });
      const { version } = await call(path);
      assert.notEqual(version, meta.version);
      assert.equal((await call(query, { body: { name, version } })).result.items[0].value, "09桌");
      assert.deepEqual(await call(query, { body: { name: "测试同名", version, code: "0001" } }), { status: "notFound" });
      await call(`${admin}/pause`, { token: manager, body: { revision: pending.revision }, status: 409 });
      const paused = await call(`${admin}/pause`, { token: manager, body: { revision: updated.revision } });
      assert.equal(paused.enabled, false);
      await call(path, { status: 404 });
      await call(query, { body: { name, version }, status: 404 });
      assert.equal((await patch(paused.revision, changed, true)).publicPath, item.publicPath);
      assert.equal((await call(path)).title, changed.title);
    });

    await t.test("appearance is local to a page and publication, never sent in the list or personal result", async () => {
      const branded = { ...draft, appearance };
      const { item, path, query, admin } = await create(branded);
      const other = await create();
      const live = await call(path);
      assert.deepEqual(live.appearance, appearance);
      const restyled = { ...appearance, cover: png, logo: "", layout: "banner", buttonText: "查询新安排" };
      const updated = { ...draft, title: "测试调整", requireCode: true, appearance: restyled };
      const save = (revision: number, publish: boolean, content: typeof draft) => call(admin, {
        token: manager, method: "PATCH", body: { revision, publish, draft: content }
      });
      const pending = await save(item.revision, false, updated);
      assert.deepEqual((await call(admin, { token: viewer })).draft.appearance, restyled);
      assert.deepEqual(await call(path), live);
      const summary = (await call(base, { token: viewer })).items.find((row: { id: string }) => row.id === item.id);
      assert.equal(summary.liveTitle, draft.title);
      assert.equal(summary.title, updated.title);
      assert.doesNotMatch(JSON.stringify(summary), /appearance|data:image/);
      const ask = (version: number, code?: string) => call(query, { body: { version, name: "测试嘉宾", code } });
      assert.equal((await ask(live.version)).status, "matched");
      const published = await save(pending.revision, true, updated);
      assert.equal(published.publicPath, item.publicPath);
      const meta = await call(path);
      assert.deepEqual(meta.appearance, restyled);
      assert.deepEqual(await ask(meta.version), { status: "needCode" });
      const result = await ask(meta.version, "0003");
      assert.equal(result.status, "matched");
      assert.doesNotMatch(JSON.stringify(result), /appearance|data:image/);
      assert.ok(!("appearance" in await call(other.path)));
      await save(published.revision, true, draft);
      assert.ok(!("appearance" in await call(path)));
    });

    await t.test("malformed, oversized or mislabeled images fail without replacing the draft or live page", async () => {
      const { item, path, admin } = await create();
      const changedPng = (offset: number, value: number) => {
        const bytes = Buffer.from(png.split(",")[1], "base64");
        bytes.writeUInt32BE(value, offset);
        return "data:image/png;base64," + bytes.toString("base64");
      };
      const invalid = [
        { cover: "" }, { cover: "https://example.invalid/cover.png" }, { logo: "data:image/svg+xml;base64,AAAA" },
        { cover: png.replace("image/png", "image/jpeg") }, { logo: jpeg.replace("image/jpeg", "image/png") },
        { cover: changedPng(0, 0) }, { logo: changedPng(12, 0) }, { cover: changedPng(16, 2049) },
        { logo: changedPng(20, 1025) }, { logo: "data:image/png;base64," + Buffer.alloc(80 * 1024 + 1).toString("base64") }
      ];
      for (const [i, change] of invalid.entries()) {
        await call(admin, { token: manager, method: "PATCH", status: 400, body: {
          revision: item.revision, publish: i % 2 === 0, draft: { ...draft, appearance: { ...appearance, ...change } }
        } });
      }
      assert.equal((await call(admin, { token: viewer })).revision, item.revision);
      assert.ok(!("appearance" in await call(path)));
    });

    await t.test("only one concurrent publisher can replace a revision and its matching result set", async () => {
      const { item, admin, path, query } = await create();
      const responses = await Promise.all(["甲", "乙"].map(label => request(admin, {
        token: manager, method: "PATCH", body: { revision: item.revision, publish: true, draft: {
          ...draft, title: `会议${label}`, rows: [["测试嘉宾", "0789", "星厅", `${label}桌`, "", "", ""]]
        } }
      })));
      assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
      const winner = responses[0].ok ? "甲" : "乙";
      const { version, title } = await call(path);
      assert.equal(title, `会议${winner}`);
      const matched = await call(query, { body: { version, name: "测试嘉宾" } });
      assert.equal(matched.result.items[0].value, `${winner}桌`);
      assert.equal((await call(admin, { token: manager })).draft.title, title);
    });

    await t.test("a full roster is searchable and repeated code attempts are limited per name, not per venue", async () => {
      const rows = Array.from({ length: 5000 }, (_, i) => [`测试嘉宾${i}`, "0018", "湖厅", "01桌", "", "上午分享", ""]);
      const { item, path, query } = await create({ ...draft, rows, requireCode: true });
      assert.equal(item.publishedCount, 5000);
      const { version } = await call(path);
      for (let i = 0; i < 12; i++) {
        const result = await call(query, { body: { version, name: "测试嘉宾0", code: "0000" } });
        assert.equal(result.status, "notFound");
      }
      await call(query, { body: { version, name: "测试嘉宾０", code: "0000" }, status: 429 });
      const last = await call(query, { body: { version, name: "测试嘉宾4999", code: "0018" } });
      assert.equal(last.result.name, "测试嘉宾4999");
    });

    await t.test("management is audited without guest details and other business tables are untouched", async () => {
      const logs = await db.auditLog.findMany({ where: { entityId: { in: lookupIds } } });
      assert.ok(logs.length > 0);
      assert.doesNotMatch(JSON.stringify(logs), /测试同名|仅后台甲|星厅|主旨演讲/);
      assert.deepEqual(await businessCounts(), before);
    });
  } finally {
    try {
      await db.auditLog.deleteMany({ where: { adminUserId: { in: adminIds } } });
      await db.guestLookup.deleteMany({ where: { id: { in: lookupIds } } });
      await db.adminUser.deleteMany({ where: { id: { in: adminIds } } });
      await db.role.deleteMany({ where: { id: { in: roleIds } } });
    } finally {
      await db.$disconnect();
      await app.close();
    }
  }
});
