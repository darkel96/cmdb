import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, username: string) {
  await page.goto("/login");
  await page.getByLabel("Benutzername").fill(username);
  await page.getByLabel("Passwort").fill("test");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Kundenübersicht" })).toBeVisible();
}

async function sessionCookie(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find((c) => c.name === "cmdb_session");
  expect(cookie).toBeDefined();
  return `cmdb_session=${cookie!.value}`;
}

test("nach dem Abmelden gilt ein kopiertes Session-Cookie nicht mehr", async ({ page, request }) => {
  await login(page, "user");
  const cookie = await sessionCookie(page);
  expect((await request.get("/api/me", { headers: { cookie } })).status()).toBe(200);

  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await request.get("/api/me", { headers: { cookie } })).status()).toBe(401);
});

test("Admin beendet alle Sitzungen einer Person; neue Anmeldung geht wieder", async ({ page, browser, request }) => {
  const userContext = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const userPage = await userContext.newPage();
  await login(userPage, "user");
  const userCookie = await sessionCookie(userPage);

  await login(page, "admin");
  const adminCookie = await sessionCookie(page);
  await page.goto("/verwaltung");
  await page.getByRole("tab", { name: "Anmeldungen" }).click();
  await page.getByLabel("Alle Sitzungen einer Person beenden").fill("user");
  await page.getByRole("button", { name: "Sitzungen beenden" }).click();
  await expect(page.getByText("Alle Sitzungen von user sind beendet.")).toBeVisible();

  expect((await request.get("/api/me", { headers: { cookie: userCookie } })).status()).toBe(401);
  expect((await request.get("/api/me", { headers: { cookie: adminCookie } })).status()).toBe(200);

  // Eine spätere Anmeldung gilt wieder (Widerruf betrifft nur vorher ausgestellte Sitzungen)
  await userPage.waitForTimeout(1100);
  await userContext.clearCookies();
  await login(userPage, "user");
  expect((await request.get("/api/me", { headers: { cookie: await sessionCookie(userPage) } })).status()).toBe(200);
  await userContext.close();
});

test("nur Admins dürfen Sitzungen beenden", async ({ page }) => {
  await login(page, "user");
  const response = await page.request.post("/api/admin/sessions/revoke", { data: { username: "admin" } });
  expect(response.status()).toBe(403);
});
