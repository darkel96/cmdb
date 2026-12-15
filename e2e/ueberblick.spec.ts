import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, username: "admin" | "user") {
  await page.goto("/login");
  await page.getByLabel("Benutzername").fill(username);
  await page.getByLabel("Passwort").fill("test");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Kundenübersicht" })).toBeVisible();
}

test("Startseite: Überblick mit Zahlen aus dem Dienst, Kachel öffnet die Auflistung", async ({ page }) => {
  await login(page, "admin");
  const overview = page.getByRole("region", { name: "Überblick" });
  await expect(overview).toHaveAttribute("aria-busy", "false");
  const data = await (await page.request.get("/api/dashboard")).json();
  expect(data.expiring.open).toBeGreaterThan(0);
  expect(data.quality.findings).toBeGreaterThan(0);

  const tile = (label: string) => overview.getByRole("link", { name: new RegExp(label) });
  await expect(tile("Auslaufender Support").getByTestId("tile-value")).toHaveText(String(data.expiring.open));
  await expect(tile("Datenqualität").getByTestId("tile-value")).toHaveText(String(data.quality.findings));
  await expect(tile("Änderungen")).toBeVisible();

  await tile("Auslaufender Support").click();
  await expect(page).toHaveURL(/\/auflistungen\/auslaufend$/);
  await expect(page.getByRole("heading", { name: "Auslaufende Kundensysteme" })).toBeVisible();
});

test("Überblick: Dienst prüft Anmeldung", async ({ request }) => {
  expect((await request.get("/api/dashboard")).status()).toBe(401);
});
