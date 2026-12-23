import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync("app/admin/games/[gameId]/edit/page.tsx", "utf8");

test("fiche jeu Admin : case « Jeu affiché en boutique »", () => {
  assert.match(page, /Jeu affiché en boutique/);
  assert.match(page, /shownInStore: game\.shown_in_store === true/);
  assert.match(page, /checked=\{form\.shownInStore\}/);
});

test("écrit seulement si la valeur change (jeux clôturés intacts)", () => {
  assert.match(page, /\.\.\.\(form\.shownInStore !== game\.form\.shownInStore\s*\?\s*\{ shown_in_store: form\.shownInStore, shown_in_store_updated_at: serverTimestamp\(\) \}\s*:\s*\{\}\)/);
});
