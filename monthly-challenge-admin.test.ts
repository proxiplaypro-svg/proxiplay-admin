import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import {
  campaignsFromDocs,
  challengeStatus,
  editableScope,
  emptyForm,
  formatPeriod,
  formFromConfig,
  hasErrors,
  payloadFromForm,
  periodDays,
  stateFromConfig,
  validateForm,
} from "./lib/admin/monthlyChallenge";

const seconds = (iso: string) => ({ _seconds: Date.parse(iso) / 1000, _nanoseconds: 0 });
const TODAY = "2026-12-13";
const holidays = {
  ...emptyForm(), startDate: "2026-12-13", endDate: "2027-01-17", targetDays: "15", title: "Défi des fêtes", prizeTitle: "Bon de 100 €",
};

test("13/12/2026 → 17/01/2027 avec 15 jours est accepté et envoyé comme une nouvelle campagne", () => {
  assert.equal(periodDays(holidays.startDate, holidays.endDate), 36);
  assert.deepEqual(validateForm(holidays, TODAY), {});
  assert.equal(hasErrors(validateForm(holidays, TODAY)), false);
  const payload = payloadFromForm(holidays);
  assert.equal(payload.create, true);
  assert.equal("challenge_id" in payload, false);
  assert.equal("month" in payload, false);
  // Midi UTC : toujours le bon jour à Paris.
  assert.equal(payload.start_date, "2026-12-13T12:00:00Z");
  assert.equal(payload.end_date, "2027-01-17T12:00:00Z");
  assert.equal(payload.target_days, 15);
  assert.equal(payload.enseigne_ref, null);
});

test("la durée reste exacte aux changements d'heure, d'année et en année bissextile", () => {
  assert.equal(periodDays("2027-03-27", "2027-03-29"), 3);
  assert.equal(periodDays("2027-10-30", "2027-11-01"), 3);
  assert.equal(periodDays("2028-02-28", "2028-03-01"), 3);
  assert.equal(periodDays("2026-12-13", "2027-12-13"), 366);
  assert.equal(periodDays("2026-12-13", "2026-12-12"), 0);
  assert.equal(periodDays("", "2026-12-12"), 0);
});

test("modifier une campagne existante envoie son identifiant, jamais une création", () => {
  const payload: Record<string, unknown> = payloadFromForm({ ...holidays, id: "2026-12-13_2027-01-17" });
  assert.equal(payload.create, false);
  assert.equal(payload.challenge_id, "2026-12-13_2027-01-17");
});

test("chaque erreur est rattachée à son champ avec un message explicite", () => {
  const check = (patch: object) => validateForm({ ...holidays, ...patch }, TODAY);
  assert.match(check({ startDate: "" }).startDate ?? "", /date de début est obligatoire/);
  assert.match(check({ endDate: "" }).endDate ?? "", /date de fin est obligatoire/);
  assert.match(check({ endDate: "2026-12-12" }).endDate ?? "", /après la date de début/);
  assert.match(check({ startDate: "2026-11-01", endDate: "2026-12-12" }).endDate ?? "", /déjà passée/);
  assert.match(check({ targetDays: "0" }).targetDays ?? "", /au moins 1 jour/);
  assert.match(check({ targetDays: "2.5" }).targetDays ?? "", /nombre entier/);
  assert.match(check({ targetDays: "37" }).targetDays ?? "", /37 jours.*36 jours/);
  assert.equal(check({ targetDays: "36" }).targetDays, undefined);
  assert.match(check({ prizeValue: "-1" }).prizeValue ?? "", /valeur/);
});

test("titre et lot sont obligatoires, même pour un brouillon", () => {
  const errors = validateForm({ ...holidays, enabled: false, title: " ", prizeTitle: "" }, TODAY);
  assert.match(errors.title ?? "", /titre est obligatoire/);
  assert.match(errors.prizeTitle ?? "", /lot est obligatoire/);
});

test("le partenaire est facultatif, sauf pour le type Commerçant partenaire", () => {
  const merchant = { ...holidays, type: "merchant" as const };
  assert.match(validateForm(merchant, TODAY).partnerShopId ?? "", /commerçant partenaire/);
  const withPartner = { ...merchant, partnerShopId: "shop1" };
  assert.deepEqual(validateForm(withPartner, TODAY), {});
  const payload = payloadFromForm(withPartner, { name: "La Boutique", image: "https://x.test/a.png" });
  assert.equal(payload.enseigne_ref, "enseignes/shop1");
  assert.equal(payload.enseigne_name, "La Boutique");
  assert.equal(payload.enseigne_image, "https://x.test/a.png");
});

test("relecture : dates au jour de Paris, partenaire et identifiant conservés", () => {
  const form = formFromConfig({
    challenge_id: "2026-11", type: "merchant", enabled: true, title: "Défi", prize_title: "Bon", prize_value: 50, target_days: 8,
    start_date: seconds("2026-10-31T23:00:00Z"), end_date: seconds("2027-01-29T23:00:00Z"), enseigne_ref: "enseignes/shop1",
  });
  assert.equal(form.id, "2026-11");
  assert.equal(form.type, "merchant");
  assert.equal(form.startDate, "2026-11-01");
  assert.equal(form.endDate, "2027-01-30");
  assert.equal(form.partnerShopId, "shop1");
  assert.equal(form.targetDays, "8");
  assert.equal(form.prizeValue, "50");
});

test("une ancienne campagne au mois, sans dates, est lue sur son mois entier", () => {
  const form = formFromConfig({ challenge_id: "2028-02", type: "restaurant", month: "2028-02", target_days: 3 });
  assert.equal(form.startDate, "2028-02-01");
  assert.equal(form.endDate, "2028-02-29");
  assert.equal(form.type, "merchant");
});

test("l'historique liste toutes les campagnes, la plus récente d'abord, anciennes comprises", () => {
  const campaigns = campaignsFromDocs([
    { id: "2026-10", data: { title: "", enabled: false, start_date: { seconds: Date.parse("2026-10-28T23:00:00Z") / 1000 }, end_date: { seconds: Date.parse("2026-10-30T23:00:00Z") / 1000 } } },
    { id: "2026-12-13_2027-01-17", data: { title: "Fêtes", enabled: true, start_date: { seconds: Date.parse("2026-12-12T23:00:00Z") / 1000 }, end_date: { seconds: Date.parse("2027-01-16T23:00:00Z") / 1000 } } },
    { id: "restaurant_2026-08", data: { month: "2026-08", type: "restaurant" } },
  ]);
  assert.deepEqual(campaigns.map((campaign) => campaign.id), ["2026-12-13_2027-01-17", "2026-10", "restaurant_2026-08"]);
  assert.equal(campaigns[0].label, "Fêtes — du 13/12/2026 au 17/01/2027");
  assert.equal(campaigns[1].label, "Sans titre — du 29/10/2026 au 31/10/2026");
  assert.equal(formatPeriod("2026-12-13", "2027-01-17"), "du 13/12/2026 au 17/01/2027");
});

test("statut et champs modifiables suivent les mêmes règles que le serveur", () => {
  const config = { enabled: true, start_date: seconds("2026-12-12T23:00:00Z"), end_date: seconds("2027-01-16T23:00:00Z"), draw_date: seconds("2027-01-17T23:00:00Z") };
  const at = (iso: string) => Date.parse(iso);
  const state = stateFromConfig(config);
  assert.equal(challengeStatus(state, at("2026-12-12T22:00:00Z")), "scheduled");
  assert.equal(editableScope(state, at("2026-12-12T22:00:00Z")), "all");
  assert.equal(challengeStatus(state, at("2027-01-01T00:00:00Z")), "running");
  assert.equal(editableScope(state, at("2027-01-01T00:00:00Z")), "texts");
  assert.equal(challengeStatus(state, at("2027-01-18T00:00:00Z")), "awaiting_draw");
  assert.equal(editableScope(state, at("2027-01-18T00:00:00Z")), "texts");
  const drawn = stateFromConfig({ ...config, draw_status: "completed" });
  assert.equal(challengeStatus(drawn, at("2027-01-18T02:00:00Z")), "drawn");
  assert.equal(editableScope(drawn, at("2027-01-18T02:00:00Z")), "none");
  const cancelled = stateFromConfig({ ...config, enabled: false, cancelled: true });
  assert.equal(challengeStatus(cancelled, at("2027-01-01T00:00:00Z")), "cancelled");
  assert.equal(editableScope(cancelled, at("2027-01-01T00:00:00Z")), "none");
  const draft = stateFromConfig({ ...config, enabled: false });
  assert.equal(editableScope(draft, at("2027-01-01T00:00:00Z")), "all");
  assert.equal(challengeStatus(draft, at("2027-01-18T00:00:00Z")), "ended");
  assert.equal(editableScope(draft, at("2027-01-18T00:00:00Z")), "none");
  assert.equal(editableScope(null, at("2027-01-18T00:00:00Z")), "all");
});

test("le premier jour, la campagne est en cours dès minuit à Paris, même si la date est stockée à midi", () => {
  const state = stateFromConfig({ enabled: true, start_date: seconds("2026-12-13T12:00:00Z"), draw_date: seconds("2027-01-17T23:00:00Z") });
  assert.equal(challengeStatus(state, Date.parse("2026-12-12T22:59:00Z")), "scheduled");
  assert.equal(challengeStatus(state, Date.parse("2026-12-12T23:01:00Z")), "running");
});

test("les deux adresses ouvrent le même écran et l'ancienne route d'écriture directe n'existe plus", () => {
  for (const page of ["app/admin/defi-du-mois/page.tsx", "app/admin/games/assiduite/page.tsx"]) {
    assert.match(readFileSync(page, "utf8"), /MonthlyChallengeManager/);
  }
  assert.equal(existsSync("app/api/admin/monthly-challenge/route.ts"), false);
  const manager = readFileSync("components/admin/MonthlyChallengeManager.tsx", "utf8");
  assert.doesNotMatch(manager, /ce mois-ci|deleteDoc|setDoc|updateDoc/);
});

test("l'image se choisit avec un vrai bouton, accessible au clavier, qui affiche le fichier retenu", () => {
  const manager = readFileSync("components/admin/MonthlyChallengeManager.tsx", "utf8");
  assert.match(manager, /type="file"[^\n]*className="peer sr-only"/);
  assert.match(manager, /peer-focus-visible:/);
  assert.match(manager, /Ajouter une image/);
  assert.match(manager, /Changer l&apos;image/);
  assert.match(manager, /imageFile\.name/);
});

test("valeur du lot : centimes conservés, point ou virgule, à l'envoi comme à la relecture", () => {
  for (const [typed, sent, shown] of [
    ["11,90", 11.9, "11,90"], ["11.90", 11.9, "11,90"], ["19,99", 19.99, "19,99"], ["0,50", 0.5, "0,50"], ["0.5", 0.5, "0,50"], ["100", 100, "100"], [" 11,90 € ", 11.9, "11,90"], ["", 0, ""],
  ] as const) {
    const form = { ...holidays, prizeValue: typed };
    assert.deepEqual(validateForm(form, TODAY), {}, typed);
    assert.equal(payloadFromForm(form).prize_value, sent, typed);
    assert.equal(formFromConfig({ prize_value: sent }).prizeValue, shown, typed);
  }
});

test("valeur du lot : une saisie douteuse est signalée, jamais remplacée en silence", () => {
  for (const typed of ["abc", "11,905", "1,2,3", "11,", "-0,50", "1e3"]) {
    assert.match(validateForm({ ...holidays, prizeValue: typed }, TODAY).prizeValue ?? "", /valeur du lot/, typed);
  }
});

test("valeur du lot : champ texte décimal, car un champ numérique vide la virgule selon la langue du navigateur", () => {
  const manager = readFileSync("components/admin/MonthlyChallengeManager.tsx", "utf8");
  assert.match(manager, /type="text" inputMode="decimal"[^\n]*value=\{form\.prizeValue\}/);
});
