import { describe, expect, it } from "vitest";
import { PERMISSION_AREAS, READ_ALL, allPermissions, can, mergePermissions, type AreaPermission, type Permissions } from "./permissions";

const NONE: AreaPermission = { read: false, create: false, edit: false, delete: false };

describe("can", () => {
  it("ohne Rechte oder unbekannter Bereich: nein", () => {
    expect(can(undefined, "kunden", "read")).toBe(false);
    expect(can({}, "kunden", "read")).toBe(false);
    expect(can(allPermissions(), "gibt-es-nicht", "read")).toBe(false);
  });

  it("prüft genau die eine Aktion", () => {
    const p: Permissions = { kunden: { ...NONE, read: true } };
    expect(can(p, "kunden", "read")).toBe(true);
    expect(can(p, "kunden", "edit")).toBe(false);
    expect(can(p, "kunden", "delete")).toBe(false);
  });
});

describe("allPermissions", () => {
  it("enthält jeden Bereich der Rechte-Tabelle, standardmäßig mit allen Rechten", () => {
    const all = allPermissions();
    expect(Object.keys(all).sort()).toEqual(PERMISSION_AREAS.map((a) => a.id).sort());
    expect(Object.values(all).every((p) => p.read && p.create && p.edit && p.delete)).toBe(true);
  });

  it("jeder Bereich bekommt eine eigene Kopie", () => {
    const all = allPermissions(NONE);
    all.kunden.read = true;
    expect(Object.entries(all).filter(([, p]) => p.read).map(([id]) => id)).toEqual(["kunden"]);
    expect(NONE.read).toBe(false);
  });

  it("READ_ALL: überall nur Lesen", () => {
    expect(Object.values(READ_ALL).every((p) => p.read && !p.create && !p.edit && !p.delete)).toBe(true);
  });
});

describe("mergePermissions", () => {
  it("ohne Rollen: keine Rechte, aber alle Bereiche vorhanden", () => {
    const merged = mergePermissions([]);
    expect(Object.keys(merged)).toHaveLength(PERMISSION_AREAS.length);
    expect(Object.values(merged).some((p) => p.read || p.create || p.edit || p.delete)).toBe(false);
  });

  it("ein Recht gilt, wenn eine der Rollen es gibt", () => {
    const merged = mergePermissions([{ kunden: { ...NONE, read: true } }, { kunden: { ...NONE, edit: true }, server: { ...NONE, delete: true } }]);
    expect(merged.kunden).toEqual({ read: true, create: false, edit: true, delete: false });
    expect(merged.server).toEqual({ ...NONE, delete: true });
  });

  it("unbekannte Bereiche werden ignoriert, die Eingaben bleiben unverändert", () => {
    const role: Permissions = { "gibt-es-nicht": { ...NONE, read: true }, kunden: { ...NONE, read: true } };
    const merged = mergePermissions([role]);
    expect(merged["gibt-es-nicht"]).toBeUndefined();
    merged.kunden.edit = true;
    expect(role.kunden.edit).toBe(false);
  });
});
