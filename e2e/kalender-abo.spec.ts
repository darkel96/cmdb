import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Kalender-Abo „Auslaufender Support“ (e2e/kalender.spec.ts prüft das Datumsfeld)

async function login(page: Page, username: string) {
  await page.goto("/login");
  await page.getByLabel("Benutzername").fill(username);
  await page.getByLabel("Passwort").fill("test");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Kundenübersicht" })).toBeVisible();
}

const tokenOf = (url: string) => new URL(url).searchParams.get("token") ?? "";
/** Feed ohne Cookies abrufen, wie ein Kalender-Programm */
const feed = (request: APIRequestContext, token: string) => request.get(`/api/calendar.ics?token=${encodeURIComponent(token)}`, { headers: { cookie: "" } });
const unfold = (ics: string) => ics.replace(/\r\n /g, "");

/** Support-Ende eines Servers in 60 Tagen setzen (nicht im Archiv); liefert die erwartete UID und das Zurücksetzen */
async function serverInWindow(page: Page): Promise<{ uid: string; restore: () => Promise<void> }> {
  const rows = (await (await page.request.get("/api/areas/server")).json()).items as { id: number; status: string }[];
  const server = rows.find((r) => !["Verlängert", "Abgeschlossen"].includes(r.status ?? ""))!;
  const row = await (await page.request.get(`/api/areas/server/${server.id}`)).json();
  const original = Object.fromEntries(Object.entries(row).filter(([k]) => k !== "id").map(([k, v]) => [k, String(v ?? "")]));
  const date = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
  const edited = await page.request.put(`/api/areas/server/${server.id}`, { data: { values: { ...original, supportUntil: date }, original } });
  expect(edited.status(), await edited.text()).toBe(200);
  // Andere Tests (z. B. Auslaufend) hängen an der Reihenfolge der Support-Daten: danach wieder zurücksetzen
  const restore = async () => {
    const res = await page.request.put(`/api/areas/server/${server.id}`, { data: { values: original, original: { ...original, supportUntil: date } } });
    expect(res.status(), await res.text()).toBe(200);
  };
  return { uid: `UID:server-${server.id}-${date.replace(/-/g, "")}@cmdb`, restore };
}

test("Kalender-Abo: Token erzeugen, Feed ohne Sitzung, widerrufen, falscher Token", async ({ page, request }) => {
  await login(page, "admin");
  const { uid, restore } = await serverInWindow(page);
  expect((await (await page.request.get("/api/calendar/token")).json()).available).toBe(true);
  const created = await page.request.post("/api/calendar/token", { data: {} });
  expect(created.status(), await created.text()).toBe(201);
  const { url } = await created.json();
  expect(url).toContain("/api/calendar.ics?token=");
  const token = tokenOf(url);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  // Der Token steht nur in dieser Antwort, nie im Status
  const status = await (await page.request.get("/api/calendar/token")).json();
  expect(status.exists).toBe(true);
  expect(JSON.stringify(status)).not.toContain(token);

  const res = await feed(request, token);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("text/calendar; charset=utf-8");
  expect(res.headers()["cache-control"]).toBe("private, max-age=900");
  const ics = await res.text();
  expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
  expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  expect(unfold(ics)).toContain(uid);
  expect(unfold(ics)).toContain("SUMMARY:Support endet: Server");
  expect(unfold(ics)).toContain("DTSTART;VALUE=DATE:");
  expect((await (await page.request.get("/api/calendar/token")).json()).lastUsedAt).toBeTruthy();
  await restore();

  // Widerrufen → 404; falscher Token → 404 ohne Details
  expect((await page.request.delete("/api/calendar/token", { data: {} })).status()).toBe(204);
  const revoked = await feed(request, token);
  expect(revoked.status()).toBe(404);
  expect(await revoked.text()).not.toContain("widerrufen");
  expect((await feed(request, `${token.slice(0, 42)}${token.endsWith("A") ? "B" : "A"}`)).status()).toBe(404);
  // Ohne Anmeldung keine Token-Verwaltung
  expect((await request.get("/api/calendar/token", { headers: { cookie: "" } })).status()).toBe(401);
});

test("Kalender-Abo in der Oberfläche: Adresse einmal anzeigen, Feed abrufen, widerrufen", async ({ page, request }) => {
  await login(page, "admin");
  await page.goto("/auflistungen/auslaufend");
  await page.getByRole("button", { name: "Kalender abonnieren" }).click();
  const panel = page.getByRole("region", { name: "Kalender-Abo" });
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: /Adresse erzeugen/ }).click();
  const field = panel.getByLabel(/Ihre Abo-Adresse/);
  await expect(field).toHaveValue(/\/api\/calendar\.ics\?token=/);
  await expect(panel).toContainText("wie ein Passwort");
  const token = tokenOf(await field.inputValue());
  expect((await feed(request, token)).status()).toBe(200);
  await expect(panel.getByTestId("calendar-status")).toContainText("Abo aktiv seit");

  await panel.getByRole("button", { name: "Widerrufen" }).click();
  await expect(panel.getByRole("status")).toContainText("widerrufen");
  await expect(field).toHaveCount(0);
  expect((await feed(request, token)).status()).toBe(404);

  // Nach dem Neuladen wird die Adresse nicht wieder angezeigt
  await panel.getByRole("button", { name: /Adresse erzeugen/ }).click();
  await expect(field).toHaveValue(/token=/);
  await page.reload();
  await page.getByRole("button", { name: "Kalender abonnieren" }).click();
  await expect(page.getByRole("region", { name: "Kalender-Abo" }).getByTestId("calendar-status")).toContainText("Abo aktiv seit");
  await expect(page.getByLabel(/Ihre Abo-Adresse/)).toHaveCount(0);
  expect((await page.request.delete("/api/calendar/token", { data: {} })).status()).toBe(204);
});

test("Kalender-Abo: „Alle Sitzungen beenden“ durch einen Admin macht den Token ungültig", async ({ browser, request }) => {
  const user = await browser.newPage();
  await login(user, "user");
  const created = await user.request.post("/api/calendar/token", { data: {} });
  expect(created.status(), await created.text()).toBe(201);
  const token = tokenOf((await created.json()).url);
  expect((await feed(request, token)).status()).toBe(200);

  const admin = await browser.newPage();
  await login(admin, "admin");
  expect((await admin.request.post("/api/admin/sessions/revoke", { data: { username: "user" } })).status()).toBe(204);
  expect((await feed(request, token)).status()).toBe(404);
  await user.close();
  await admin.close();
});
