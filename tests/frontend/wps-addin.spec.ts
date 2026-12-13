import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const site = "https://admin.guanchaohuiji.com/wps-live/";
const endpoint = "https://guanchaohuiji.com/api/live-board-wps/";
type Packet = { page: number; total: number; seq: number; deck: string };

test("WPS add-in pairs in a dialog, reads actual page indexes and never sends document names", async ({ context, page }) => {
  const packets: Packet[] = [];
  const attempts: Packet[] = [];
  const pairs: object[] = [];
  let dropFirst = true;
  const unexpected: string[] = [];
  const token = "x".repeat(43);
  await context.route("**/*", async route => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith(site)) {
      const file = new URL(url).pathname.split("/").at(-1)!;
      if (/^[a-z.-]+\.(html|js|css)$/.test(file)) {
        return route.fulfill({ path: "apps/admin/public/wps-live/" + file });
      }
    }
    const headers = {
      "access-control-allow-origin": new URL(site).origin,
      "access-control-allow-headers": "authorization,content-type",
      "access-control-allow-methods": "POST,OPTIONS",
    };
    if (url.startsWith(endpoint) && request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (url === endpoint + "pair") {
      pairs.push(request.postDataJSON());
      return route.fulfill({ headers, json: { code: "OK", data: { token } } });
    }
    if (url === endpoint + "page" && request.headers().authorization === "Bearer " + token) {
      const data = request.postDataJSON();
      attempts.push(data);
      if (dropFirst) {
        dropFirst = false;
        return route.abort();
      }
      packets.push(data);
      return route.fulfill({ headers, json: { code: "OK", data: { accepted: true } } });
    }
    unexpected.push(new URL(url).pathname);
    return route.abort();
  });
  // Simulate the desktop WPP object model, including two pages sharing PluginStorage.
  await context.addInitScript(() => {
    const events: Record<string, () => void> = {};
    const show = { View: { Slide: { SlideIndex: 1 } }, Presentation: { FullName: "local-fixture.pptx", Slides: { Count: 34 } } };
    const windows = { Count: 0, Item(i: number) { if (i !== 1) throw Error(); return show; } };
    Object.assign(window, {
      Application: {
        ApiEvent: { AddApiEventListener(name: string, cb: () => void) { events[name] = cb; } },
        SlideShowWindows: windows, PluginStorage: localStorage,
        ShowDialog(url: string) { window.open(url); }
      },
      fixture: { show, windows, events }
    });
  });
  await page.goto(site + "index.html");
  const xml = readFileSync("apps/admin/public/wps-live/ribbon.xml", "utf8");
  expect(xml).toContain('label="连接看板"');
  const names = Array.from(xml.matchAll(/on(?:Load|Action)="(\w+)"/g), m => m[1]);
  expect(names).toHaveLength(4);
  expect(await page.evaluate(list => list.every(name => typeof (window as any)[name] === "function"), names)).toBe(true);
  const popup = page.waitForEvent("popup");
  await page.evaluate(() => { (window as any).OnAddInLoad(); (window as any).OnBoardConnect(); });
  const dialog = await popup;
  await dialog.getByLabel("10 位配对码").fill("ab234-56cde");
  await dialog.getByRole("button", { name: "连接看板" }).click();
  await expect(dialog.getByRole("status")).toContainText("已配对");
  expect(pairs).toEqual([{ code: "AB23456CDE" }]);
  await dialog.close();
  await expect.poll(() => packets.length).toBeGreaterThan(0);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(packets[0]).toEqual({ page: 0, total: 0, seq: 1, deck: "" });
  const display = async (num: number, file: string, count = 1, event = "") => {
    await page.evaluate(({ num, file, count, event }) => {
      const { windows, show, events } = (window as any).fixture;
      windows.Count = count;
      show.Presentation.FullName = file;
      show.View.Slide.SlideIndex = num;
      if (event) events[event]();
    }, { num, file, count, event });
  };
  const lastPage = () => packets.at(-1)?.page;
  await display(8, "private-a.pptx", 1, "SlideShowBegin");
  await expect.poll(lastPage).toBe(8);
  const first = packets.at(-1)!;
  expect(first.total).toBe(34);
  expect(first.deck).toMatch(/^[0-9a-f]{16}$/);
  await display(24, "private-a.pptx", 1, "SlideShowNextSlide");
  await expect.poll(lastPage).toBe(24);
  await display(3, "private-a.pptx");
  await expect.poll(lastPage).toBe(3);
  expect(packets.at(-1)!.deck).toBe(first.deck);
  await display(3, "private-b.pptx");
  await expect.poll(() => packets.at(-1)?.deck).not.toBe(first.deck);
  await display(2, "private-b.pptx", 2);
  await expect.poll(lastPage).toBe(0);
  expect(packets.some(p => p.page === 2)).toBe(false);
  await display(6, "private-b.pptx");
  await expect.poll(lastPage).toBe(6);
  await display(6, "private-b.pptx", 0, "SlideShowEnd");
  await expect.poll(lastPage).toBe(0);
  await page.evaluate(() => (window as any).OnBoardStop());
  expect(JSON.stringify(attempts)).not.toContain("pptx");
  expect(attempts.every(p => Object.keys(p).sort().join(",") === "deck,page,seq,total")).toBe(true);
  expect(unexpected).toEqual([]);
});
