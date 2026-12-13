import assert from "node:assert/strict";
import test from "node:test";
import { prizeSourceNames, prizeValueText } from "./lib/admin/prizeSource";

const ref = (id: string) => ({ id });
const none = { game: null, shopName: null, challengeTitle: null };

test("lot d'un défi remis par ProxiPlay : nom du défi et ProxiPlay", () => {
  const prize = { prize_type: "monthly_challenge", monthly_challenge_id: "2026-12-13_2027-01-17", fulfillment_type: "platform" };
  assert.deepEqual(prizeSourceNames(prize, { ...none, challengeTitle: "Les carnavaleux" }), { gameName: "Défi : Les carnavaleux", merchantName: "ProxiPlay", typeLabel: "Défi d'assiduité" });
  assert.equal(prizeSourceNames(prize, none).gameName, "Défi d'assiduité");
});

test("lot d'un défi remis par un partenaire : nom du commerce", () => {
  const prize = { prize_type: "monthly_challenge", fulfillment_type: "merchant", enseigne_id: ref("shop") };
  assert.equal(prizeSourceNames(prize, { ...none, shopName: "Le Vol Des Mots" }).merchantName, "Le Vol Des Mots");
  assert.equal(prizeSourceNames(prize, none).merchantName, "Enseigne inconnue");
});

test("parrainage et animation : origine réelle, remis par ProxiPlay", () => {
  assert.deepEqual(prizeSourceNames({ prize_type: "referral_game", referral_game_id: "r" }, none), { gameName: "Jeu du parrainage", merchantName: "ProxiPlay", typeLabel: "Jeu du parrainage" });
  assert.deepEqual(prizeSourceNames({ prize_type: "principal", animation_id: "a" }, none), { gameName: "Animation", merchantName: "ProxiPlay", typeLabel: "principal" });
});

test("jeu ordinaire : inchangé, y compris un jeu ou un commerce vraiment introuvable", () => {
  const prize = { prize_type: "principal", game_id: ref("g"), enseigne_id: ref("shop") };
  assert.deepEqual(prizeSourceNames(prize, { ...none, game: { name: " Jeu ", enseigne_name: "Boulangerie" } }), { gameName: "Jeu", merchantName: "Boulangerie", typeLabel: "principal" });
  assert.equal(prizeSourceNames(prize, { ...none, game: { name: "Jeu" }, shopName: "Café" }).merchantName, "Café");
  assert.deepEqual(prizeSourceNames(prize, none), { gameName: "Jeu introuvable", merchantName: "Enseigne inconnue", typeLabel: "principal" });
  assert.equal(prizeSourceNames({}, none).typeLabel, "Type inconnu");
});

test("la valeur garde ses centimes, un montant entier s'affiche comme avant", () => {
  const plain = (value: string) => value.replace(/\s/g, " ");
  assert.equal(plain(prizeValueText(11.9)), "11,90 €");
  assert.equal(plain(prizeValueText(100)), "100 €");
});
