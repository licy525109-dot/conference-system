import { expect, test } from "@playwright/test";

test("WPS page counter reads local light and dark crops and rejects ambiguous numbers", async ({ page }) => {
  const base = process.env.BOARD_TEST_URL || "http://localhost:5174";
  // Load only the local module, without booting the app or authenticating an account.
  await page.route("**/counter-fixture", route => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto(base + "/counter-fixture");
  const cases = [
    { label: "8 / 30", font: "14px Arial", dark: true },
    { label: "8/30", font: "bold 18px Arial", dark: false },
    { label: "12/120", font: '24px "Microsoft YaHei", sans-serif', dark: true },
    { label: "67 / 90", font: 'bold 32px "PingFang SC", sans-serif', dark: false },
    { label: "45/45", font: "48px Arial", dark: true },
    ...["", "8", "8-30", "8:30", "0/30", "31/30", "3/4/5", "4/10000", "8/"].map(label =>
      ({ label, font: "24px Arial", dark: false, reject: true })),
    { label: "8 / 30", font: "5px Arial", dark: true, reject: true },
    { label: "8/30", font: "20px Arial", dark: true, reject: true, faint: true }
  ];
  const results = await page.evaluate(async rows => {
    const path = "/src/services/wps-counter.ts";
    const { readWpsCounter } = await import(path);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    return rows.map(row => {
      ctx.font = row.font;
      const bounds = ctx.measureText(row.label);
      canvas.width = Math.ceil(bounds.width) + 6;
      canvas.height = Math.ceil(bounds.actualBoundingBoxAscent + bounds.actualBoundingBoxDescent) + 6;
      ctx.fillStyle = row.dark ? "#282828" : "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = row.font;
      ctx.fillStyle = "faint" in row && row.faint ? "#303030" : row.dark ? "#ebebeb" : "#181818";
      ctx.fillText(row.label, 3, bounds.actualBoundingBoxAscent + 3);
      return readWpsCounter(ctx.getImageData(0, 0, canvas.width, canvas.height));
    });
  }, cases);
  cases.forEach((row, index) => {
    const [page, total] = row.label.split("/").map(Number);
    expect(results[index], row.font + " · " + row.label).toEqual("reject" in row ? null : { page, total });
  });
});
