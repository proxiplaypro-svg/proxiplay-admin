import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseReferralGameDate, toReferralGameDateInput } from "./lib/admin/referralGameDates";

// Heure de Paris, comme le navigateur de l'admin.
process.env.TZ = "Europe/Paris";

const paris = (payload: { seconds: number } | null) =>
  payload ? new Date(payload.seconds * 1000).toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) : null;

test("fin du jeu de parrainage : 23h59:59 du jour choisi, plus 00h00", () => {
  assert.equal(paris(parseReferralGameDate("2027-01-17", "end")), "17/01/2027 23:59:59");
  assert.equal(paris(parseReferralGameDate("2027-07-14", "end")), "14/07/2027 23:59:59");
  assert.equal(paris(parseReferralGameDate("2026-12-13", "start")), "13/12/2026 00:00:00");
  assert.equal(parseReferralGameDate("", "end"), null);
  assert.equal(parseReferralGameDate("17/01/2027", "end"), null);
});

test("relecture dans le formulaire : le jour de Paris, sans décalage d'un jour", () => {
  // Fin enregistrée avant le correctif (00:00 Paris = 23:00 UTC la veille).
  assert.equal(toReferralGameDateInput("2027-01-16T23:00:00.000Z"), "2027-01-17");
  // Nouvelle fin (23:59:59 Paris).
  assert.equal(toReferralGameDateInput("2027-01-17T22:59:59.000Z"), "2027-01-17");
  assert.equal(toReferralGameDateInput(null), "");
  // Enregistrer de nouveau garde le même jour.
  const saved = parseReferralGameDate("2027-01-17", "end")!;
  assert.equal(toReferralGameDateInput(new Date(saved.seconds * 1000).toISOString()), "2027-01-17");
});

test("la page du jeu de parrainage utilise ces règles", () => {
  const page = readFileSync("app/admin/parrainage/jeu/page.tsx", "utf8");
  assert.equal(page.match(/parseReferralGameDate\(formState\.endDate, "end"\)/g)?.length, 2);
  assert.equal(page.match(/parseReferralGameDate\(formState\.startDate, "start"\)/g)?.length, 2);
  assert.match(page, /endDate: toReferralGameDateInput\(game\.endDate\)/);
  assert.doesNotMatch(page, /T00:00:00/);
  assert.doesNotMatch(page, /\.slice\(0, 10\)/);
});
