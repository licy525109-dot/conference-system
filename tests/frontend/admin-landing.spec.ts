import { expect, test, type Page } from "@playwright/test";

const base = process.env.BOARD_TEST_URL || "http://localhost:5174";

async function mockSession(page: Page, permissions: string[], scope = "ASSIGNED") {
  const requests: string[] = [];
  const admin = { id: "fixture", username: "operator", permissions, conferenceScopeMode: scope, conferenceIds: [] };
  await page.route("**/api/admin/**", route => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    const data = path.endsWith("/auth/login") ? { token: "fixture", admin }
      : path.endsWith("/auth/me") ? { admin }
      : path.endsWith("/live-board") || path.endsWith("/judging") ? []
      : { items: [], conferences: [], total: 0 };
    return route.fulfill({ json: { code: "OK", data } });
  });
  return requests;
}

test("board-only login replaces a stale workspace URL and stays on the board after refresh", async ({ page }) => {
  const requests = await mockSession(page, ["live-board:view"]);
  await page.goto(base + "/#/conferences?conferenceId=old");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page).toHaveURL(base + "/#/live-board");
  await expect(page.getByLabel("选择会议")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("选择会议")).toBeVisible();
  await expect(page.getByText("无权限访问")).toHaveCount(0);
  expect(requests.every(path => /\/(auth\/(login|me)|live-board)$/.test(path))).toBe(true);
});

test("certificate-only accounts have a usable home and can sign out", async ({ page }) => {
  await mockSession(page, ["certificate:view"]);
  await page.addInitScript(() => localStorage.setItem("conference_admin_token", "fixture"));
  await page.goto(base + "/");
  await expect(page).toHaveURL(base + "/#/certificates");
  await expect(page.getByLabel("搜索证书项目")).toBeVisible();
  await expect(page.getByText("返回授权会议工作台")).toHaveCount(0);
  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page.getByRole("button", { name: "登录" })).toBeVisible();
});

test("an authorized deep link wins over the default and stale links fall back to the workspace", async ({ page }) => {
  await mockSession(page, ["conference:view", "live-board:view"]);
  await page.addInitScript(() => localStorage.setItem("conference_admin_token", "fixture"));
  const link = base + "/#/live-board?conferenceId=target";
  await page.goto(link);
  await expect(page.getByLabel("选择会议")).toBeVisible();
  await expect(page).toHaveURL(link);
  await page.goto(base + "/#/judging");
  await expect(page).toHaveURL(base + "/#/dashboard");
  await expect(page.getByLabel("已授权会议", { exact: true })).toBeVisible();
});

test("global account without dashboard permission opens an authorized menu page", async ({ page }) => {
  await mockSession(page, ["certificate:view"], "ALL");
  await page.addInitScript(() => localStorage.setItem("conference_admin_token", "fixture"));
  await page.goto(base + "/#/dashboard");
  await expect(page).toHaveURL(base + "/#/certificates");
  await expect(page.getByLabel("搜索证书项目")).toBeVisible();
});

test("scoped operator can switch between allowed modules without a workspace grant", async ({ page }) => {
  await mockSession(page, ["certificate:view", "judging:view"]);
  await page.addInitScript(() => localStorage.setItem("conference_admin_token", "fixture"));
  await page.goto(base + "/#/live-board");
  await expect(page).toHaveURL(base + "/#/judging");
  await expect(page.getByText("暂无获授权的赛事")).toBeVisible();
  await page.getByRole("button", { name: "证书管理" }).click();
  await expect(page.getByLabel("搜索证书项目")).toBeVisible();
  await page.getByRole("button", { name: "赛课评审" }).click();
  await expect(page.getByRole("heading", { name: "赛课评审" })).toBeVisible();
});

test("assigned accounts cannot fall through to global menus with a matching permission", async ({ page }) => {
  const requests = await mockSession(page, ["order:view"]);
  await page.addInitScript(() => localStorage.setItem("conference_admin_token", "fixture"));
  await page.goto(base + "/#/orders");
  await expect(page.getByText("无权限访问")).toBeVisible();
  expect(requests.every(path => path.endsWith("/auth/me"))).toBe(true);
});
