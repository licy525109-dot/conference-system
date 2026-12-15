import { expect, test } from "@playwright/test";

type Round = { label: string; presenter: string; recipients: string; note: string };

test("a host can read a fixed copy while a director edits, and browse other ceremonies without moving the stage", async ({ browser }) => {
  test.setTimeout(75000);
  const meeting = { id: "external:desk", title: "主持工作台测试" };
  const entry = { ppt: false, count: true, remind: true, bio: "", src: "", note: "" };
  const items = [
    { ...entry, id: "talk", title: "主题分享", speaker: "分享人甲", start: "09:00", end: "09:20",
      type: "分享", script: "第一版串词", ppt: true, pages: 20 },
    { ...entry, id: "ceremony", title: "合作授牌", speaker: "授牌人乙", start: "09:20", end: "09:30",
      type: "授牌", script: "授牌开场词", count: false, remind: false },
  ];
  const sid = "morning";
  const config = {
    name: meeting.title, city: "", tag: "", brand: "#14583e", accent: "#c42d62",
    dark: false, art: false, photos: true, logo: "", back: "", scale: 100, artOpacity: 90,
    roles: ["导演台", "主持人", "计时举牌", "金句编辑", "PPT 播放"],
    roleVisible: [true, true, true, true, true], frameRoles: [false, false, false, false, false],
    alerts: [15, 10, 5, 3], hold: 10, early: "剩余", due: "时间到", over: "已超时", cue: "",
    sessions: [{ id: sid, name: "上午场", date: "2026-12-01", venue: "", items }],
  };
  const records = items.map(({ script }) => ({
    version: 0,
    doc: { script, summary: "", rounds: [] as Round[], history: [] as { script: string; at: number }[] },
  }));
  const errors: string[] = [], unexpectedWrites: string[] = [];
  let liveIndex = 0;
  let raceOnSave = false;
  const open = async (direct: boolean) => {
    const job = direct ? "director" : "host";
    const page = await browser.newPage({ viewport: direct ? { width: 1440, height: 960 } : { width: 390, height: 844 } });
    const sample = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 300;
      canvas.height = 360;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#e3b571";
      context.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png");
    });
    const assets = { cover: "", logo: "", heart: "", portraits: { [items[0].speaker]: sample } };
    page.on("pageerror", (err) => errors.push(err.message));
    await page.addInitScript(() => {
      if (window.top === window) localStorage.setItem("conference_admin_token", "desk-fixture");
    });
    await page.route("**/api/**", async (route) => {
      const req = route.request(), url = new URL(req.url());
      const path = decodeURIComponent(url.pathname);
      const send = (data: unknown) => route.fulfill({ json: { code: "OK", data } });
      if (path.endsWith("/auth/me")) {
        return send({ admin: {
          id: job, username: job, permissions: direct ? ["live-board:view", "live-board:direct"] : ["live-board:view"],
          conferenceScopeMode: "ASSIGNED", conferenceIds: [], externalBoardIds: ["desk"],
        } });
      }
      if (path.endsWith("/live-board")) return send([meeting]);
      const board = "/admin/live-board/" + meeting.id;
      if (path.endsWith(board) && req.method() === "GET") {
        const clock = { id: items[liveIndex].id, spent: 0, started: null, tick: 0, extra: 0, done: false, prep: {}, ppt: {}, records: [] };
        const snapshot: Record<string, unknown> = {
          serverTime: Date.now(), permissions: { direct, notes: direct, time: direct, ppt: direct },
        };
        for (const [area, version, value] of [
          ["config", 1, { ...config, assets }], ["timing", liveIndex + 1, { sid, live: { [sid]: clock } }],
          ["notes", 0, null], ["slides", 1, { talk: { page: 5, total: 20, speaker: items[0].speaker, basePages: 20 } }],
        ] as const) {
          const key = area + "Version";
          snapshot[key] = version;
          if (url.searchParams.get(key) !== String(version)) snapshot[area] = value;
        }
        return send(snapshot);
      }
      if (path.endsWith(board + "/host/access")) {
        expect(req.method()).toBe("POST");
        return send({ allowed: direct || job === "host" });
      }
      const action = path.split("/").pop();
      if (path.includes(board + "/host/") && ["read", "save", "page", "ai"].includes(action || "")) {
        expect(req.method()).toBe("POST");
        expect(req.headers().authorization).toBe("Bearer desk-fixture");
        const body = req.postDataJSON();
        const index = items.findIndex(item => item.id === body.itemId);
        expect(index).toBeGreaterThanOrEqual(0);
        const item = items[index], record = records[index];
        expect(body).toMatchObject({ sid, itemId: item.id, title: item.title, speaker: item.speaker });
        if (action === "ai") {
          expect(body.confirmed).toBe(true);
          expect(body).toMatchObject({ type: "script", script: items[0].script,
            next: { itemId: items[1].id, title: items[1].title } });
          return send({ text: "只供参考的候选稿" });
        }
        if (action === "page") {
          expect(body).toMatchObject({ itemId: items[1].id, deckVersion: 1 });
          expect([1, 2]).toContain(body.page);
          return send({ image: "", text: "背景材料第" + body.page + "页" });
        }
        if (action === "save") {
          if (raceOnSave) {
            raceOnSave = false;
            record.version++;
            record.doc.script = "另一位同事刚刚保存的版本";
          }
          if (record.version !== body.version) {
            return route.fulfill({ status: 409, json: { message: "内容已更新，请保留本地修改并重新读取" } });
          }
          const { script, summary, rounds } = body;
          const { history } = record.doc;
          if (record.doc.script !== script) history.unshift({ script: record.doc.script, at: Date.now() });
          record.doc = { script, summary, rounds, history };
          record.version++;
        }
        return send({
          version: record.version, direct, aiEnabled: true, deckVersion: index, quote: "",
          ...(record.version !== body.version && { doc: record.doc }),
          ...(body.deckVersion !== index && { deck: index ? { name: "参考资料", pages: 2 } : { name: "", pages: 0 } }),
        });
      }
      if (path.includes(board) && req.method() !== "GET") unexpectedWrites.push(job + " " + path);
      return send({ items: [], config: {} });
    });
    await page.goto((process.env.BOARD_TEST_URL || "http://localhost:5174") + "/#/live-board");
    const frame = page.frameLocator("iframe[title=会议现场看板]");
    const portrait = frame.locator(".stagePortrait");
    await expect(portrait).toHaveAttribute("alt", items[0].speaker);
    await expect(portrait).toHaveAttribute("src", sample);
    await expect(frame.locator(".stage .backArt, .heroTitle img")).toHaveCount(0);
    const layout = await portrait.evaluate((img) => {
      const stage = img.closest(".stage")!;
      const box = img.getBoundingClientRect();
      return {
        fraction: box.width / stage.clientWidth,
        mask: getComputedStyle(img).maskImage,
        clear: stage.querySelector("#count")!.getBoundingClientRect().right < box.left + box.width * 0.1,
      };
    });
    expect(layout.fraction).toBeGreaterThan(0.25);
    expect(layout.mask).toContain("gradient");
    expect(layout.clear).toBe(true);
    await frame.locator("[data-act=hostDesk]").first().click();
    const desk = frame.locator("#hostDesk");
    const field = (name: string) => desk.locator('[data-h="' + name + '"]');
    await expect(field("script")).toHaveValue(items[0].script);
    return { page, frame, desk, field };
  };

  const director = await open(true);
  const phone = await open(false);
  try {
    await director.desk.locator("[data-tab=deck]").click();
    await director.desk.locator("[data-deck=next]").click();
    await expect(director.desk.locator("[data-deck=text]")).toHaveText("背景材料第1页");
    await director.desk.locator("[data-deck=forward]").click();
    await expect(director.desk.locator("[data-deck=text]")).toHaveText("背景材料第2页");
    await expect(director.field("livePage")).toContainText("5 / 20");
    await director.field("suggest").click();
    await director.field("confirm").click();
    await expect(director.field("proposed")).toHaveValue("只供参考的候选稿");
    await director.field("cancel").click();
    await expect(director.field("script")).toHaveValue(items[0].script);
    expect(records[0].version).toBe(0);

    const changed = "现场补充的关键词和下一位介绍\n" + "串词分段\n".repeat(30) + "下一项";
    await director.field("script").fill(changed);
    await director.field("save").click();
    await expect(phone.field("script")).toHaveValue(changed, { timeout: 12000 });

    await phone.field("read").click();
    const frozen = phone.frame.locator("#hostRead [data-h=copy]");
    await expect(frozen).toContainText(changed);
    const offset = await frozen.evaluate(el => { el.scrollTop = 150; return el.scrollTop; });
    expect(offset).toBeGreaterThan(0);
    const replacement = "台下修订，留待下次使用";
    await director.field("script").fill(replacement);
    await director.field("save").click();
    await expect.poll(() => records[0].doc.script).toBe(replacement);
    liveIndex = 1;
    await expect(phone.frame.locator(".heroTitle h2")).toHaveText(items[1].speaker);
    await expect(phone.frame.locator(".stagePortrait")).toHaveCount(0);
    await expect(phone.frame.locator(".stage .backArt")).toHaveCount(1);
    await expect(frozen).toBeVisible();
    await expect(frozen).toContainText(changed);
    await expect(frozen).not.toContainText(replacement);
    expect(await frozen.evaluate(el => el.scrollTop)).toBe(offset);
    await phone.frame.locator("#hostRead [data-h=exitRead]").click();
    await expect(phone.field("script")).toHaveValue(replacement);

    // Editing another cue cannot move the shared timer or advance the presentation.
    await phone.field("agenda").selectOption(items[1].id);
    await expect(phone.field("script")).toHaveValue(items[1].script);
    await phone.field("rounds").click();
    const list = [
      { label: "第一轮", presenter: "临时上台人", recipients: "甲组\n乙组", note: "合影" },
      { label: "第二轮", presenter: "第二组代表", recipients: "丙组", note: "右侧下场" },
    ];
    for (const [index, row] of list.entries()) {
      await phone.field("addRound").click();
      for (const [key, value] of Object.entries(row)) {
        await phone.desk.locator('[data-field="' + key + '"]').nth(index).fill(value);
      }
    }
    await phone.field("save").click();
    await expect.poll(() => records[1].doc.rounds).toEqual(list);
    await director.field("agenda").selectOption(items[1].id);
    await director.field("rounds").click();
    await expect(director.desk.locator("[data-field=presenter]").first()).toHaveValue("临时上台人");
    await expect(director.desk.locator("[data-field=recipients]").nth(1)).toHaveValue("丙组");

    await director.field("agenda").selectOption(items[0].id);
    await expect(director.field("script")).toHaveValue(replacement);
    await director.field("script").fill("不能丢失的本地草稿");
    raceOnSave = true;
    await director.field("save").click();
    await expect(director.field("status")).toContainText("版本冲突");
    await expect(director.field("script")).toHaveValue("不能丢失的本地草稿");
    await director.field("loadRemote").click();
    await expect(director.field("backup")).toHaveValue(/不能丢失的本地草稿/);
    await director.field("confirm").click();
    await expect(director.field("script")).toHaveValue("另一位同事刚刚保存的版本");
    await expect(director.frame.locator(".heroTitle h2")).toHaveText(items[1].speaker);
    expect(records[1].doc.rounds).toEqual(list);
    expect(unexpectedWrites).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([director.page.close(), phone.page.close()]);
  }
});
