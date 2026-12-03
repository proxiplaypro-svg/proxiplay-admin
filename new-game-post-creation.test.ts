import test from "node:test";
import assert from "node:assert/strict";
import {
  activationNeedsGenerationConfirmation,
  canGenerateInstantWinnersAfterCreation,
  createGameThenPreparePostCreation,
  describeInstantWinnerGenerationResult,
  getNewGamePostCreationRoute,
  shouldOfferInstantWinnerGeneration,
} from "./lib/admin/newGamePostCreation";
import { getQrGenerationActionLabel, isQrOnlyGame } from "./lib/admin/secureGameQr";

test("un jeu sans lot secondaire revient directement a la liste du commercant", () => {
  assert.equal(getNewGamePostCreationRoute("merchant 42"), "/admin/games?merchantId=merchant%2042");
  assert.equal(shouldOfferInstantWinnerGeneration(0), false);
});

test("un jeu avec lots secondaires propose leur generation apres creation", () => {
  assert.equal(shouldOfferInstantWinnerGeneration(1), true);
  assert.equal(shouldOfferInstantWinnerGeneration(8), true);
});

test("creation QR sans lot secondaire : le jeu est cree, le QR est emis, puis la liste est ciblee", async () => {
  const calls: string[] = [];
  const result = await createGameThenPreparePostCreation({
    accessMode: "qr_only",
    createGame: async () => { calls.push("create"); return { id: "qr-1", merchantId: "shop-1" }; },
    issueGameQr: async (gameId) => { calls.push(`qr:${gameId}`); },
  });

  assert.deepEqual(calls, ["create", "qr:qr-1"]);
  assert.equal(result.qrIssueFailed, false);
  assert.equal(shouldOfferInstantWinnerGeneration(0), false);
  assert.equal(getNewGamePostCreationRoute(result.game.merchantId), "/admin/games?merchantId=shop-1");
});

test("creation QR avec lots secondaires : le QR est emis avant l etape de generation", async () => {
  const calls: string[] = [];
  const result = await createGameThenPreparePostCreation({
    accessMode: "qr_only",
    createGame: async () => { calls.push("create"); return { id: "qr-2", merchantId: "shop-2" }; },
    issueGameQr: async (gameId) => { calls.push(`qr:${gameId}`); },
  });

  assert.deepEqual(calls, ["create", "qr:qr-2"]);
  assert.equal(result.qrIssueFailed, false);
  assert.equal(shouldOfferInstantWinnerGeneration(1), true);
});

test("echec QR : le jeu est conserve et le retry n entraine pas une seconde creation", async () => {
  let createCount = 0;
  let issueCount = 0;
  const createGame = async () => ({ id: `qr-${++createCount}`, merchantId: "shop-3" });
  const issueGameQr = async (gameId: string) => {
    void gameId;
    issueCount += 1;
    if (issueCount === 1) throw new Error("indisponible");
  };

  const first = await createGameThenPreparePostCreation({ accessMode: "qr_only", createGame, issueGameQr });
  assert.equal(first.qrIssueFailed, true);
  await issueGameQr(first.game.id);
  assert.equal(createCount, 1);
  assert.equal(issueCount, 2);
});

test("creation publique : le QR boutique a jeton est aussi emis (scan gratuit)", async () => {
  const issued: string[] = [];
  const result = await createGameThenPreparePostCreation({
    accessMode: "public",
    createGame: async () => ({ id: "public-1", merchantId: "shop-4" }),
    issueGameQr: async (gameId) => { issued.push(gameId); },
  });

  assert.equal(result.qrIssueFailed, false);
  assert.deepEqual(issued, ["public-1"]);
});

test("creation publique : un echec d emission reste recuperable sans recreer le jeu", async () => {
  let created = 0;
  const result = await createGameThenPreparePostCreation({
    accessMode: "public",
    createGame: async () => { created++; return { id: "public-2", merchantId: "shop-5" }; },
    issueGameQr: async () => { throw new Error("service QR indisponible"); },
  });

  assert.equal(created, 1);
  assert.equal(result.qrIssueFailed, true);
  assert.equal(result.game.id, "public-2");
});

test("le bloc QR de modification est reserve aux jeux qr_only et expose l action d emission", () => {
  assert.equal(isQrOnlyGame("qr_only"), true);
  assert.equal(isQrOnlyGame("public"), false);
  assert.equal(getQrGenerationActionLabel("missing"), "Générer le QR code");
  assert.equal(getQrGenerationActionLabel("regeneration-required"), "Régénérer le QR code");
});

test("resultat de generation : nombre de lots generes ou deja presents", () => {
  assert.equal(
    describeInstantWinnerGenerationResult({ ok: true, createdCount: 3, existingCount: 0, desiredCount: 3 }).message,
    "3 lots secondaires générés.",
  );
  assert.equal(
    describeInstantWinnerGenerationResult({ ok: true, createdCount: 1, existingCount: 0, desiredCount: 1 }).message,
    "1 lot secondaire généré.",
  );
  assert.equal(
    describeInstantWinnerGenerationResult({ ok: true, createdCount: 0, existingCount: 2, desiredCount: 2 }).message,
    "2 lots secondaires déjà présents, rien à générer.",
  );
  assert.equal(
    describeInstantWinnerGenerationResult({ ok: true, createdCount: 0, existingCount: 0, desiredCount: 0 }).message,
    "Aucun lot secondaire à générer pour ce jeu.",
  );
});

test("resultat de generation incoherent ou en echec : erreur, pas de faux succes", () => {
  for (const result of [
    undefined,
    { ok: false, createdCount: 3, existingCount: 0, desiredCount: 3 },
    { ok: true, createdCount: 2, existingCount: 0, desiredCount: 3 },
    { ok: true, createdCount: 3, existingCount: 0 },
    { ok: true, createdCount: -1, existingCount: 1, desiredCount: 0 },
  ]) {
    assert.throws(() => describeInstantWinnerGenerationResult(result), /incohérente/);
  }
});

test("generation proposee seulement tant que le jeu est en brouillon et non deja generee", () => {
  assert.equal(canGenerateInstantWinnersAfterCreation({ hasSecondaryPrizes: true, activated: false, generationSucceeded: false }), true);
  assert.equal(canGenerateInstantWinnersAfterCreation({ hasSecondaryPrizes: true, activated: true, generationSucceeded: false }), false);
  assert.equal(canGenerateInstantWinnersAfterCreation({ hasSecondaryPrizes: true, activated: false, generationSucceeded: true }), false);
  assert.equal(canGenerateInstantWinnersAfterCreation({ hasSecondaryPrizes: false, activated: false, generationSucceeded: false }), false);
});

test("activation sans generation reussie : confirmation demandee", () => {
  assert.equal(activationNeedsGenerationConfirmation({ hasSecondaryPrizes: true, generationSucceeded: false }), true);
  assert.equal(activationNeedsGenerationConfirmation({ hasSecondaryPrizes: true, generationSucceeded: true }), false);
  assert.equal(activationNeedsGenerationConfirmation({ hasSecondaryPrizes: false, generationSucceeded: false }), false);
});
