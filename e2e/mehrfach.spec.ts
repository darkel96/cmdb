import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, username: "admin" | "user") {
  await page.goto("/login");
  await page.getByLabel("Benutzername").fill(username);
  await page.getByLabel("Passwort").fill("test");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Kundenübersicht" })).toBeVisible();
}

test("Mehrfach bearbeiten: ein Feld an mehreren ausgewählten Servern setzen", async ({ page }, testInfo) => {
  await login(page, "admin");
  await page.goto("/bereich/server");
  const table = page.getByRole("region", { name: "Übersicht Server" });
  await expect(table.getByRole("button", { name: /^Mehrfach bearbeiten/ })).toHaveCount(0);
  await table.getByLabel("Zeile 10020 auswählen").check();
  await table.getByLabel("Zeile 10021 auswählen").check();
  await table.getByRole("button", { name: "Mehrfach bearbeiten (2)" }).click();

  const panel = page.getByRole("group", { name: "Mehrfach bearbeiten" });
  await expect(panel).toContainText("2 Einträge ausgewählt (10020, 10021)");
  await panel.getByLabel("Feld").click();
  await page.getByRole("listbox").getByRole("option", { name: "Besonderheiten", exact: true }).click();
  const value = `Mehrfach ${testInfo.project.name}`;
  await panel.getByLabel("Neuer Wert").fill(value);
  await panel.getByRole("button", { name: "An 2 Einträgen setzen" }).click();

  await expect(page.getByRole("status").filter({ hasText: "Besonderheiten: 2 Einträge geändert." })).toBeVisible();
  await expect(panel).toHaveCount(0);
  for (const id of ["10020", "10021"]) await expect(table.locator("tbody tr", { hasText: id }).first()).toContainText(value);
  // Auswahl ist aufgehoben, übrige Server unverändert
  await expect(table.getByLabel("Zeile 10020 auswählen")).not.toBeChecked();
  await expect(table.locator("tbody tr", { hasText: "10019" }).first()).not.toContainText(value);
});

test("Mehrfach bearbeiten: alle gefilterten auswählen; ohne Bearbeiten-Recht keine Auswahl", async ({ page, browser }) => {
  await login(page, "admin");
  await page.goto("/bereich/server");
  const table = page.getByRole("region", { name: "Übersicht Server" });
  await table.getByLabel("Suchen").fill("1001");
  await table.getByLabel("Alle gefilterten Zeilen auswählen").check();
  await expect(table.getByRole("button", { name: /^Mehrfach bearbeiten \(1[0-9]\)$/ })).toBeVisible();
  await table.getByLabel("Alle gefilterten Zeilen auswählen").uncheck();
  await expect(table.getByRole("button", { name: /^Mehrfach bearbeiten/ })).toHaveCount(0);

  const user = await browser.newPage();
  await login(user, "user");
  await user.goto("/bereich/server");
  await expect(user.getByRole("heading", { name: "Übersicht Server" })).toBeVisible();
  await expect(user.getByLabel("Alle gefilterten Zeilen auswählen")).toHaveCount(0);
  await user.close();
});
