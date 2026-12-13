import { expect, test } from "@playwright/test";

const site = "https://admin.guanchaohuiji.com/wps-live/";
const endpoint = "https://guanchaohuiji.com/api/live-board-wps/";
type Packet = { page: number; total: number; seq: number; deck: string; image?: string };

for (const optIn of [false, true]) {
  test("WPS static images require consent for each show / checkbox " + optIn, async ({ context, page }) => {
    const frames: Packet[] = [], pages: Packet[] = [];
    const unexpected: string[] = [];
    const token = "p".repeat(43);
    await context.route("**/*", async route => {
      const req = route.request(), url = req.url();
      const file = new URL(url).pathname.split("/").at(-1)!;
      if (url.startsWith(site) && /^[a-z.-]+\.(html|js|css)$/.test(file)) {
        return route.fulfill({ path: "apps/admin/public/wps-live/" + file });
      }
      const headers = {
        "access-control-allow-origin": new URL(site).origin,
        "access-control-allow-headers": "authorization,content-type",
        "access-control-allow-methods": "POST,OPTIONS"
      };
      if (url.startsWith(endpoint) && req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (url === endpoint + "pair") {
        expect(req.postDataJSON()).toEqual({ code: "2ABCD34567" });
        return route.fulfill({ headers, json: { code: "OK", data: { token } } });
      }
      if ([endpoint + "frame", endpoint + "page"].includes(url) && req.headers().authorization === "Bearer " + token) {
        (file === "frame" ? frames : pages).push(req.postDataJSON());
        return route.fulfill({ headers, json: { code: "OK", data: { accepted: true } } });
      }
      unexpected.push(url);
      return route.abort();
    });
    await context.addInitScript(windowsOS => {
      const events: Record<string, () => void> = {};
      const exported: string[] = [], removed: string[] = [];
      const presentation = { FullName: "private-note.pptx", Slides: { Count: 12 }, PageSetup: { SlideWidth: 960, SlideHeight: 540 } };
      const slide = {
        SlideIndex: 1, fail: false,
        Export(path: string, fmt: string, width: number, height: number) {
          exported.push(path);
          if (this.fail || fmt !== "JPG" || width !== 1280 || height !== 720) throw Error();
        }
      };
      const windows = { Count: 0, Item: () => ({ Presentation: presentation, View: { Slide: slide } }) };
      const fs = {
        tmpdir: () => windowsOS ? "C:\\Temp" : "/tmp/",
        readAsBinaryString(path: string) {
          if (path !== exported.at(-1)) throw Error();
          const canvas = document.createElement("canvas");
          canvas.width = 800;
          canvas.height = 450;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "navy";
          ctx.fillRect(0, 0, 800, 450);
          return atob(canvas.toDataURL("image/jpeg").split(",")[1]);
        },
        unlinkSync(path: string) { removed.push(path); }
      };
      Object.assign(window, {
        Application: {
          ApiEvent: { AddApiEventListener(name: string, cb: () => void) { events[name] = cb; } },
          SlideShowWindows: windows, PluginStorage: localStorage, FileSystem: fs, ActivePresentation: presentation,
          ShowDialog(url: string) { window.open(url); }
        },
        confirm: () => true,
        fixture: { presentation, slide, windows, events, exported, removed }
      });
    }, optIn);
    await page.goto(site + "index.html");
    const popup = page.waitForEvent("popup");
    await page.evaluate(() => (window as any).OnBoardConnect());
    const dialog = await popup;
    const check = dialog.getByRole("checkbox", { name: "同步当前文稿的静态画面" });
    await expect(check).not.toBeChecked();
    if (optIn) await check.check();
    await dialog.getByLabel("10 位配对码").fill("2ABCD34567");
    await dialog.getByRole("button", { name: "连接看板" }).click();
    await expect(dialog.getByRole("status")).toContainText("已配对");
    await dialog.close();
    await page.evaluate(() => {
      const { windows, events } = (window as any).fixture;
      windows.Count = 1;
      events.SlideShowBegin();
    });
    await expect.poll(() => pages.at(-1)?.page).toBe(1);
    const start = () => page.evaluate(() => (window as any).OnImagesStart());
    if (!optIn) {
      await page.evaluate(() => { (window as any).fixture.slide.SlideIndex = 2; });
      await expect.poll(() => pages.at(-1)?.page).toBe(2);
      expect(frames).toHaveLength(0);
      expect(await page.evaluate(() => (window as any).fixture.exported)).toHaveLength(0);
      await start();
    }
    await expect.poll(() => frames.at(-1)?.page).toBe(optIn ? 1 : 2);
    expect(frames[0].image).toMatch(/^data:image\/jpeg;base64,\/9j/);
    expect(frames[0].image!.length).toBeLessThanOrEqual(350000);
    expect(frames[0]).toEqual({ ...pages.find(p => p.seq === frames[0].seq), image: expect.any(String) });
    await page.evaluate(() => { (window as any).fixture.slide.SlideIndex = 7; });
    await expect.poll(() => frames.at(-1)?.page).toBe(7);
    await page.evaluate(() => (window as any).OnImagesStop());
    await expect.poll(() => frames.at(-1)?.image).toBe("");
    const delivered = () => frames.filter(f => f.image).length;
    expect(delivered()).toBe(2);
    await start();
    await expect.poll(delivered).toBe(3);
    await page.evaluate(() => { (window as any).fixture.presentation.FullName = "other-private.pptx"; });
    await expect.poll(() => pages.at(-1)?.deck).not.toBe(frames[0].deck);
    await page.evaluate(() => { (window as any).fixture.slide.SlideIndex = 8; });
    await expect.poll(() => pages.at(-1)?.page).toBe(8);
    expect(delivered()).toBe(3);
    await start();
    await expect.poll(delivered).toBe(4);
    await page.evaluate(() => {
      const { windows, events } = (window as any).fixture;
      windows.Count = 0;
      events.SlideShowEnd();
    });
    await expect.poll(() => pages.at(-1)?.page).toBe(0);
    await page.evaluate(() => {
      const { windows, slide } = (window as any).fixture;
      windows.Count = 1;
      slide.SlideIndex = 9;
    });
    await expect.poll(() => pages.at(-1)?.page).toBe(9);
    expect(delivered()).toBe(4);
    await page.evaluate(() => { (window as any).fixture.slide.fail = true; });
    await start();
    await expect.poll(() => page.evaluate(() => (window as any).fixture.removed.length)).toBe(5);
    await page.evaluate(() => { (window as any).fixture.slide.SlideIndex = 10; });
    await expect.poll(() => pages.at(-1)?.page).toBe(10);
    const [exported, removed] = await page.evaluate(() => {
      const { exported, removed } = (window as any).fixture;
      return [exported, removed];
    });
    expect(exported).toEqual(removed);
    expect(exported[0].startsWith(optIn ? "C:\\Temp\\gc-slide-" : "/tmp/gc-slide-")).toBe(true);
    expect(delivered()).toBe(4);
    expect(JSON.stringify({ frames, pages })).not.toMatch(/pptx|gc-slide-/);
    expect(unexpected).toEqual([]);
  });
}
