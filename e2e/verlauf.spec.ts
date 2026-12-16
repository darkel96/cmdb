import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, username: string) {
  await page.goto("/login");
  await page.getByLabel("Benutzername").fill(username);
  await page.getByLabel("Passwort").fill("test");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Kundenübersicht" })).toBeVisible();
}

interface Entry {
  area: string;
  itemId: number;
  action: string;
  username: string;
  itemName?: string;
  changes: { label: string; old?: string; new?: string }[];
}

test("Globaler Änderungsverlauf: Änderung erscheint, Filter, Link zum Eintrag", async ({ page }) => {
  await login(page, "admin");
  const mark = `Globalstadt-${Date.now()}`;
  const name = `Verlauf Global ${Date.now()}`;
  const created = await page.request.post("/api/customers", { data: { values: { name, country: "Deutschland", city: `${mark}-alt` } } });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = await created.json();
  const edited = await page.request.put(`/api/customers/${id}`, { data: { values: { name, country: "Deutschland", city: `${mark}-neu`, zip: "", address: "", email: "" } } });
  expect(edited.status(), await edited.text()).toBe(200);

  // Status an einem Server (Auslaufende Kundensysteme)
  const server = (await (await page.request.get("/api/areas/server")).json()).items.find((r: { status: string }) => !r.status);
  expect((await page.request.put(`/api/areas/server/${server.id}/status`, { data: { values: { status: "Angeboten" }, original: { status: "" } } })).status()).toBe(200);

  // Dienst: Filter Bereich und Aktion, Freitext
  const byStatus = await (await page.request.get("/api/history/all?area=server&action=status")).json();
  expect(byStatus.items.some((e: Entry) => e.itemId === server.id && e.action === "status")).toBe(true);
  expect(byStatus.items.every((e: Entry) => e.area === "server" && e.action === "status")).toBe(true);
  // Systeme mit Bezeichnung und Kunde
  const statusEntry = byStatus.items.find((e: Entry) => e.itemId === server.id);
  expect(statusEntry.itemName).toBe(server.model);
  expect(statusEntry.itemCompany).toBe(server.company);
  const byText = await (await page.request.get(`/api/history/all?q=${encodeURIComponent(mark)}`)).json();
  expect(byText.items.map((e: Entry) => `${e.area}:${e.itemId}:${e.action}`)).toEqual([`kunden:${id}:geändert`, `kunden:${id}:angelegt`]);
  expect(byText.items[0].itemName).toBe(name);
  expect((await page.request.get("/api/history/all?from=2026-13-01")).status()).toBe(400);
  expect((await page.request.get("/api/history/all?area=gibtsnicht")).status()).toBe(404);

  // Seite: Auflistungen › Änderungsverlauf
  await page.goto("/bereich/auflistungen");
  await page.getByRole("navigation", { name: "Auflistungen" }).getByRole("link", { name: "Änderungsverlauf" }).click();
  const section = page.getByRole("region", { name: "Änderungsverlauf" });
  await expect(section.getByRole("heading", { name: "Änderungsverlauf" })).toBeVisible();
  await section.getByLabel("Freitext").fill(mark);
  const entries = section.getByTestId("history-entry");
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText(`Stadt: ${mark}-alt → ${mark}-neu`);
  await expect(entries.first()).toContainText("admin");
  await expect(section.getByTestId("history-total")).toContainText("2");

  // Filter Aktion: nur „Angelegt“
  await section.getByLabel("Aktion").selectOption("angelegt");
  await expect(entries).toHaveCount(1);
  await section.getByLabel("Aktion").selectOption("");
  await expect(entries).toHaveCount(2);

  // Link zum Kunden
  await entries.first().getByRole("link", { name }).click();
  await expect(page).toHaveURL(new RegExp(`/kunden/${id}`));

  // Aufräumen: Testdaten der anderen Tests unverändert lassen
  expect((await page.request.put(`/api/areas/server/${server.id}/status`, { data: { values: { status: "" }, original: { status: "Angeboten" } } })).status()).toBe(200);
  expect((await page.request.delete(`/api/customers/${id}`, { data: {} })).status()).toBe(204);
});

test("Globaler Änderungsverlauf: ohne Leserecht keine Einträge des Bereichs", async ({ browser }) => {
  const admin = await browser.newPage();
  await login(admin, "admin");
  // Änderung an einem Oracle-Eintrag
  const form = await (await admin.request.get("/api/areas/oracle/form")).json();
  const values: Record<string, string> = { hostname: `ora-global-${Date.now()}`, dbVersion: "19.3.0.0" };
  for (const [key, options] of Object.entries(form.options as Record<string, string[]>)) values[key] ??= options[0];
  const created = await admin.request.post("/api/areas/oracle", { data: { values } });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = await created.json();
  const all = await (await admin.request.get(`/api/history/all?q=${values.hostname}`)).json();
  expect(all.items.map((e: Entry) => `${e.area}:${e.itemId}`)).toEqual([`oracle:${id}`]);

  const roles = (await (await admin.request.get("/api/admin/roles")).json()) as {
    items: { id: number; name: string; description: string; isDefault: boolean; permissions: Record<string, Record<string, boolean>>; members: unknown[] }[];
  };
  const base = roles.items.find((r) => r.isDefault)!;
  const save = (permissions: typeof base.permissions) =>
    admin.request.put(`/api/admin/roles/${base.id}`, { data: { role: { name: base.name, description: base.description, permissions, members: base.members } } });
  // Grundrolle: Oracle nicht lesen
  expect((await save({ ...base.permissions, oracle: { read: false, create: false, edit: false, delete: false } })).status()).toBe(200);
  try {
    const user = await browser.newPage();
    await login(user, "user");
    const mine = await (await user.request.get(`/api/history/all?q=${values.hostname}`)).json();
    expect(mine.items).toEqual([]);
    expect(mine.areas).not.toContain("oracle");
    expect(mine.areas).toContain("server");
    const everything = await (await user.request.get("/api/history/all?limit=500")).json();
    expect(everything.items.some((e: Entry) => e.area === "oracle")).toBe(false);
    expect((await user.request.get("/api/history/all?area=oracle")).status()).toBe(403);

    await user.goto("/auflistungen/verlauf");
    const section = user.getByRole("region", { name: "Änderungsverlauf" });
    // Auswahl Bereich: nur Bereiche mit Leserecht
    await expect(section.locator('#verlauf-bereich option[value="server"]')).toHaveCount(1);
    await expect(section.locator('#verlauf-bereich option[value="oracle"]')).toHaveCount(0);
    await expect(section.locator("#verlauf-bereich option")).toHaveCount(mine.areas.length + 1);
    await section.getByLabel("Freitext").fill(values.hostname);
    await expect(section.getByText("Keine Änderungen im Zeitraum.")).toBeVisible();
    await user.close();
  } finally {
    expect((await save(base.permissions)).status()).toBe(200);
    await admin.close();
  }
});
