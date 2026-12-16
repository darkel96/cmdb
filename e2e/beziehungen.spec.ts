import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, username: "admin" | "user") {
  await page.goto("/login");
  await page.getByLabel("Benutzername").fill(username);
  await page.getByLabel("Passwort").fill("test");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Kundenübersicht" })).toBeVisible();
}

test("Beziehungen: Server mit Windows-Lizenz verknüpfen, auf beiden Seiten sichtbar, im Verlauf, entfernen", async ({ page }, testInfo) => {
  // Je Projekt ein eigener Server, damit sich Desktop und Mobil nicht stören
  const serverId = testInfo.project.name === "desktop" ? 10005 : 10006;
  await login(page, "admin");
  await page.goto(`/bereich/server/${serverId}`);
  const panel = page.getByRole("region", { name: "Beziehungen" });
  await expect(panel).toContainText("Keine Beziehungen");
  await panel.getByRole("button", { name: "Verknüpfen" }).click();
  await panel.getByLabel("Bereich").selectOption("windows");
  await panel.getByLabel("Eintrag").click();
  await page.getByRole("listbox").getByRole("option", { name: /^120015 · / }).click();
  await panel.getByLabel("Bemerkung zur Beziehung").fill("Lizenz für diesen Server");
  await panel.getByRole("button", { name: "Speichern" }).click();
  const relation = panel.getByTestId("relation");
  await expect(relation).toHaveCount(1);
  await expect(relation).toContainText(/Windows-Lizenz 120015|120015/);
  await expect(relation).toContainText("„Lizenz für diesen Server“");
  await expect(page.getByRole("region", { name: "Änderungsverlauf" })).toContainText("Beziehung");

  // Doppelt, mit sich selbst, ohne Recht: abgelehnt
  const post = (data: unknown) => page.request.post("/api/relations", { data });
  expect((await post({ from: { area: "windows", id: 120015 }, to: { area: "server", id: serverId }, note: "" })).status()).toBe(409);
  expect((await post({ from: { area: "server", id: serverId }, to: { area: "server", id: serverId } })).status()).toBe(400);
  expect((await post({ from: { area: "server", id: serverId }, to: { area: "server", id: 99999999 } })).status()).toBe(404);
  expect((await post({ from: { area: "kunden", id: 1 }, to: { area: "server", id: serverId } })).status()).toBe(400);

  // Gegenseite zeigt den Server
  await relation.getByRole("link").click();
  await expect(page).toHaveURL(/\/bereich\/windows\/120015$/);
  const other = page.getByRole("region", { name: "Beziehungen" }).getByTestId("relation").filter({ hasText: `${serverId}` });
  await expect(other).toHaveCount(1);

  // Grundrolle sieht die Beziehung, darf sie aber nicht entfernen
  const user = await page.context().browser()!.newPage();
  await login(user, "user");
  const list = await (await user.request.get(`/api/relations/server/${serverId}`)).json();
  expect(list.items.map((i: { area: string; id: number }) => `${i.area}:${i.id}`)).toContain("windows:120015");
  const relationId = list.items.find((i: { area: string }) => i.area === "windows").relationId;
  const denied = await user.request.delete(`/api/relations/${relationId}`, { data: {} });
  expect(denied.status()).toBe(403);
  expect((await denied.json()).error).not.toBe("Anfrage abgelehnt.");
  await user.close();

  await other.getByRole("button", { name: `Beziehung zu Server ${serverId} entfernen` }).click();
  await expect(other).toHaveCount(0);
  await page.goto(`/bereich/server/${serverId}`);
  await expect(page.getByRole("region", { name: "Beziehungen" })).toContainText("Keine Beziehungen");
});
