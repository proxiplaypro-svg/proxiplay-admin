import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { formatEuros, parseEuros } from "./lib/admin/euros";

const page = readFileSync("app/admin/games/[gameId]/edit/page.tsx", "utf8");

test("montants : point ou virgule, centimes exacts, aller-retour stable", () => {
  for (const [typed, amount, shown] of [["11,90", 11.9, "11,90"], ["19.99", 19.99, "19,99"], ["0,50", 0.5, "0,50"], ["100", 100, "100"], ["0", 0, "0"]] as const) {
    assert.equal(parseEuros(typed), amount);
    assert.equal(formatEuros(amount), shown);
    assert.equal(parseEuros(formatEuros(amount)), amount);
  }
  for (const typed of ["abc", "11,905", "-1", "1,2,3"]) assert.equal(parseEuros(typed), null, typed);
});

test("page complète de modification d'un jeu : le champ valeur accepte les centimes", () => {
  const field = page.slice(page.indexOf("Valeur du lot principal</span>")).split("</label>")[0];
  assert.match(field, /type="text"/);
  assert.match(field, /inputMode="decimal"/);
  assert.doesNotMatch(field, /step="1"/);
  assert.match(page, /formatEuros\(game\.prize_value\)/);
  assert.match(page, /form\.mainPrizeValue\.trim\(\) \? parseEuros\(form\.mainPrizeValue\) : null/);
  assert.match(page, /form\.mainPrizeValue\.trim\(\) && prizeValue === null/);
});
