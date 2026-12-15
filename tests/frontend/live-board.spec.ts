import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 960 } });
test("conference board separates access, synchronizes live time and preserves local rehearsal", async ({
  browser,
}) => {
  test.setTimeout(115000);
  const state: Record<string, unknown> = {
    config: null,
    timing: null,
    notes: null,
    slides: {},
    slidesVersion: 0,
    configVersion: 0,
    timingVersion: 0,
    notesVersion: 0,
  };
  const writes: string[] = [];
  const wps = { status: "waiting", page: 0, total: 0, deck: "", seq: 0 };
  let frameImage = "", publicId = "", showPictures = false;
  const pictureId = () => showPictures && wps.page > 0 ? wps.seq.toString(16).padStart(32,"0") : "";
  let pairs = 0, closes = 0, expired = false;
  const show = (page: number, total = 36, deck = "aaaa1111aaaa1111") => {
    Object.assign(wps, { status: "connected", page, total, deck, seq: wps.seq + 1 });
  };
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
    const permissions = { direct, time: direct || job === "time", notes: direct || job === "notes", ppt: direct || job === "ppt" };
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
      if (path.includes("/live-board/meeting/wps/")) {
        const payload = route.request().postDataJSON();
        if (path.endsWith("/view")) {
          expect(["ppt", "direct"]).toContain(job);
          const frameId = publicId && publicId === pictureId() ? publicId : "";
          const agenda = (state.config as any).sessions[0];
          return send({ frameId, ...(frameId && {
            page: wps.page, total: wps.total, sid: agenda.id, itemId: agenda.items[0].id,
            image: payload.known === frameId ? undefined : frameImage
          }) });
        }
        expect(job).toBe("ppt");
        expect(route.request().method()).toBe("POST");
        expect(route.request().headers().authorization).toBe("Bearer local-board-fixture");
        if (path.endsWith("/create")) {
          expect(route.request().postDataJSON()).toEqual({});
          return send({ key: "fixture-" + ++pairs, code: "2ABCD34567", expiresIn: 180 });
        }
        expect(payload.key).toEqual("fixture-" + pairs);
        if (path.endsWith("/share")) {
          if (payload.frameId) {
            expect(payload.version).toBe(state.slidesVersion);
            expect(payload.frameId).toBe(pictureId());
          }
          publicId = payload.frameId;
          return send({ shared: !!publicId });
        }
        if (path.endsWith("/close")) {
          closes++;
          return send({ closed: true });
        }
        expect(path).toMatch(/\/read$/);
        if (expired) return route.fulfill({ status: 403, json: { message: "expired" } });
        const frameId = pictureId();
        return send({ ...wps, frameId, image: frameId && payload.known !== frameId ? frameImage : undefined });
      }
      if (path.endsWith("/live-board/meeting")) {
        if (job === "time" && revoke) return route.fulfill({ status: 403, json: { message: "denied" } });
        if (route.request().method() === "PATCH") {
          const { area, version, data } = route.request().postDataJSON();
          writes.push(job + ":" + area);
          if ((area === "notes" && conflict) || version !== state[area + "Version"])
            return route.fulfill({ status: 409, json: { message: "conflict" } });
          if (area === "slides") {
            expect(Object.keys(data).sort()).toEqual(["itemId", "page", "sid", "total"]);
            state.slides = { [data.itemId]: { page: data.page, total: data.total, speaker: "", basePages: 30 } };
          } else state[area] = data;
          state[area + "Version"] = Number(version) + 1;
          return send({ version: state[area + "Version"], serverTime: Date.now() });
        }
        const snapshot: Record<string, unknown> = { serverTime: Date.now(), permissions };
        for (const area of ["timing", "notes", "config", "slides"]) {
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
    await expect(f.locator("#deadline")).toHaveText("预计结束 09:30:00");
    const estimate = f.locator("#sessionEstimate");
    if (after === 1920) {
      await expect(estimate).toHaveClass(/late/);
      await expect(estimate).toHaveText("目前总超时 2 分钟，预计 09:32 结束");
    } else {
      await expect(estimate).not.toHaveClass(/late/);
      await expect(estimate).toHaveText("目前按计划，预计 09:30 结束");
    }
    await f.locator("[data-dismiss]").click();
  }
  await f.locator("[data-act=mode]").click();
  expect(state.timingVersion).toBe(hold);
  // A pre-upgrade four-role config must gain the operator without a configuration write.
  const cfg = state.config as {
    roles: string[]; roleVisible: boolean[]; sessions: Array<{items: Array<Record<string, unknown>>}>;
  };
  cfg.roles.length = cfg.roleVisible.length = 4;
  const player = await open("ppt");
  const desk = player.frame;
  const source = player.page;
  const button = (name: string) => source.getByRole("button", { name, exact: true });
  await expect(desk.getByText("本环节不使用 PPT")).toBeVisible();
  await button("连接 WPS").click();
  const pairing = source.getByRole("dialog", { name: "连接 WPS" });
  await expect(pairing.getByLabel("一次性配对码")).toHaveValue("2ABCD34567");
  await expect(pairing.getByRole("link", { name: "安装说明" })).toHaveAttribute("href", "/wps-live/setup.html");
  await expect(pairing).toContainText("Windows 或 Mac");
  await expect(pairing).toContainText("「观潮会集」→「连接看板」");
  await button("复制配对码").click();
  await expect(pairing).toContainText(/已复制配对码|已选中/);
  frameImage = await source.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 320; canvas.height = 180;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#134e3b";
    ctx.fillRect(0, 0, 320, 180);
    ctx.fillStyle = "white";
    ctx.font = "24px sans-serif";
    ctx.fillText("WPS · 预览测试", 60, 100);
    return canvas.toDataURL("image/jpeg");
  });
  showPictures = true;
  show(8);
  await button("保留连接").click();
  await expect(button("开启同步")).toHaveCount(0);
  await expect(source.locator(".wps-direct .signal")).toHaveText("WPS 预览 · 8 / 36 · 不报页");
  await expect(desk.locator("#slideLabel")).toHaveText("本机预览 · 未发布");
  await expect(desk.locator("#slideNumber")).toHaveText("8 / 36");
  await expect(f.locator("#slidePreview")).toHaveCount(0);
  expect(publicId).toBe("");
  show(12);
  await expect(source.locator(".wps-direct .signal")).toContainText("12 / 36");
  show(8);
  expect(state.slidesVersion).toBe(0);
  Object.assign(cfg.sessions[0].items[0], { ppt: true, pages: 30 });
  state.configVersion = Number(state.configVersion) + 1;
  await expect(button("开启同步")).toBeEnabled();
  await expect(desk.locator("#slidePage")).toHaveText("1");
  await expect(desk.locator("#slideTotal")).toHaveText("30");
  await expect(desk.locator("[data-act=start], [data-act=agenda], #original")).toHaveCount(0);
  await desk.getByRole("button", { name: "下一页" }).click();
  await expect(desk.locator("#slidePage")).toHaveText("2");
  await desk.locator("#jumpPage").fill("21");
  await desk.getByRole("button", { name: "跳页" }).click();
  await expect(desk.locator("#slidePage")).toHaveText("21");
  await desk.getByRole("button", { name: "设置页码" }).click();
  await desk.locator("#mini input[name=page]").fill("4");
  await desk.locator("#mini input[name=n]").fill("36");
  await desk.getByRole("button", { name: "保存页码" }).click();
  await expect(f.locator("#pptValue")).toHaveText("4 / 36");
  await expect.poll(() => state.configVersion).toBe(2);
  expect(state.timingVersion).toBe(hold);
  expect(state.notesVersion).toBe(0);

  // A paired deck never reports until the operator explicitly confirms. Idle is a valid first state.
  await expect(source.locator(".wps-direct .signal")).toContainText("8 / 36");
  show(0, 0, "");
  await expect(source.locator(".wps-direct .signal")).toContainText("等待放映");
  await button("开启同步").click();
  await expect(button("暂停同步")).toBeVisible();
  await expect(desk.locator("#slidePage")).toHaveText("4");
  show(8);
  await expect(desk.locator("#slidePage")).toHaveText("8");
  await expect(button("发布画面")).toBeEnabled();
  expect(publicId).toBe("");
  await button("发布画面").click();
  await expect(source.getByRole("dialog", { name: "发布当前文稿画面" })).toContainText("导演台、PPT 播放");
  await button("确认发布").click();
  await expect(button("停止发布画面")).toBeVisible();
  await expect(f.locator("#slideNumber")).toHaveText("8 / 36");
  await f.getByRole("button", { name: "放大 PPT 画面" }).click();
  await expect(f.locator("#zoomImage")).toBeVisible();
  await director.page.setViewportSize({ width: 390, height: 844 });
  await expect(f.locator("#zoomClock")).toBeVisible();
  show(17);
  await expect(f.locator("#pptValue")).toHaveText("17 / 36");
  await expect(f.locator("#zoomNumber")).toHaveText("17 / 36");
  await expect(f.locator("#zoomImage")).toBeVisible();
  await f.locator("#closeZoom").click();
  await expect(f.locator("#slidePreview")).toBeVisible();
  await director.page.setViewportSize({ width: 1440, height: 960 });
  show(2);
  await expect(desk.locator("#slidePage")).toHaveText("2");
  await desk.getByRole("button", { name: "上一页" }).click();
  await expect(button("继续同步")).toBeVisible();
  await expect.poll(() => publicId).toBe("");
  showPictures = false;
  await expect(f.locator("#slideImage")).toHaveCount(0);
  show(7);
  await expect(source.locator(".wps-direct .signal")).toContainText("7 / 36");
  await expect(f.locator("#pptValue")).toHaveText("1 / 36");
  await button("继续同步").click();
  await expect(desk.locator("#slidePage")).toHaveText("7");
  show(9, 36, "bbbb2222bbbb2222");
  await expect(source.locator(".wps-direct .signal")).toContainText("文稿已变更");
  await expect(desk.locator("#slidePage")).toHaveText("7");
  await button("继续同步").click();
  await expect(f.locator("#pptValue")).toHaveText("9 / 36");
  Object.assign(wps, { status: "stale", page: 0, total: 0, deck: "", seq: 0 });
  await expect(button("继续同步")).toBeDisabled();
  show(3, 3);
  await expect(button("继续同步")).toBeEnabled();
  await expect(desk.locator("#slidePage")).toHaveText("9");
  await button("继续同步").click();
  await expect(f.locator("#pptValue")).toHaveText("3 / 3");
  const item = cfg.sessions[0].items[0];
  state.slides = { [String(item.id)]: { page: 2, total: 3, speaker: "", basePages: 30 } };
  state.slidesVersion = Number(state.slidesVersion) + 1;
  await expect(source.locator(".wps-direct .signal")).toContainText("其他设备已报页");
  await expect(desk.locator("#slidePage")).toHaveText("2");
  show(1, 3);
  await expect(source.locator(".wps-direct .signal")).toContainText("1 / 3");
  await expect(desk.locator("#slidePage")).toHaveText("2");
  await button("继续同步").click();
  await expect(f.locator("#pptValue")).toHaveText("1 / 3");
  expect(state.timingVersion).toBe(hold);
  expect(state.configVersion).toBe(2);

  // New agenda item, same WPS pair. No report to the new item or to a non-slide segment.
  const oldId = item.id;
  item.id = "another-talk";
  state.configVersion = 3;
  await expect(source.locator(".wps-direct .signal")).toContainText("环节已变更");
  await expect(desk.locator("#slidePage")).toHaveText("1");
  await expect(desk.locator("#slideTotal")).toHaveText("30");
  const previous = state.slidesVersion;
  item.ppt = false;
  state.configVersion = 4;
  await expect(desk.getByText("本环节不使用 PPT")).toBeVisible();
  show(2, 3);
  await expect(button("继续同步")).toHaveCount(0);
  Object.assign(item, { id: oldId, ppt: true });
  state.configVersion = 5;
  await expect(button("继续同步")).toBeVisible();
  expect(state.slidesVersion).toBe(previous);
  expect(pairs).toBe(1);
  await button("断开").click();
  await expect.poll(() => closes).toBe(1);
  await expect(button("连接 WPS")).toBeVisible();
  expired = true;
  await button("连接 WPS").click();
  await expect(pairing.getByRole("alert")).toContainText("配对已失效");
  await button("关闭 WPS 窗口").click();
  await expect(f.locator("#pptValue")).toHaveText("1 / 3");

  const [host, timer, editor] = await Promise.all([open("view"), open("time"), open("notes")]);
  for (const view of [host, timer, editor]) {
    await expect(view.frame.locator("#pptValue")).toHaveText("1 / 3");
    await expect(view.page.getByRole("button", { name: "连接 WPS" })).toHaveCount(0);
  }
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
  await expect(f.locator('[data-frame-role="0"]')).toBeChecked();
  await expect(f.locator('[data-frame-role="1"]')).not.toBeChecked();
  await f.locator('[data-frame-role="3"]').check();
  await f.locator('[data-role-visible="1"]').uncheck();
  await f.locator('[data-role-visible="4"]').uncheck();
  await f.locator("#saveConfig").click();
  await expect(desk.locator(".slideDesk")).toHaveCount(0);
  await expect(source.getByRole("button", { name: "连接 WPS" })).toHaveCount(0);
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
  expect(writes.every((s) => s.startsWith("direct:") || s === "time:timing" || s === "notes:notes" || s === "ppt:slides")).toBeTruthy();
  expect(errors).toEqual([]);
  await Promise.all([director, host, timer, editor, player].map((p) => p.page.close()));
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
        alerts: [3],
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
        slidesVersion: 0,
        slides: {},
        permissions: { direct: true, time: true, notes: true, ppt: true },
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
  const banner = frame.locator(".mast .broadcastBar");
  await expect(banner.locator("strong")).toHaveText("场控后台导播中心");
  await expect(banner.locator("h1")).toHaveText(cfg.name);
  cfg.name = "春季交流会 <i>分会场</i> & 新主题";
  await page.reload();
  await expect(frame.locator("h1")).toHaveText(cfg.name);
  await expect(banner.locator("strong")).toHaveText("场控后台导播中心");
  await expect(banner.locator("i")).toHaveCount(0);
  const initialViewport = page.viewportSize();
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await banner.evaluate((bar) => {
      const bounds = bar.getBoundingClientRect();
      const size = (tag: string) => parseFloat(getComputedStyle(bar.querySelector(tag)!).fontSize);
      return {
        fullWidth: bounds.left === 0 && bounds.width === document.documentElement.clientWidth,
        belowNav: bounds.top >= document.querySelector(".top")!.getBoundingClientRect().bottom,
        aboveDate: bounds.bottom <= document.querySelector(".venueBar")!.getBoundingClientRect().top,
        fits: bar.scrollWidth === bar.clientWidth,
        hierarchy: size("strong") > size("h1"),
      };
    });
    expect(layout).toEqual({ fullWidth: true, belowNav: true, aboveDate: true, fits: true, hierarchy: true });
  }
  if (initialViewport) await page.setViewportSize(initialViewport);
  await expect(page.locator('optgroup[label="外部会议"] option')).toHaveText(external.title);
  await frame.locator("[data-act=agenda]").first().click();
  await expect(frame.getByLabel("本场提前提醒（分钟）")).toHaveValue("3");
  await frame.locator("#cancelConfig").click();
  await frame.locator("[data-act=mode]").click();
  await expect(frame.locator('.rehearsal [data-act^="jump:"]')).toHaveText(["剩 3 分", "时间到", "已超时"]);
  for (const [after, point] of [[720, 180], [900, 0], [1020, -1]]) {
    await frame.locator('[data-act="jump:' + after + '"]').click();
    await expect(frame.locator("#timeAlert")).toHaveAttribute("data-point", String(point));
    await frame.locator("[data-dismiss]").click();
  }
  scoped = true;
  await page.goto(base + "/?scope=testing#/live-board?conferenceId=external%3Amissing");
  await expect(page.getByRole("combobox", { name: "选择会议" })).toBeEnabled();
  await expect(page.getByText("链接中的会议不存在或当前账号未获授权。")).toBeVisible();
  await expect(createButton).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(requests).not.toContain("external:missing");
});
