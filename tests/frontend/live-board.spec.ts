import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 960 } });
test("conference board separates access, synchronizes live time and preserves local rehearsal", async ({
  browser,
}) => {
  const state: Record<string, unknown> = {
    config: null,
    timing: null,
    notes: null,
    configVersion: 0,
    timingVersion: 0,
    notesVersion: 0,
  };
  const writes: string[] = [];
  let revoke = false,
    conflict = false;
  const errors: string[] = [];
  const base = process.env.BOARD_TEST_URL || "http://localhost:5174";
  const open = async (job: string, scope = "ASSIGNED") => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(
      () => window.top === window && localStorage.setItem("conference_admin_token", "local-board-fixture"),
    );
    const direct = job === "direct";
    const permissions = { direct, time: direct || job === "time", notes: direct || job === "notes" };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      const send = (data: unknown) => route.fulfill({ json: { code: "OK", data } });
      if (path.endsWith("/auth/me"))
        return send({
          admin: {
            id: job,
            username: job,
            displayName: "现场测试",
            permissions: job === "denied" ? [] : ["live-board:view", "live-board:" + job],
            conferenceScopeMode: scope,
            conferenceIds: ["meeting"],
          },
        });
      if (path.endsWith("/live-board")) return send([{ id: "meeting", title: "测试会议" }]);
      if (path.endsWith("/live-board/meeting")) {
        if (job === "time" && revoke) return route.fulfill({ status: 403, json: { message: "denied" } });
        if (route.request().method() === "PATCH") {
          const { area, version, data } = route.request().postDataJSON();
          writes.push(job + ":" + area);
          if ((area === "notes" && conflict) || version !== state[area + "Version"])
            return route.fulfill({ status: 409, json: { message: "conflict" } });
          state[area] = data;
          state[area + "Version"] = Number(version) + 1;
          return send({ version: state[area + "Version"], serverTime: Date.now() });
        }
        const snapshot: Record<string, unknown> = { serverTime: Date.now(), permissions };
        for (const area of ["timing", "notes", "config"]) {
          const key = area + "Version",
            hidden = area === "notes" && !permissions.notes;
          snapshot[key] = hidden ? 0 : state[key];
          if (url.searchParams.get(key) !== String(snapshot[key])) snapshot[area] = hidden ? null : state[area];
        }
        return send(snapshot);
      }
      return send({ config: {}, items: [] });
    });
    await page.goto(base + (job === "view" ? "/#/dashboard" : "/#/live-board"));
    return { page, frame: page.frameLocator("iframe[title=会议现场看板]") };
  };
  const director = await open("direct", "ALL");
  const f = director.frame;
  await expect(f.locator("#createBoard")).toBeVisible();
  await f.locator("#createBoard").click();
  await f.locator(".decision button[value=accept]").click();
  await expect(f.locator("#count")).toBeVisible();
  await expect.poll(() => state.configVersion).toBe(1);

  await expect(f.locator("#count")).toHaveText("30:00");
  const hold = state.timingVersion;
  await f.locator("[data-act=mode]").click();
  for (const [after, point] of [
    [900, 900],
    [1200, 600],
    [1500, 300],
    [1620, 180],
    [1800, 0],
    [1920, -1],
  ]) {
    await f.locator('[data-act="jump:' + after + '"]').click();
    await expect(f.locator("#timeAlert")).toHaveAttribute("data-point", String(point));
    await f.locator("[data-dismiss]").click();
  }
  await f.locator("[data-act=mode]").click();
  expect(state.timingVersion).toBe(hold);
  const [host, timer, editor] = await Promise.all([open("view"), open("time"), open("notes")]);
  await expect(host.frame.locator("#hostCue")).toBeVisible();
  await expect(host.frame.locator("[data-act=start]")).toHaveCount(0);
  await expect(timer.frame.locator("[data-act=agenda]")).toHaveCount(0);
  await expect(editor.frame.locator("[data-act=start]")).toHaveCount(0);
  await expect(timer.frame.locator("#bill")).toBeVisible();
  await editor.frame.locator("#original").fill("现场摘录");
  await timer.frame.locator("[data-act=start]").click();
  await expect(host.frame.locator("#phase")).toHaveText("计时中");
  await expect(editor.frame.locator("#phase")).toHaveText("计时中");

  await expect(editor.frame.locator("#original")).toHaveValue("现场摘录");
  await expect.poll(() => state.notesVersion).toBe(1);
  await timer.frame.locator("[data-act=start]").click();
  await expect(f.locator("#phase")).toHaveText("计时暂停");
  await f.locator("[data-act=roles]").click();
  await f.locator('[data-role-visible="1"]').uncheck();
  await f.locator("#saveConfig").click();
  await expect(host.frame.locator(".oneRole")).toHaveText("只读展示");
  await expect(host.frame.locator("[data-act=roles]")).toHaveCount(0);
  conflict = true;
  await editor.frame.locator("#draft").fill("保留输入");
  await expect(editor.page.getByText("查看并复制待保存的金句")).toBeVisible();
  await editor.page.getByText("查看并复制待保存的金句").click();
  await expect(editor.page.getByLabel("待保存的金句")).toHaveValue(/保留输入/);
  revoke = true;
  await expect(timer.page.getByText("访问已停止")).toBeVisible();
  await expect(timer.page.locator("iframe")).toHaveCount(0);
  const denied = await open("denied");
  await expect(denied.page.getByText("无现场看板权限")).toBeVisible();
  await expect(denied.page.locator("iframe")).toHaveCount(0);
  await denied.page.close();
  expect(writes.every((s) => s.startsWith("direct:") || s === "time:timing" || s === "notes:notes")).toBeTruthy();
  expect(errors).toEqual([]);
  await Promise.all([director, host, timer, editor].map((p) => p.page.close()));
});

test("external boards import config once, preserve a targeted link and never fall back to another event", async ({
  page,
}) => {
  const base = process.env.BOARD_TEST_URL || "http://localhost:5174";
  let scoped = false;
  const meetings = [{ id: "registration", title: "报名会议示例" }];
  const external = { id: "external:fixture", title: "外部专场" };
  const cfg = {
    name: external.title,
    city: "",
    tag: "",
    art: false,
    photos: true,
    logo: "",
    back: "",
    brand: "#14583e",
    accent: "#c42d62",
    dark: false,
    scale: 100,
    artOpacity: 94,
    roles: ["导演台", "主持人", "计时举牌", "金句编辑"],
    roleVisible: [true, true, true, true],
    alerts: [15, 10, 5, 3],
    hold: 10,
    early: "剩余",
    due: "时间到",
    over: "已超时",
    cue: "",
    sessions: [
      {
        id: "session-a",
        date: "2026-12-01",
        name: "上午场",
        venue: "",
        items: [
          {
            id: "opening",
            title: "外部开场",
            start: "09:00",
            end: "09:15",
            type: "分享",
            ppt: false,
            count: true,
            remind: true,
            speaker: "",
            bio: "",
            note: "",
            script: "",
            src: "",
          },
        ],
      },
    ],
  };
  const requests: string[] = [];
  const creates: unknown[] = [];
  await page.addInitScript(() => {
    if (window.top === window) localStorage.setItem("conference_admin_token", "test-board-session");
  });
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    const send = (data: unknown, status = 200) => route.fulfill({ status, json: { code: "OK", data } });
    if (path.endsWith("/auth/me"))
      return send({
        admin: {
          id: "admin",
          username: "director",
          permissions: ["live-board:view", "live-board:direct"],
          conferenceScopeMode: scoped ? "ASSIGNED" : "ALL",
          conferenceIds: [],
          externalBoardIds: scoped ? ["fixture"] : [],
        },
      });
    if (path.endsWith("/live-board")) return send(scoped ? [external] : meetings);
    if (path.endsWith("/live-board/external") && route.request().method() === "POST") {
      creates.push(route.request().postDataJSON());
      meetings.push(external);
      return send(external, 201);
    }
    if (path.includes("/live-board/")) {
      requests.push(path.split("/").at(-1)!);
      const isExternal = path.endsWith("/" + external.id);
      return send({
        config: isExternal ? cfg : null,
        configVersion: isExternal ? 1 : 0,
        timing: null,
        notes: null,
        timingVersion: 0,
        notesVersion: 0,
        serverTime: Date.now(),
        permissions: { direct: true, time: true, notes: true },
      });
    }
    return send({ items: [], config: {} });
  });
  await page.goto(base + "/#/live-board");
  const createButton = page.getByRole("button", { name: "新建外部会议", exact: true });
  await createButton.click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("input[type=file]").setInputFiles({
    name: "board.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ version: 1, cfg })),
  });
  await expect(dialog.locator("input:not([type=file])").first()).toHaveValue(cfg.name);
  await expect(dialog.getByRole("status")).toContainText("1 个场次 · 1 个环节 · 0 张照片");
  await dialog.getByRole("button", { name: "创建并打开" }).click();
  const frame = page.frameLocator("iframe[title=会议现场看板]");
  await expect(frame.locator("#count")).toHaveText("15:00");
  expect(creates).toEqual([{ title: external.title, config: cfg }]);
  expect(new URLSearchParams(page.url().split("?").at(-1)).get("conferenceId")).toBe(external.id);
  await page.reload();
  await expect(frame.locator("h1")).toHaveText(cfg.name);
  await expect(page.locator('optgroup[label="外部会议"] option')).toHaveText(external.title);
  scoped = true;
  await page.goto(base + "/?scope=testing#/live-board?conferenceId=external%3Amissing");
  await expect(page.getByRole("combobox", { name: "选择会议" })).toBeEnabled();
  await expect(page.getByText("链接中的会议不存在或当前账号未获授权。")).toBeVisible();
  await expect(createButton).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(requests).not.toContain("external:missing");
});
