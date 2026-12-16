import { describe, expect, it } from "vitest";
import { columnName, crc32, sheetName, xlsxBytes } from "./xlsx";

/** Einträge eines unkomprimierten Zips lesen (wie Excel: über das zentrale Verzeichnis) */
function readZip(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const endAt = bytes.length - 22;
  expect(view.getUint32(endAt, true)).toBe(0x06054b50);
  const count = view.getUint16(endAt + 10, true);
  let at = view.getUint32(endAt + 16, true);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const crc = view.getUint32(at + 16, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const local = view.getUint32(at + 42, true);
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true);
    const data = bytes.subarray(start, start + size);
    expect(crc32(data)).toBe(crc);
    files.set(name, new TextDecoder().decode(data));
    at += 46 + nameLength;
  }
  return files;
}

describe("Excel-Export", () => {
  it("CRC32 wie üblich", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("Spaltennamen und Blattname", () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA"]);
    expect(sheetName("Übersicht: Server/VMs [alt]")).toBe("Übersicht  Server VMs  alt");
    expect(sheetName("x".repeat(40))).toHaveLength(31);
  });

  it("schreibt ein gültiges Paket mit Kopfzeile, Zahlen und maskiertem Text", () => {
    const files = readZip(xlsxBytes("Server", ["ID", "Name", "Notiz"], [["10001", "A & B <GmbH>", "0815"], ["10002", "", "Zeile\u0001"]]));
    expect([...files.keys()].sort()).toEqual(
      ["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"].sort(),
    );
    const sheet = files.get("xl/worksheets/sheet1.xml")!;
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">ID</t></is></c>');
    expect(sheet).toContain('<c r="A2"><v>10001</v></c>');
    expect(sheet).toContain("A &amp; B &lt;GmbH&gt;");
    // führende Null bleibt Text, Steuerzeichen fallen weg, leere Zellen fehlen
    expect(sheet).toContain('<c r="C2" t="inlineStr"><is><t xml:space="preserve">0815</t></is></c>');
    expect(sheet).toContain('<t xml:space="preserve">Zeile</t>');
    expect(sheet).not.toContain('r="B3"');
    expect(sheet).toContain('<autoFilter ref="A1:C3"/>');
    expect(files.get("xl/workbook.xml")).toContain('<sheet name="Server" sheetId="1" r:id="rId1"/>');
  });
});
