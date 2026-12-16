import { expect, test, type Page } from "@playwright/test";

async function openArea(page: Page, link: string, heading: string) {
  await page.goto("/login");
  await page.getByLabel("Benutzername").fill("user");
  await page.getByLabel("Passwort").fill("test");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Kundenübersicht" })).toBeVisible();
  const toggle = page.getByRole("button", { name: "Menü ein- oder ausblenden" });
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" }).locator("visible=true");
  await nav.getByRole("button", { name: "Hardware" }).click();
  await nav.getByRole("link", { name: link, exact: true }).click();
  await expect(page.getByRole("heading", { name: heading })).toBeVisible();
}

const openServers = (page: Page) => openArea(page, "Server", "Übersicht Server");

test("Übersicht Server: Spalten in einheitlicher Reihenfolge, Öffnen der markierten Zeile", async ({ page }) => {
  await openServers(page);
  const table = page.getByRole("region", { name: "Übersicht Server" });
  for (const label of ["ID", "Firma", "Lieferant", "Lieferdatum", "Bestellnummer", "Hersteller", "Modell", "Servertyp", "Servicetag", "Wartungstyp", "Support bis", "EOL", "Besonderheiten"]) {
    await expect(table.getByRole("columnheader", { name: label, exact: true })).toHaveCount(1);
  }
  // 24 erfundene Server, dazu ggf. die im Test „Anlage“ angelegten (der Dienst behält sie bis zum Neustart)
  await expect(page.getByTestId("table-status")).toHaveText(/^Seite 1 von 1 \((2[4-9]) Elemente\)$/);

  const open = page.getByRole("button", { name: "Öffnen" });
  await expect(open).toBeDisabled();
  await table.locator("tbody tr").nth(1).click();
  await expect(open).toBeEnabled();
  await open.click();
  await expect(page.getByRole("heading", { name: /^Server 10001/ })).toBeVisible();
  await expect(page.getByText("Nur lesend.")).toBeVisible();

  await page.getByRole("link", { name: "Zurück zur Übersicht Server" }).click();
  await expect(page.getByRole("heading", { name: "Übersicht Server" })).toBeVisible();
});

test("Übersicht Server: Doppelklick öffnet, Datum sortiert chronologisch", async ({ page }) => {
  await openServers(page);
  const table = page.getByRole("region", { name: "Übersicht Server" });
  await table.getByRole("button", { name: "Support bis", exact: true }).click();
  const dates = await table.locator("tbody tr td:nth-child(11)").allTextContents();
  const iso = dates.map((d) => { const [dd, mm, yy] = d.split("."); return `20${yy}-${mm}-${dd}`; });
  expect(iso).toEqual([...iso].sort());

  await table.locator("tbody tr").first().dblclick();
  await expect(page.getByRole("heading", { name: /^Server \d+/ })).toBeVisible();
});

test("Übersicht Switche: Spalten in einheitlicher Reihenfolge, Öffnen zeigt alle Felder", async ({ page }) => {
  await openArea(page, "Switche", "Übersicht Switche");
  const table = page.getByRole("region", { name: "Übersicht Switche" });
  const headers = await table.getByRole("columnheader").allTextContents();
  expect(headers.slice(0, 10).map((h) => h.trim())).toEqual(["ID", "Firma", "Hersteller", "Modell", "Servicetag", "LWL-Typ", "Lieferant", "Bestellnummer", "Support bis", "Besonderheiten"]);
  // 18 erfundene Switche, dazu ggf. der im Test „Anlage Switch“ angelegte
  await expect(page.getByTestId("table-status")).toHaveText(/^Seite 1 von 1 \((1[89]|2[0-9]) Elemente\)$/);

  await table.locator("tbody tr").first().dblclick();
  await expect(page.getByRole("heading", { name: /^Switch 20000/ })).toBeVisible();
  for (const label of ["Typ", "EOL", "Status", "LWL-Typ"]) await expect(page.getByText(label, { exact: true })).toBeVisible();
});

test("Seitenleiste Hardware in der Reihenfolge wie GAPTEQ", async ({ page }) => {
  await openServers(page);
  const toggle = page.getByRole("button", { name: "Menü ein- oder ausblenden" });
  if ((await toggle.isVisible()) && (await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" }).locator("visible=true");
  const items = nav.getByRole("button", { name: "Hardware" }).locator("xpath=..").getByRole("link");
  await expect(items).toHaveText(["Server", "Switche", "MDE", "Storage", "Client"]);
});

test("Software- und Lizenzbereiche: Spalten in einheitlicher Reihenfolge", async ({ page }) => {
  await openArea(page, "Server", "Übersicht Server");
  const expected: Record<string, string[]> = {
    vmware: ["ID", "Firma", "Lizenztyp", "Lizenz", "Lizenznehmer", "Lieferant", "Bestellnummer", "Support bis", "Besonderheiten"],
    tsplus: ["ID", "Firma", "Lizenztyp", "Lizenz", "Anzahl Lizenzen", "Lieferant", "Bestellnummer", "Support bis", "Besonderheiten"],
    veeam: ["ID", "Firma", "Lizenztyp", "Lizenz", "Lizenznehmer", "Lieferant", "Bestellnummer", "Support bis", "Besonderheiten"],
    prtg: ["ID", "Firma", "Anzahl Sensoren", "Lieferant", "Bestellnummer", "Lieferdatum", "Support bis", "EOL", "Besonderheiten"],
    windows: ["ID", "Firma", "Typ", "Funktion", "Hostname", "IP-Adresse", "Subnetz", "Gateway", "OS", "WinCC", "Hardware", "Bereitgestellt", "Support bis", "EOL", "Besonderheiten"],
    "oracle-esl": ["ID", "Kunde", "SAP-Projektnummer", "GoLive", "Oracle-Rahmenvertrag", "CSI-Nummer", "Oracle Ende Projektsupport", "Oracle-Lizenzmeldung"],
  };
  for (const [id, headers] of Object.entries(expected)) {
    await page.goto(`/bereich/${id}`);
    const table = page.locator("section").filter({ has: page.getByRole("heading", { name: /^Übersicht / }) }).first();
    await expect(table.getByRole("columnheader").first()).toBeVisible();
    const actual = (await table.getByRole("columnheader").allTextContents()).map((h) => h.trim()).slice(0, headers.length);
    expect(actual, id).toEqual(headers);
  }
});

test("Übersicht Server: Zeilen sind Links (Rechtsklick/Strg+Klick öffnet in neuem Tab), Klick markiert nur", async ({ page, context }) => {
  await openServers(page);
  const table = page.getByRole("region", { name: "Übersicht Server" });
  const row = table.locator("tbody tr").nth(1);
  const link = row.locator("td").nth(1).getByRole("link");
  await expect(link).toHaveAttribute("href", "/bereich/server/10001");

  // Normaler Klick: nur markieren, keine Navigation
  await link.click();
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/\/bereich\/server$/);

  // Strg+Klick: neuer Tab mit dem Eintrag, die Übersicht bleibt
  const [tab] = await Promise.all([context.waitForEvent("page"), link.click({ modifiers: ["ControlOrMeta"] })]);
  await expect(tab.getByRole("heading", { name: /^Server 10001/ })).toBeVisible();
  await expect(page).toHaveURL(/\/bereich\/server$/);
  await expect(row).toHaveAttribute("aria-selected", "true");
});

test("Übersicht Server: Export als Excel-Datei (.xlsx) mit den gefilterten Zeilen", async ({ page }) => {
  await openServers(page);
  const table = page.getByRole("region", { name: "Übersicht Server" });
  await table.getByLabel("Suchen").fill("10001");
  const [download] = await Promise.all([page.waitForEvent("download"), table.getByRole("button", { name: "Als Excel exportieren" }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  const bytes = await (await import("node:fs/promises")).readFile(await download.path());
  // Zip-Kennung „PK“, Tabellenblatt mit Kopfzeile und gefundenem Eintrag
  expect(bytes.subarray(0, 2).toString()).toBe("PK");
  const text = bytes.toString("utf8");
  expect(text).toContain("xl/worksheets/sheet1.xml");
  expect(text).toContain("<v>10001</v>");
  expect(text).toContain(">Firma</t>");
});
