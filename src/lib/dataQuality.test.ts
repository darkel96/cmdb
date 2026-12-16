import { describe, expect, it } from "vitest";
import { AREAS, type AreaRow } from "./areas";
import { areaFindings, dataQualityFindings, openFindings, todayIso, withAcks } from "./dataQuality";
import { TEST_CUSTOMERS, testRows } from "./testData";

const TODAY = "2026-12-15";
const server = (id: number, values: Record<string, string> = {}): AreaRow => ({
  id,
  company: "Muster AG",
  manufacturer: "Hersteller A",
  model: "Rack 2U",
  serverType: "Single Server",
  deliveredOn: "2024-01-01",
  supportUntil: "2029-01-01",
  eol: "Nein",
  ...values,
});
const checks = (rows: AreaRow[], customers: string[] | null = ["Muster AG"], area = AREAS.server) => areaFindings(area, rows, customers, TODAY).map((f) => `${f.check}:${f.id}`);

describe("Datenqualität: Prüfungen", () => {
  it("einwandfreier Eintrag: keine Befunde", () => {
    expect(checks([server(1)])).toEqual([]);
  });

  it("Kunde unbekannt (Groß/Kleinschreibung und Leerzeichen egal), ohne Kundenliste nicht geprüft", () => {
    expect(checks([server(1, { company: " muster ag " }), server(2, { company: "Gibt es nicht GmbH" })])).toEqual(["unknownCustomer:2"]);
    expect(checks([server(2, { company: "Gibt es nicht GmbH" })], null)).toEqual([]);
  });

  it("Pflichtfelder leer: ein Befund je Eintrag mit allen Feldern", () => {
    const f = areaFindings(AREAS.server, [server(1, { manufacturer: "", model: " " })], ["Muster AG"], TODAY);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ check: "requiredEmpty", problem: "Leer: Hersteller, Modell" });
  });

  it("abgelaufener Support ist kein Befund, auch ohne EOL (steht unter „Auslaufende Kundensysteme“)", () => {
    expect(checks([server(1, { supportUntil: "2026-12-14", eol: "Nein" }), server(2, { deliveredOn: "2018-01-01", supportUntil: "2020-01-01" })])).toEqual([]);
  });

  it("Ende vor Beginn: Support bis vor Lieferdatum", () => {
    const f = areaFindings(AREAS.server, [server(1, { deliveredOn: "2028-05-01", supportUntil: "2028-04-30" })], ["Muster AG"], TODAY);
    expect(f.map((x) => x.check)).toEqual(["endBeforeBegin"]);
    expect(f[0].problem).toBe("Support bis 30.04.2028 liegt vor Lieferdatum 01.05.2028.");
  });

  it("Datum unplausibel: vor 1990 oder nach 2099", () => {
    expect(checks([server(1, { deliveredOn: "1900-01-01" }), server(2, { supportUntil: "2150-01-01" }), server(3, { supportUntil: "2099-12-31" })])).toEqual(["implausibleDate:1", "implausibleDate:2"]);
  });

  it("doppelte IP-Adresse und Hostname je Bereich, Platzhalter zählen nicht", () => {
    const vm = (id: number, ipAddress: string, hostname: string): AreaRow => ({ id, company: "Muster AG", function: "APP-Server", ipAddress, hostname, supportUntil: "", eol: "Nein" });
    const f = areaFindings(AREAS.windows, [vm(1, "192.0.2.1", "VM-A"), vm(2, " 192.0.2.1", "vm-a"), vm(3, "-", "-"), vm(4, "-", "vm-b")], ["Muster AG"], TODAY);
    expect(f.map((x) => `${x.check}:${x.id}`)).toEqual(["duplicateHostname:1", "duplicateHostname:2", "duplicateIp:1", "duplicateIp:2"]);
    expect(f.find((x) => x.check === "duplicateIp" && x.id === 1)?.problem).toBe("IP-Adresse „192.0.2.1“ auch bei 2");
  });

  it("doppelt nur beim selben Kunden: gleicher Hostname und gleiche IP bei verschiedenen Kunden ist kein Befund", () => {
    const vm = (id: number, company: string): AreaRow => ({ id, company, function: "APP-Server", ipAddress: "10.0.0.5", hostname: "APP-SRV", supportUntil: "", eol: "Nein" });
    expect(checks([vm(1, "Muster AG"), vm(2, "Beispiel GmbH"), vm(3, " muster ag")], null, AREAS.windows)).toEqual([
      "duplicateHostname:1",
      "duplicateHostname:3",
      "duplicateIp:1",
      "duplicateIp:3",
    ]);
  });

  it("viele Doppelte: Liste gekürzt", () => {
    const rows = Array.from({ length: 8 }, (_, i): AreaRow => ({ id: i + 1, company: "Muster AG", function: "X", ipAddress: "192.0.2.9", hostname: "" }));
    const f = areaFindings(AREAS.windows, rows, null, TODAY);
    expect(f[0].problem).toBe("IP-Adresse „192.0.2.9“ auch bei 2, 3, 4, 5, 6 und 2 weiteren");
  });
});

describe("Erfundene Testdaten", () => {
  it("enthalten Befunde: unbekannter Kunde (Windows-Lizenzen) und doppelte IP (Virtuelle Maschinen)", () => {
    const input = Object.values(AREAS).map((area) => ({ area, rows: testRows(area) }));
    const findings = dataQualityFindings(input, TEST_CUSTOMERS.map((c) => c.name), TODAY);
    expect(findings.filter((f) => f.check === "unknownCustomer").map((f) => `${f.area}:${f.id}`)).toEqual(["lizenzen:80010", "lizenzen:80011"]);
    expect(findings.find((f) => f.id === 80011)).toMatchObject({ field: "company", value: "Unbekannt Test GmbH" });
    expect(findings.filter((f) => f.check === "duplicateIp").map((f) => `${f.area}:${f.id}`)).toEqual(["windows:120014", "windows:120015"]);
  });
});

describe("Vermerke „geprüft“", () => {
  const finding = { check: "duplicateIp" as const, area: "windows", id: 1, name: "VM-A", company: "Muster AG", problem: "IP-Adresse „192.0.2.1“ auch bei 2" };
  const ack = { area: "windows", id: 1, check: "duplicateIp" as const, problem: finding.problem, note: "gewollt", by: "admin", at: "2026-12-16T10:00:00.000Z" };

  it("hängen am Befund mit gleichem Problem; offene Befunde ohne Vermerk", () => {
    const [f] = withAcks([finding], [ack]);
    expect(f.ack).toEqual({ by: "admin", at: ack.at, note: "gewollt" });
    expect(openFindings([f])).toEqual([]);
  });

  it("gelten nicht mehr, wenn sich das Problem geändert hat oder es ein anderer Eintrag ist", () => {
    expect(withAcks([{ ...finding, problem: "IP-Adresse „192.0.2.1“ auch bei 2, 3" }], [ack])[0].ack).toBeUndefined();
    expect(withAcks([{ ...finding, id: 2 }], [ack])[0].ack).toBeUndefined();
    expect(withAcks([{ ...finding, check: "duplicateHostname" }], [ack])[0].ack).toBeUndefined();
  });
});

describe("todayIso", () => {
  it("Ortszeit als JJJJ-MM-TT", () => {
    expect(todayIso(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});
