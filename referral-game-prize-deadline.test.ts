import assert from "node:assert/strict";
import test from "node:test";
import {
  claimDeadlinePayloadFromInput,
  claimDeadlineRefusal,
  isoToLocalDateInput,
} from "./lib/admin/referralGamePrize";

test("la date limite vaut la fin du jour choisi, heure locale", () => {
  const payload = claimDeadlinePayloadFromInput("2026-12-31");
  assert.ok(payload);
  const date = new Date(payload.seconds * 1000);
  assert.equal(date.getFullYear(), 2026);
  assert.equal(date.getMonth(), 11);
  assert.equal(date.getDate(), 31);
  assert.equal(date.getHours(), 23);
  assert.equal(date.getMinutes(), 59);
  assert.equal(payload.nanoseconds, 0);
});

test("une date vide ou invalide ne produit aucune date limite", () => {
  assert.equal(claimDeadlinePayloadFromInput(""), null);
  assert.equal(claimDeadlinePayloadFromInput("pas-une-date"), null);
});

test("la date relue dans le formulaire est le jour local, sans decalage UTC", () => {
  const localMidnight = new Date(2026, 11, 5, 0, 0, 0).toISOString();
  assert.equal(isoToLocalDateInput(localMidnight), "2026-12-05");
  const roundTrip = claimDeadlinePayloadFromInput(isoToLocalDateInput(new Date(2027, 0, 15, 23, 59, 59).toISOString()));
  assert.equal(new Date((roundTrip?.seconds ?? 0) * 1000).getDate(), 15);
  assert.equal(isoToLocalDateInput(null), "");
  assert.equal(isoToLocalDateInput("n'importe quoi"), "");
});

test("la date limite doit etre apres la fin du jeu", () => {
  assert.match(claimDeadlineRefusal(1000, 1000) ?? "", /apres la date de fin/);
  assert.match(claimDeadlineRefusal(999, 1000) ?? "", /apres la date de fin/);
  assert.equal(claimDeadlineRefusal(1001, 1000), null);
  assert.equal(claimDeadlineRefusal(1001, null), null);
  assert.match(claimDeadlineRefusal(Number.NaN, 1000) ?? "", /invalide/);
});
