import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, username: "admin" | "user") {
  await page.goto("/login");
  await page.getByLabel("Benutzername").fill(username);
  await page.getByLabel("Passwort").fill("test");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Kundenübersicht" })).toBeVisible();
}

const checkChip = (page: Page, label: string) => page.getByRole("group", { name: "Nach Prüfung filtern" }).getByRole("button", { name: new RegExp(`^${label} \\d+$`) });

test("Datenqualität zeigt Befunde aus den erfundenen Testdaten, Filter und Link zum Eintrag", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/bereich/auflistungen");
  await page.getByRole("navigation", { name: "Auflistungen" }).getByRole("link", { name: "Datenqualität" }).click();
  await expect(page).toHaveURL(/\/auflistungen\/datenqualitaet$/);
  await expect(page.getByRole("heading", { name: "Datenqualität" })).toBeVisible();
  await expect(page.getByTestId("quality-total")).toHaveText(/^\d+\s*Befunde?$/);

  // Kunde, den es nicht gibt (Windows-Lizenzen); andere Tests legen weitere Einträge an, daher keine festen Zahlen
  await checkChip(page, "Kunde unbekannt").click();
  await expect(checkChip(page, "Kunde unbekannt")).toHaveAttribute("aria-pressed", "true");
  const table = page.getByRole("region", { name: "Befunde" });
  const row = table.locator("tbody tr", { hasText: "80011" });
  await expect(row).toContainText("Windows-Lizenzen");
  await expect(row).toContainText("80011");
  await expect(row).toContainText("„Unbekannt Test GmbH“ steht nicht in den Kunden");

  // Doppelte IP-Adresse (Virtuelle Maschinen), beide Einträge
  await checkChip(page, "IP-Adresse doppelt").click();
  await page.getByRole("group", { name: "Nach Bereich filtern" }).getByRole("button", { name: /^Virtuelle Maschinen \d+$/ }).click();
  // Je Eintrag ein Befund mit Verweis auf den anderen
  const first = table.locator("tbody tr", { hasText: "„192.0.2.24“ auch bei 120015" });
  const second = table.locator("tbody tr", { hasText: "„192.0.2.24“ auch bei 120014" });
  await expect(first).toContainText("120014");
  await expect(second).toContainText("120015");
  await expect(table.locator("tbody tr", { hasText: "Kunde unbekannt" })).toHaveCount(0);

  // Öffnen führt zur Detailansicht, zurück zum Bericht
  await second.dblclick();
  await expect(page).toHaveURL(/\/bereich\/windows\/120015$/);
  await expect(page.getByRole("heading", { name: "Virtuelle Maschine 120015" })).toBeVisible();
  await page.getByRole("link", { name: "Zurück zu Datenqualität" }).click();
  await expect(page).toHaveURL(/\/auflistungen\/datenqualitaet$/);
  // Filter bleiben für die Sitzung
  await expect(checkChip(page, "IP-Adresse doppelt")).toHaveAttribute("aria-pressed", "true");
});

test("Datenqualität: „Jetzt prüfen“ prüft neu und zeigt die Uhrzeit", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/auflistungen/datenqualitaet");
  const button = page.getByRole("button", { name: "Jetzt prüfen" });
  await expect(button).toBeEnabled();
  await expect(page.getByTestId("quality-checked-at")).toHaveText(/^Stand \d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}:\d{2} Uhr$/);
  const request = page.waitForRequest((r) => r.url().includes("/api/reports/data-quality"));
  await button.click();
  await request;
  await expect(button).toBeEnabled();
  await expect(page.getByTestId("quality-total")).toHaveText(/^\d+\s*Befunde?$/);
});

test("Detailansicht zeigt die Befunde des Eintrags, Eintrag ohne Befund keinen Hinweis", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/bereich/windows/120015");
  const note = page.getByRole("note", { name: "Datenqualität" });
  await expect(note).toContainText("Datenqualität: 1 Befund");
  await expect(note).toContainText("IP-Adresse doppelt: IP-Adresse „192.0.2.24“ auch bei 120014");

  // Nur dieser Eintrag, Prüfung der Eingaben
  const one = await page.request.get("/api/reports/data-quality?area=windows&id=120015");
  expect(one.ok()).toBe(true);
  const body = (await one.json()) as { findings: { area: string; id: number }[] };
  expect(body.findings.length).toBeGreaterThan(0);
  expect(body.findings.every((f) => f.area === "windows" && f.id === 120015)).toBe(true);
  expect((await page.request.get("/api/reports/data-quality?area=gibtesnicht&id=1")).status()).toBe(400);
  expect((await page.request.get("/api/reports/data-quality?area=windows&id=abc")).status()).toBe(400);

  // Eintrag ohne Befund: kein Hinweis
  const all = (await (await page.request.get("/api/reports/data-quality?area=windows")).json()) as { findings: { id: number }[] };
  const clean = Array.from({ length: 30 }, (_, i) => 120000 + i).find((id) => !all.findings.some((f) => f.id === id))!;
  await page.goto(`/bereich/windows/${clean}`);
  await expect(page.getByRole("heading", { name: `Virtuelle Maschine ${clean}` })).toBeVisible();
  await expect(page.getByRole("note", { name: "Datenqualität" })).toHaveCount(0);
});

test("Befund als geprüft markieren: ausgeblendet, mit Vermerk anzeigbar, zurücknehmen", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/auflistungen/datenqualitaet");
  await checkChip(page, "IP-Adresse doppelt").click();
  const table = page.getByRole("region", { name: "Befunde" });
  const row = table.locator("tbody tr", { hasText: "„192.0.2.24“ auch bei 120014" });
  await row.click();
  await page.getByRole("button", { name: "Als geprüft markieren" }).click();
  await page.getByLabel("Bemerkung").fill("gewollt, Test");
  await page.getByRole("group", { name: "Als geprüft markieren" }).getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: "als geprüft markiert" })).toBeVisible();
  await expect(row).toHaveCount(0);
  // Detailansicht: kein Hinweis mehr für diesen Befund
  const notes = await (await page.request.get("/api/reports/data-quality?area=windows&id=120015")).json();
  expect(notes.findings.find((f: { check: string }) => f.check === "duplicateIp").ack.note).toBe("gewollt, Test");

  await page.getByRole("button", { name: /^Geprüfte anzeigen \d+$/ }).click();
  await expect(row).toContainText("gewollt, Test");
  await row.click();
  await page.getByRole("button", { name: "Vermerk entfernen" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Vermerk entfernt" })).toBeVisible();
  await expect(row).not.toContainText("gewollt, Test");
  expect((await page.request.post("/api/reports/data-quality/ack", { data: { area: "windows", id: 1, check: "gibtesnicht" } })).status()).toBe(400);
});

test("Kunde zuordnen: unbekannter Kunde wird aus der Liste gesetzt, Befund verschwindet", async ({ page }, testInfo) => {
  // Ändert den erfundenen Eintrag 80010: nur einmal (Desktop)
  test.skip(testInfo.project.name !== "desktop", "ändert Testdaten");
  await login(page, "admin");
  await page.goto("/auflistungen/datenqualitaet");
  await checkChip(page, "Kunde unbekannt").click();
  const table = page.getByRole("region", { name: "Befunde" });
  const row = table.locator("tbody tr", { hasText: "80010" });
  await row.click();
  await page.getByRole("button", { name: "Kunde zuordnen" }).click();
  const panel = page.getByRole("group", { name: "Kunde zuordnen" });
  await panel.getByLabel("Kunde").click();
  const option = page.getByRole("listbox").getByRole("option").nth(3);
  const customer = (await option.innerText()).trim();
  await option.click();
  await panel.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: `Kunde „${customer}“ zugeordnet` })).toBeVisible();
  await expect(row).toHaveCount(0);
  // 80011 bleibt unverändert, am Eintrag steht der neue Kunde, im Verlauf die Änderung
  await expect(table.locator("tbody tr", { hasText: "80011" })).toBeVisible();
  await page.goto("/bereich/lizenzen/80010");
  await expect(page.getByText(customer).first()).toBeVisible();
  await expect(page.getByText("Unbekannt Zuordnen GmbH").first()).toBeVisible();
});

test("Einzelne Felder ändern: nur erlaubte Felder, Grundrolle nicht", async ({ page, browser }) => {
  await login(page, "admin");
  const put = (data: unknown) => page.request.put("/api/areas/server/10000", { data });
  expect((await put({ partial: true, values: { gibtesnicht: "x" }, original: {} })).status()).toBe(403);
  expect((await put({ partial: true, values: {}, original: {} })).status()).toBe(400);
  const user = await browser.newPage();
  await login(user, "user");
  expect((await user.request.put("/api/areas/server/10000", { data: { partial: true, values: { notes: "x" }, original: { notes: "" } } })).status()).toBe(403);
  await user.close();
});

test("Datenqualität: nur Bereiche mit Leserecht", async ({ browser }) => {
  const admin = await browser.newPage();
  await login(admin, "admin");
  const roles = (await (await admin.request.get("/api/admin/roles")).json()) as { items: { id: number; name: string; description: string; isDefault: boolean; permissions: Record<string, Record<string, boolean>>; members: unknown[] }[] };
  const base = roles.items.find((r) => r.isDefault)!;
  const save = (permissions: typeof base.permissions) =>
    admin.request.put(`/api/admin/roles/${base.id}`, { data: { role: { name: base.name, description: base.description, permissions, members: base.members } } });
  expect((await save({ ...base.permissions, lizenzen: { read: false, create: false, edit: false, delete: false } })).status()).toBe(200);
  try {
    const user = await browser.newPage();
    await login(user, "user");
    const all = await (await admin.request.get("/api/reports/data-quality")).json();
    expect(all.areas).toContain("lizenzen");
    const mine = await (await user.request.get("/api/reports/data-quality")).json();
    expect(mine.areas).not.toContain("lizenzen");
    expect(mine.findings.some((f: { area: string }) => f.area === "lizenzen")).toBe(false);

    await user.goto("/auflistungen/datenqualitaet");
    await expect(user.getByTestId("quality-total")).toHaveText(new RegExp(`^${mine.findings.length}\\s*Befunde?$`));
    const count = (check: string) => mine.findings.filter((f: { check: string }) => f.check === check).length;
    await expect(checkChip(user, "Kunde unbekannt")).toHaveText(new RegExp(` ${count("unknownCustomer")}$`));
    expect(count("duplicateIp")).toBeGreaterThanOrEqual(2);
    await expect(checkChip(user, "IP-Adresse doppelt")).toHaveText(new RegExp(` ${count("duplicateIp")}$`));
    await user.close();
  } finally {
    expect((await save(base.permissions)).status()).toBe(200);
    await admin.close();
  }
});

test("Datenqualität: feste Seitenhöhe am Desktop, nur die Tabelle scrollt", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Auf schmalen Bildschirmen scrollt die Seite");
  await login(page, "admin");
  await page.goto("/auflistungen/datenqualitaet");
  await expect(page.getByTestId("quality-total")).toBeVisible();
  // Die Seite selbst scrollt nicht, die Tabelle endet im Fenster und scrollt in sich
  expect(await page.evaluate("document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight")).toBeLessThanOrEqual(1);
  const table = (await page.getByRole("region", { name: "Befunde" }).boundingBox())!;
  // … und reicht wie bei den Übersichten bis unten (bis auf den Seitenabstand)
  expect(page.viewportSize()!.height - (table.y + table.height)).toBeGreaterThanOrEqual(0);
  expect(page.viewportSize()!.height - (table.y + table.height)).toBeLessThan(40);
});
