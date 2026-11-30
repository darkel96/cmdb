import { expect, test, type Page } from "@playwright/test";
import { scheduledDay } from "../src/lib/reminderMail";

async function login(page: Page, username: "admin" | "user") {
  await page.goto("/login");
  await page.getByLabel("Benutzername").fill(username);
  await page.getByLabel("Passwort").fill("test");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Kundenübersicht" })).toBeVisible();
}

test("Zeitplan: letzter, erster und dritter Wochentag im Monat", () => {
  // November 2026: Montage am 2., 9., 16., 23., 30.
  expect(scheduledDay(2026, 11, 1, "last")).toBe(30);
  expect(scheduledDay(2026, 11, 1, "1")).toBe(2);
  expect(scheduledDay(2026, 11, 1, "3")).toBe(16);
  // Dezember 2026: letzter Montag 28., letzter Sonntag 27.
  expect(scheduledDay(2026, 12, 1, "last")).toBe(28);
  expect(scheduledDay(2026, 12, 7, "last")).toBe(27);
  // Februar 2027: erster Montag am 1.
  expect(scheduledDay(2027, 2, 1, "1")).toBe(1);
});

test("Monatsmail: Empfänger und Inhalt einstellen, Vorschau, Test-Mail, an alle senden", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Einstellungen gelten für den ganzen Testdienst");
  await login(page, "admin");
  await page.goto("/verwaltung?tab=monatsmail");
  await expect(page.getByRole("tab", { name: "Monatsmail" })).toHaveAttribute("aria-selected", "true");

  // Ungültige Adresse wird abgelehnt
  await page.getByLabel("An", { exact: true }).fill("kein-mail");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("alert")).toContainText("keine gültige E-Mail-Adresse");

  await page.getByLabel("An", { exact: true }).fill("team-a@example.org; team-b@example.org");
  await page.getByLabel("CC", { exact: true }).fill("leitung@example.org");
  await page.getByLabel("Betreff", { exact: true }).fill("Projekt-IT | Auslaufende Kundensysteme");
  await page.getByLabel("Überschrift").fill("Musterfirma");
  await page.getByLabel("Automatisch senden").check();

  // Vorschau zeigt Betreff, Überschrift und die Liste
  await expect(page.getByLabel("Betreff der Vorschau")).toHaveText("Projekt-IT | Auslaufende Kundensysteme");
  const frame = page.frameLocator('iframe[title="Vorschau der Monatsmail"]');
  await expect(frame.getByText("Musterfirma")).toBeVisible();
  await expect(frame.getByRole("link", { name: "Auslaufende Verträge anzeigen" })).toHaveAttribute("href", /\/auflistungen\/auslaufend$/);
  // Standard: nur der Link, keine Liste
  await expect(frame.getByText("Support bis", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("main").getByRole("status")).toHaveText("Gespeichert.");
  await expect(page.getByLabel("Nächster Versand")).toContainText("nächster Versand");

  await page.getByLabel(/Test-Mail an/).fill("ich@example.org");
  await page.getByRole("button", { name: "Test-Mail senden" }).click();
  await expect(page.getByRole("main").getByRole("status")).toContainText("ich@example.org");

  await page.getByRole("button", { name: "Jetzt an alle senden" }).click();
  await expect(page.getByText("Jetzt an alle 3 Empfänger senden?")).toBeVisible();
  await page.getByRole("button", { name: "Ja, senden" }).click();
  await expect(page.getByText(/zuletzt .* von admin an 3 Empfänger/)).toBeVisible();

  // Liste zuschalten: Vorschau mit Tabelle
  await page.getByLabel(/Liste der auslaufenden Systeme/).check();
  await expect(frame.getByText("Support bis", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Verwerfen" }).click();
  await expect(page.getByLabel(/Liste der auslaufenden Systeme/)).not.toBeChecked();
});

test("Monatsmail: eigenes HTML mit Platzhaltern, Hinweis ohne {link}", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Einstellungen gelten für den ganzen Testdienst");
  await login(page, "admin");
  await page.goto("/verwaltung?tab=monatsmail");
  await page.getByLabel("Eigenes HTML").check();
  const html = page.getByLabel("HTML der Mail");
  await expect(html).toHaveValue(/\{link\}/);

  await html.fill('<h1 style="color:{farbe}">Hallo {ueberschrift}</h1><p>{anzahl} Systeme</p><a href="{link}">{linktext}</a>{liste}');
  const frame = page.frameLocator('iframe[title="Vorschau der Monatsmail"]');
  await expect(frame.getByRole("heading", { name: /^Hallo / })).toBeVisible();
  await expect(frame.getByText(/^\d+ Systeme$/)).toBeVisible();
  await expect(frame.getByText("Support bis", { exact: true })).toBeVisible();

  // Ohne {link} warnt die Seite, speichern geht trotzdem
  await html.fill("<p>{ueberschrift}</p>");
  await expect(page.getByText("Im eigenen HTML fehlt {link}")).toBeVisible();

  await page.getByRole("button", { name: "Vorlage wiederherstellen" }).click();
  await expect(html).toHaveValue(/\{link\}/);
  await expect(page.getByText("Im eigenen HTML fehlt {link}")).toHaveCount(0);

  await page.getByLabel(/^Standard/).check();
  await expect(page.getByLabel("HTML der Mail")).toHaveCount(0);
  await page.getByRole("button", { name: "Verwerfen" }).click();
});

test("Monatsmail: nur für Admins", async ({ page }) => {
  await login(page, "user");
  expect((await page.request.get("/api/admin/monatsmail")).status()).toBe(403);
  await page.goto("/verwaltung?tab=monatsmail");
  await expect(page.getByRole("tab", { name: "Monatsmail" })).toHaveCount(0);
});
