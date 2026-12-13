import test from "node:test";
import assert from "node:assert/strict";
import { countNewPlayersByDay, readNewPlayersByDay } from "./lib/admin/newPlayers";
import { mapReliableDashboard } from "./lib/admin/reliableDashboard";

const at = (iso: string) => ({ toMillis: () => Date.parse(iso) });
const player = (iso: string, extra: Record<string, unknown> = {}) => ({ user_role: "joueur", created_time: at(iso), ...extra });

test("counts registrations per Paris day and keeps real zeros", () => {
  const counts = countNewPlayersByDay([
    player("2026-12-10T22:59:59Z"), // 10/12 23:59 in Paris
    player("2026-12-10T23:00:00Z"), // 11/12 00:00 in Paris
    player("2026-12-11T12:00:00Z"),
    player("2026-12-13T08:00:00Z"), // after the last requested day
  ], ["2026-12-10", "2026-12-11", "2026-12-12"]);
  assert.deepEqual(counts, { "2026-12-10": 1, "2026-12-11": 2, "2026-12-12": 0 });
});

test("uses the same population as « Joueurs inscrits »", () => {
  const iso = "2026-12-12T10:00:00Z";
  const counts = countNewPlayersByDay([
    player(iso), player(iso, { user_role: "commercant" }), player(iso, { is_test_account: true }), player(iso, { is_deleted: true }),
    { user_role: "joueur", created_at: at(iso) },
    // created_time wins over a more recent created_at, as in the consolidation.
    player("2025-01-01T10:00:00Z", { created_at: at(iso) }),
  ], ["2026-12-12"]);
  assert.deepEqual(counts, { "2026-12-12": 2 });
});

type Doc = { id: string; data: Record<string, unknown> };
function fakeDb(byField: Record<string, Doc[]>) {
  const starts: Date[] = [];
  const db = { collection: () => ({ where: (field: string, _op: string, start: Date) => { starts.push(start); return { select: () => ({ limit: (max: number) => ({ get: async () => { const docs = (byField[field] ?? []).slice(0, max); return { size: docs.length, docs: docs.map((doc) => ({ id: doc.id, data: () => doc.data })) }; } }) }) }; } }) };
  return { db: db as unknown as Parameters<typeof readNewPlayersByDay>[0], starts };
}

test("a player matched through two date fields is counted once, and the first day is read in full", async () => {
  const doc = { id: "a", data: player("2026-07-01T22:30:00Z", { created_at: at("2026-07-01T22:30:00Z") }) };
  const { db, starts } = fakeDb({ created_time: [doc], created_at: [doc] });
  assert.deepEqual(await readNewPlayersByDay(db, ["2026-07-02", "2026-07-03"]), { "2026-07-02": 1, "2026-07-03": 0 });
  assert.ok(starts.every((start) => start.getTime() <= Date.parse("2026-07-01T22:00:00Z")));
});

test("beyond the read budget: null, never a partial count", async () => {
  const docs = ["a", "b", "c"].map((id) => ({ id, data: player("2026-12-12T10:00:00Z") }));
  assert.equal(await readNewPlayersByDay(fakeDb({ created_time: docs }).db, ["2026-12-12"], 2), null);
  assert.equal(await readNewPlayersByDay(fakeDb({}).db, []), null);
});

test("the snapshot exposes new players even on days without activity aggregate", () => {
  const current = { source_complete: true, reference_date: "2026-12-12" };
  const value = mapReliableDashboard(current, [], { "2026-12-12": 7, "2026-12-11": 0 });
  assert.equal(value.metrics.newPlayersYesterday, 7);
  assert.equal(value.daily.at(-1)?.newPlayers, 7);
  assert.equal(value.daily.at(-2)?.newPlayers, 0);
  assert.equal(value.daily.at(-1)?.available, false);
  const unavailable = mapReliableDashboard(current, [], null);
  assert.equal(unavailable.metrics.newPlayersYesterday, null);
  assert.equal(unavailable.daily.at(-1)?.newPlayers, null);
});
