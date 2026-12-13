import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { emptyForm, formFromConfig, payloadFromForm, validateForm, winnerEmailKind, winnerEmailPreviewValues } from "./lib/admin/monthlyChallenge";
import { DEFAULT_PRIZE_WINNER_EMAILS, renderPrizeWinnerEmail } from "./lib/admin/prizeWinnerEmail";

const TODAY = "2026-12-13";
const base = { ...emptyForm(), startDate: "2026-12-13", endDate: "2027-01-17", title: "Défi", prizeTitle: "Une BD" };
const email = { enabled: true, subject: " Bravo {{prenom}} ", body: "Code : {{code}}\r\n" };

test("sans personnalisation : aucun email propre, le modèle par défaut s'applique", () => {
  assert.equal(base.winnerEmail.enabled, false);
  assert.deepEqual(validateForm(base, TODAY), {});
  assert.equal(payloadFromForm(base).winner_email, null);
  // Décocher revient au modèle, même si un texte était saisi.
  assert.equal(payloadFromForm({ ...base, winnerEmail: { ...email, enabled: false } }).winner_email, null);
});

test("personnalisé : envoyé normalisé et relu à l'identique", () => {
  const form = { ...base, winnerEmail: email };
  assert.deepEqual(validateForm(form, TODAY), {});
  const sent = payloadFromForm(form).winner_email;
  assert.deepEqual(sent, { subject: "Bravo {{prenom}}", body: "Code : {{code}}", enabled: true });
  assert.deepEqual(formFromConfig({ challenge_id: "x", winner_email: sent }).winnerEmail, sent);
  for (const absent of [undefined, null, { subject: "a", body: "{{code}}", enabled: false }]) {
    assert.equal(formFromConfig({ challenge_id: "x", winner_email: absent }).winnerEmail.enabled, false);
  }
});

test("mêmes refus que les jeux, et une annulation n'est jamais bloquée par un texte invalide", () => {
  const invalid = { ...base, winnerEmail: { ...email, body: "Sans la variable" } };
  assert.match(validateForm(invalid, TODAY).winnerEmail ?? "", /\{\{code\}\}/);
  assert.doesNotThrow(() => payloadFromForm(invalid));
  assert.equal(validateForm({ ...base, winnerEmail: { ...invalid.winnerEmail, enabled: false } }, TODAY).winnerEmail, undefined);
});

test("modèle de départ et aperçu selon qui remet le lot", () => {
  assert.equal(winnerEmailKind(base), "platform");
  assert.equal(winnerEmailKind({ ...base, partnerShopId: "shop1" }), "merchant");
  const platform = renderPrizeWinnerEmail(DEFAULT_PRIZE_WINNER_EMAILS.platform, winnerEmailPreviewValues(base, null));
  assert.match(platform.body, /Une BD offert par ProxiPlay\n/);
  const merchant = renderPrizeWinnerEmail(DEFAULT_PRIZE_WINNER_EMAILS.merchant, winnerEmailPreviewValues({ ...base, partnerShopId: "shop1" }, "Fixture"));
  assert.match(merchant.body, /Une BD offert par Fixture\n/);
});

test("l'écran du défi réutilise le composant des jeux, modifiable tant que le tirage n'a pas eu lieu", () => {
  const manager = readFileSync("components/admin/MonthlyChallengeManager.tsx", "utf8");
  assert.match(manager, /<GameWinnerEmailFields/);
  assert.match(manager, /sendPrizeWinnerEmailTest/);
  const block = manager.slice(manager.indexOf("Email au gagnant"), manager.indexOf("<GameWinnerEmailFields"));
  assert.match(manager, /<fieldset disabled=\{readOnly\}/);
  assert.doesNotMatch(block, /periodLocked/);
  const fields = readFileSync("components/admin/GameWinnerEmailFields.tsx", "utf8");
  assert.match(fields, /target = "jeu"/);
});
