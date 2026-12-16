import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, username: "admin" | "user") {
  await page.goto("/login");
  await page.getByLabel("Benutzername").fill(username);
  await page.getByLabel("Passwort").fill("test");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Kundenübersicht" })).toBeVisible();
}

/** Taste „/“: breit ins Suchfeld der Kopfleiste, schmal auf die Suchseite (Fokus im Feld); dann suchen */
async function searchByKey(page: Page, query: string) {
  await page.keyboard.press("/");
  const header = page.getByLabel("Gesamtsuche (Taste /)");
  const field = (await header.isVisible()) ? header : page.getByLabel("Suchbegriff");
  await expect(field).toBeFocused();
  await page.keyboard.type(query);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/suche\\?q=${encodeURIComponent(query).replace(/%20/g, "\\+")}$`));
}

test("Suche findet Kunde und Eintrag, Links führen zur Detailansicht", async ({ page }) => {
  await login(page, "admin");
  await searchByKey(page, "oracle-demo-03");
  await expect(page.getByRole("heading", { name: "Suche", exact: true })).toBeVisible();
  await expect(page.getByTestId("search-summary")).toContainText("1 Treffer");
  const oracle = page.getByRole("region", { name: "Treffer Oracle", exact: true });
  const hit = oracle.getByRole("link").filter({ hasText: "Oracle 100002" });
  await expect(hit).toContainText("Hostname: oracle-demo-03");
  await expect(oracle.locator("mark")).toHaveText("oracle-demo-03");
  await hit.click();
  await expect(page).toHaveURL(/\/bereich\/oracle\/100002\?von=/);
  await expect(page.getByRole("heading", { name: "Oracle 100002" })).toBeVisible();
  // Zurück zur Suche mit demselben Suchbegriff
  await page.getByRole("link", { name: "Zurück zur Suche" }).click();
  await expect(page).toHaveURL(/\/suche\?q=oracle-demo-03$/);
  await expect(page.getByLabel("Suchbegriff")).toHaveValue("oracle-demo-03");

  // Kunde (Groß/Kleinschreibung egal): eigene Gruppe, Link zur Kundenansicht
  await page.getByLabel("Suchbegriff").fill("beispiel a ag");
  await page.getByRole("button", { name: "Suche starten" }).click();
  const customers = page.getByRole("region", { name: "Treffer Kunden" });
  await expect(customers.getByRole("link", { name: "Beispiel A AG" })).toBeVisible();
  await customers.getByRole("link", { name: "Beispiel A AG" }).click();
  await expect(page).toHaveURL(/\/kunden\/\d+$/);
  await expect(page.getByRole("heading", { name: "Kundeninformation" })).toBeVisible();
  await expect(page.getByText("Beispiel A AG").first()).toBeVisible();
});

test("Suche: Strg+K, zu kurzer Begriff, keine Treffer, API prüft die Eingabe", async ({ page, request }) => {
  await login(page, "admin");
  await page.keyboard.press("Control+k");
  if (await page.getByLabel("Gesamtsuche (Taste /)").isVisible()) await expect(page.getByLabel("Gesamtsuche (Taste /)")).toBeFocused();
  else await expect(page).toHaveURL(/\/suche$/);

  await page.goto("/suche?q=x");
  await expect(page.getByText("Bitte mindestens 2 Zeichen eingeben.")).toBeVisible();
  await page.goto("/suche?q=gibt-es-nicht-4711");
  await expect(page.getByTestId("search-summary")).toHaveText("Keine Treffer für „gibt-es-nicht-4711“.");

  expect((await page.request.get("/api/search?q=a")).status()).toBe(400);
  expect((await page.request.get(`/api/search?q=${"x".repeat(101)}`)).status()).toBe(400);
  // Platzhalter gelten als Text
  const wild = await (await page.request.get("/api/search?q=%25%25")).json();
  expect(wild.areas).toEqual([]);
  // Ohne Anmeldung keine Suche
  expect((await request.get("/api/search?q=demo")).status()).toBe(401);
});

test("Suche nach der ID findet den Eintrag", async ({ page }) => {
  await login(page, "admin");
  const res = (await (await page.request.get("/api/search?q=120015")).json()) as { areas: { id: string; items: { id: number; matches: { key: string }[] }[] }[] };
  const windows = res.areas.find((a) => a.id === "windows");
  expect(windows?.items[0].id).toBe(120015);
  expect(windows?.items[0].matches[0].key).toBe("id");

  await page.goto("/suche?q=120015");
  await expect(page.getByTestId("search-summary")).not.toHaveText(/Keine Treffer/);
  await expect(page.getByRole("link", { name: /120015/ }).first()).toBeVisible();
});

test("Suche: ohne Leserecht keine Treffer aus dem Bereich, auch nicht in der Zahl", async ({ browser }) => {
  const admin = await browser.newPage();
  await login(admin, "admin");
  const roles = (await (await admin.request.get("/api/admin/roles")).json()) as { items: { id: number; name: string; description: string; isDefault: boolean; permissions: Record<string, Record<string, boolean>>; members: unknown[] }[] };
  const base = roles.items.find((r) => r.isDefault)!;
  const save = (permissions: typeof base.permissions) =>
    admin.request.put(`/api/admin/roles/${base.id}`, { data: { role: { name: base.name, description: base.description, permissions, members: base.members } } });
  // Grundrolle: Oracle nicht lesen
  expect((await save({ ...base.permissions, oracle: { read: false, create: false, edit: false, delete: false } })).status()).toBe(200);
  try {
    const user = await browser.newPage();
    await login(user, "user");
    const all = await (await admin.request.get("/api/search?q=-demo-")).json();
    expect(all.areas.map((a: { id: string }) => a.id)).toContain("oracle");
    const mine = await (await user.request.get("/api/search?q=-demo-")).json();
    expect(mine.areas.map((a: { id: string }) => a.id)).not.toContain("oracle");
    expect(mine.areas.map((a: { id: string }) => a.id)).toContain("windows");
    expect(JSON.stringify(mine)).not.toContain("oracle-demo");

    await user.goto("/suche?q=-demo-");
    await expect(user.getByRole("region", { name: "Treffer Virtuelle Maschinen" })).toBeVisible();
    await expect(user.getByRole("region", { name: "Treffer Oracle", exact: true })).toHaveCount(0);
    const count = mine.areas.reduce((n: number, a: { total: number }) => n + a.total, 0) + (mine.customers?.total ?? 0);
    await expect(user.getByTestId("search-summary")).toContainText(`${count} Treffer`);
    await user.close();
  } finally {
    expect((await save(base.permissions)).status()).toBe(200);
    await admin.close();
  }
});

test("Kopfleiste: Vorschläge beim Tippen, Pfeiltaste und Enter öffnen den Treffer", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Suchfeld in der Kopfleiste nur auf breiten Bildschirmen");
  await login(page, "admin");
  const field = page.getByLabel("Gesamtsuche (Taste /)");
  await field.fill("oracle-demo-03");
  const options = page.getByRole("listbox", { name: "Vorschläge" }).getByRole("option");
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText("Oracle 100002");
  await expect(page.getByRole("button", { name: "Alle 1 Treffer anzeigen" })).toBeVisible();
  // Liegt über dem Seiteninhalt, nicht dahinter: Probeklick prüft, dass nichts anderes den Vorschlag verdeckt
  await options.first().click({ trial: true, timeout: 3000 });
  // Deckender Hintergrund (nicht durchsichtig über dem Seiteninhalt)
  await expect(page.getByTestId("header-search-panel")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await field.press("ArrowDown");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await field.press("Enter");
  await expect(page).toHaveURL(/\/bereich\/oracle\/100002/);
  await expect(page.getByRole("listbox", { name: "Vorschläge" })).toHaveCount(0);
});

test("Suchseite: volle Breite, fester Kopf ohne Lücke darüber", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Seitenabstand und Breite am Desktop");
  await login(page, "admin");
  await page.goto("/suche?q=gmbh");
  await expect(page.getByTestId("search-summary")).toBeVisible();
  const main = page.locator("main");
  const mainBox = (await main.boundingBox())!;
  const head = page.getByTestId("search-head");
  // Nutzt die ganze Breite des Inhaltsbereichs (bis auf den Seitenabstand)
  expect((await head.boundingBox())!.width).toBeGreaterThan(mainBox.width - 60);
  // Nach unten gescrollt: direkt unter der Kopfleiste liegt der feste Kopf, keine Treffer schauen durch
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  expect(await main.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const x = mainBox.x + mainBox.width / 2;
  const onTop = await page.evaluate(`Boolean(document.elementFromPoint(${x}, ${mainBox.y + 2})?.closest('[data-testid="search-head"]'))`);
  expect(onTop).toBe(true);
});
