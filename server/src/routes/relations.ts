/**
 * Beziehungen zwischen Systemen (cmdb.Relation):
 * GET /api/relations/:bereich/:id (Lesen des Bereichs; nur verknüpfte Einträge aus Bereichen mit Leserecht),
 * POST /api/relations {from, to, note} und DELETE /api/relations/:nr (Bearbeiten beider Bereiche).
 * Jede Änderung steht im Änderungsverlauf beider Einträge.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AREAS, type AreaRow } from "@/lib/areas";
import { systemName } from "@/lib/expiring";
import { can } from "@/lib/permissions";
import { RELATION_NOTE_MAX, orderedPair, otherSide, parseRef, sameItem, type ItemRef, type RelatedItem, type Relation, type RelationsResponse } from "@/lib/relations";
import { permissionsFor } from "../admin";
import { DbError, addRelation, deleteRelation, getRelation, listRelations, type PendingChange } from "../db";
import { ENV } from "../env";
import { log } from "../log";
import { readAreas } from "../readCache";
import { sessionFromRequest } from "../session";
import { allowed } from "./auth";
import { recordTest } from "./history";
import { fail, json, readJson } from "./http";
import { testRelations } from "./testState";

const AREA_IDS = Object.keys(AREAS);

/** Zeilen der Bereiche, nach Nummer; nicht lesbare Bereiche fehlen */
async function rowsOf(areaIds: string[]): Promise<Map<string, Map<number, AreaRow>>> {
  const { rows } = await readAreas([...new Set(areaIds)].map((a) => AREAS[a]));
  return new Map(Object.entries(rows).map(([a, list]) => [a, new Map(list.map((r) => [r.id, r]))]));
}

const label = (ref: ItemRef, row: AreaRow | undefined) => {
  const name = row ? systemName(row) : "";
  return `${AREAS[ref.area]?.singular ?? ref.area} ${ref.id}${name ? ` · ${name}` : ""}`;
};

/** Verlauf an beiden Einträgen: „Beziehung“ alt bzw. neu = die andere Seite (mit Bemerkung) */
function relationChanges(username: string, a: ItemRef, b: ItemRef, rows: Map<string, Map<number, AreaRow>>, note: string, as: "old" | "new") {
  const text = (ref: ItemRef) => `${label(ref, rows.get(ref.area)?.get(ref.id))}${note ? ` (${note})` : ""}`;
  return [
    { username, area: a.area, action: "geändert", changes: [{ label: "Beziehung", [as]: text(b) }], itemId: a.id },
    { username, area: b.area, action: "geändert", changes: [{ label: "Beziehung", [as]: text(a) }], itemId: b.id },
  ] satisfies (PendingChange & { itemId: number })[];
}

async function list(req: IncomingMessage, res: ServerResponse, self: ItemRef): Promise<void> {
  const user = await allowed(req, res, self.area, "read");
  if (!user) return;
  const permissions = await permissionsFor(user);
  let relations: Relation[];
  try {
    relations = ENV.testMode ? testRelations.filter((r) => sameItem(r.a, self) || sameItem(r.b, self)) : await listRelations(self);
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    log(`Beziehungen nicht lesbar (${e.message})`);
    return json(res, 200, { items: [], available: false } satisfies RelationsResponse);
  }
  const visible = relations.map((r) => ({ r, other: otherSide(r, self) })).filter(({ other }) => Object.hasOwn(AREAS, other.area) && can(permissions, other.area, "read"));
  const rows = await rowsOf(visible.map(({ other }) => other.area));
  const items: RelatedItem[] = visible.map(({ r, other }) => {
    const row = rows.get(other.area)?.get(other.id);
    return {
      relationId: r.id,
      area: other.area,
      id: other.id,
      name: row ? systemName(row) : "",
      company: row ? String(row.company ?? "").trim() : "",
      note: r.note,
      by: r.by,
      at: r.at,
      ...(rows.has(other.area) && !row ? { missing: true } : {}),
    };
  });
  json(res, 200, { items, available: true } satisfies RelationsResponse);
}

async function add(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJson(req);
  const from = parseRef(body.from, AREA_IDS);
  const to = parseRef(body.to, AREA_IDS);
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (!from || !to) return fail(res, 400, "Ungültige Anfrage.");
  if (sameItem(from, to)) return fail(res, 400, "Ein Eintrag kann nicht mit sich selbst verknüpft werden.");
  if (note.length > RELATION_NOTE_MAX) return fail(res, 400, `Bemerkung: höchstens ${RELATION_NOTE_MAX} Zeichen.`);
  const user = await allowed(req, res, from.area, "edit");
  if (!user) return;
  if (!can(await permissionsFor(user), to.area, "edit")) return fail(res, 403, "Keine Berechtigung (Bearbeiten) für den anderen Bereich.");
  try {
    const rows = await rowsOf([from.area, to.area]);
    for (const ref of [from, to]) if (!rows.get(ref.area)?.has(ref.id)) return fail(res, 404, `${AREAS[ref.area].singular} ${ref.id} gibt es nicht.`);
    const [a, b] = orderedPair(from, to);
    const changes = relationChanges(user.username, a, b, rows, note, "new");
    let id: number;
    if (ENV.testMode) {
      if (testRelations.some((r) => sameItem(r.a, a) && sameItem(r.b, b))) return fail(res, 409, "Diese Beziehung gibt es schon.");
      id = Math.max(0, ...testRelations.map((r) => r.id)) + 1;
      testRelations.push({ id, a, b, note, by: user.username, at: new Date().toISOString() });
      for (const c of changes) await recordTest(c, c.itemId);
    } else id = await addRelation(a, b, note, user.username, changes);
    log(`Beziehung ${id} angelegt (${a.area} ${a.id} – ${b.area} ${b.id}) von ${user.username}`);
    json(res, 201, { id });
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

async function remove(req: IncomingMessage, res: ServerResponse, id: number): Promise<void> {
  if (!sessionFromRequest(req)) return fail(res, 401, "Nicht angemeldet.");
  try {
    const relation = ENV.testMode ? (testRelations.find((r) => r.id === id) ?? null) : await getRelation(id);
    if (!relation) return fail(res, 404, "Diese Beziehung gibt es nicht (mehr).");
    const user = await allowed(req, res, relation.a.area, "edit");
    if (!user) return;
    if (!can(await permissionsFor(user), relation.b.area, "edit")) return fail(res, 403, "Keine Berechtigung (Bearbeiten) für den anderen Bereich.");
    const changes = relationChanges(user.username, relation.a, relation.b, await rowsOf([relation.a.area, relation.b.area]), relation.note, "old");
    if (ENV.testMode) {
      testRelations.splice(testRelations.indexOf(relation), 1);
      for (const c of changes) await recordTest(c, c.itemId);
    } else if (!(await deleteRelation(id, changes))) return fail(res, 404, "Diese Beziehung gibt es nicht (mehr).");
    log(`Beziehung ${id} entfernt von ${user.username}`);
    res.writeHead(204, { "Cache-Control": "no-store" }).end();
  } catch (e) {
    if (!(e instanceof DbError)) throw e;
    fail(res, e.status, e.message);
  }
}

/** true, wenn die Anfrage hier beantwortet wurde */
export async function relationRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string): Promise<boolean> {
  const one = /^\/api\/relations\/([a-z-]+)\/(\d{1,10})$/.exec(path);
  if (one && method === "GET") {
    const self = parseRef({ area: one[1], id: one[2] }, AREA_IDS);
    if (!self) fail(res, 404, "Unbekannter Bereich.");
    else await list(req, res, self);
    return true;
  }
  if (path === "/api/relations" && method === "POST") {
    await add(req, res);
    return true;
  }
  const del = /^\/api\/relations\/(\d{1,10})$/.exec(path);
  if (del && method === "DELETE") {
    await remove(req, res, Number(del[1]));
    return true;
  }
  return false;
}
