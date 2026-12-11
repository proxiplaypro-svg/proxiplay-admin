import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import {
  buildGameWinnerEmailField,
  GAME_WINNER_EMAIL_FIELD,
  prizeWinnerEmailKindForFulfillment,
  readGameWinnerEmail,
  DEFAULT_PRIZE_WINNER_EMAIL_BODY,
  DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT,
  DEFAULT_PRIZE_WINNER_EMAILS,
  insertPlaceholder,
  isPrizeWinnerEmailKind,
  PRIZE_WINNER_EMAIL_CONFIG_PATHS,
  PRIZE_WINNER_EMAIL_KINDS,
  PRIZE_WINNER_EMAIL_PLACEHOLDERS,
  PRIZE_WINNER_EMAIL_SAMPLE_VALUES,
  readPrizeWinnerEmailTemplate,
  renderPrizeWinnerEmail,
  validatePrizeWinnerEmailDraft,
} from "@/lib/admin/prizeWinnerEmail";

// Backend (depot mobile, branche feat/prize-winner-email-template) :
// verification croisee quand ce worktree est present sur le poste.
const mobileModule = path.resolve("..", "wt-fn-prize-winner-email", "firebase", "functions", "prize_winner_email_template.js");
const mobileAvailable = existsSync(mobileModule);

const values = { prenom: "Alice", lot: "Un croissant", enseigne: "Boulangerie Test", code: "ABC123", lien_boutique: "https://b.test", ville: "Paris" };

test("texte par défaut : rendu identique au texte codé en dur de la Function", () => {
  assert.deepEqual(renderPrizeWinnerEmail({ subject: DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT, body: DEFAULT_PRIZE_WINNER_EMAIL_BODY }, values), {
    subject: "Bravo Alice, vous avez gagné !",
    body: [
      "Bonjour Alice,",
      "Félicitations, vous avez remporté Un croissant offert par Boulangerie Test",
      "Votre code à présenter au commerçant / partenaire : ABC123",
      "Retrouvez la boutique ici : https://b.test",
      "Continuez à jouer chaque jour pour multiplier vos chances !",
      "À très vite sur ProxiPlay",
    ].join("\n"),
  });
  assert.deepEqual(validatePrizeWinnerEmailDraft({ subject: DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT, body: DEFAULT_PRIZE_WINNER_EMAIL_BODY }), []);
});

test("texte par défaut ProxiPlay : rendu identique au texte codé en dur de la Function", () => {
  assert.deepEqual(renderPrizeWinnerEmail(DEFAULT_PRIZE_WINNER_EMAILS.platform, values), {
    subject: "Bravo Alice, vous avez gagné !",
    body: [
      "Bonjour Alice,",
      "Félicitations, vous avez remporté Un croissant offert par Boulangerie Test",
      "Remise organisée par ProxiPlay. Code : ABC123",
      "Contactez ProxiPlay pour recevoir votre lot.",
      "Continuez à jouer chaque jour pour multiplier vos chances !",
      "À très vite sur ProxiPlay",
    ].join("\n"),
  });
  assert.deepEqual(validatePrizeWinnerEmailDraft(DEFAULT_PRIZE_WINNER_EMAILS.platform), []);
  assert.deepEqual(DEFAULT_PRIZE_WINNER_EMAILS.merchant, { subject: DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT, body: DEFAULT_PRIZE_WINNER_EMAIL_BODY });
});

test("types de modèle et documents", () => {
  assert.deepEqual([...PRIZE_WINNER_EMAIL_KINDS], ["merchant", "platform"]);
  assert.deepEqual(PRIZE_WINNER_EMAIL_CONFIG_PATHS, { merchant: "app_config/prize_winner_email", platform: "app_config/prize_winner_email_platform" });
  assert.equal(isPrizeWinnerEmailKind("platform"), true);
  assert.equal(isPrizeWinnerEmailKind("partner"), false);
  assert.equal(isPrizeWinnerEmailKind(undefined), false);
});

test("modèle valide, placeholders multiples et répétés, sauts de ligne conservés", () => {
  const draft = { subject: "{{prenom}} {{ prenom }}", body: "A {{code}}\n\n{{code}} {{lot}}{{lot}}\r\nfin" };
  assert.deepEqual(validatePrizeWinnerEmailDraft(draft), []);
  assert.deepEqual(renderPrizeWinnerEmail(draft, values), { subject: "Alice Alice", body: "A ABC123\n\nABC123 Un croissantUn croissant\nfin" });
});

test("placeholder inconnu : refusé, et vide à l'aperçu", () => {
  const draft = { subject: "Bravo", body: "{{code}} {{montant}}" };
  assert.match(validatePrizeWinnerEmailDraft(draft).join(" "), /Variable inconnue : \{\{montant\}\}/);
  assert.equal(renderPrizeWinnerEmail(draft, values).body, "ABC123 ");
});

test("refus : vide, trop long, sans {{code}}, accolades", () => {
  assert.deepEqual(validatePrizeWinnerEmailDraft({ subject: " ", body: "" }), ["L'objet est obligatoire.", "Le corps est obligatoire."]);
  assert.match(validatePrizeWinnerEmailDraft({ subject: "Bravo", body: "pas de code" }).join(), /\{\{code\}\}/);
  assert.match(validatePrizeWinnerEmailDraft({ subject: "x".repeat(201), body: "{{code}}" }).join(), /200/);
  assert.match(validatePrizeWinnerEmailDraft({ subject: "Bravo", body: `{{code}}${"x".repeat(5000)}` }).join(), /5000/);
  assert.match(validatePrizeWinnerEmailDraft({ subject: "Bravo {{prenom", body: "{{code}}" }).join(), /Accolades/);
  assert.match(validatePrizeWinnerEmailDraft({ subject: 12, body: null }).join(), /obligatoire/);
});

test("insertion d'une variable au curseur", () => {
  assert.deepEqual(insertPlaceholder("Bonjour !", "prenom", 8, 8), { text: "Bonjour {{prenom}}!", cursor: 18 });
  assert.deepEqual(insertPlaceholder("abc", "code", 1, 2), { text: "a{{code}}c", cursor: 9 });
});

test("lecture du document : absent, partiel, complet", () => {
  assert.equal(readPrizeWinnerEmailTemplate(null), null);
  assert.deepEqual(readPrizeWinnerEmailTemplate({ subject: 1, enabled: "true" }), { subject: "", body: "", enabled: false, updatedAt: null, updatedBy: null });
  const date = new Date("2026-12-11T10:00:00Z");
  assert.deepEqual(readPrizeWinnerEmailTemplate({ subject: "S", body: "B", enabled: true, updated_at: { toDate: () => date }, updated_by: "a@b.c" }), {
    subject: "S", body: "B", enabled: true, updatedAt: date.toISOString(), updatedBy: "a@b.c",
  });
});

test("mêmes variables, textes, refus et rendu que le backend mobile", { skip: !mobileAvailable && "worktree mobile absent" }, () => {
  const mobile = createRequire(mobileModule)(mobileModule);
  assert.deepEqual([...mobile.kPrizeWinnerEmailPlaceholders], PRIZE_WINNER_EMAIL_PLACEHOLDERS.map((item) => item.name));
  assert.equal(mobile.kDefaultPrizeWinnerEmailSubject, DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT);
  assert.equal(mobile.kDefaultPrizeWinnerEmailBody, DEFAULT_PRIZE_WINNER_EMAIL_BODY);
  assert.deepEqual([...mobile.kPrizeWinnerEmailKinds], [...PRIZE_WINNER_EMAIL_KINDS]);
  assert.deepEqual({ ...mobile.kPrizeWinnerEmailConfigPaths }, PRIZE_WINNER_EMAIL_CONFIG_PATHS);
  for (const kind of PRIZE_WINNER_EMAIL_KINDS) assert.deepEqual({ ...mobile.kDefaultPrizeWinnerEmails[kind] }, DEFAULT_PRIZE_WINNER_EMAILS[kind]);
  assert.deepEqual({ ...mobile.kPrizeWinnerEmailSampleValues }, PRIZE_WINNER_EMAIL_SAMPLE_VALUES);
  assert.equal(mobile.kGameWinnerEmailField, GAME_WINNER_EMAIL_FIELD);
  const stored = { [GAME_WINNER_EMAIL_FIELD]: buildGameWinnerEmailField({ subject: " Salut {{prenom}} ", body: "Code {{code}}\r\n" }) };
  assert.deepEqual(
    mobile.renderPrizeWinnerEmail(mobile.gameWinnerEmailConfig(stored), values),
    renderPrizeWinnerEmail(readGameWinnerEmail(stored)!, values),
    "l'email ecrit par l'Admin est celui que la Function envoie",
  );
  const drafts = [
    { subject: DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT, body: DEFAULT_PRIZE_WINNER_EMAIL_BODY },
    DEFAULT_PRIZE_WINNER_EMAILS.platform,
    { subject: "  {{prenom}}\t{{ville}} ", body: "\r\n{{code}}\r\n\r\n{{lien_boutique}} {{enseigne}}  " },
    { subject: "", body: "" },
    { subject: "Bravo", body: "sans code" },
    { subject: "Bravo {{x}}", body: "{{code}} {{y}} }}" },
    { subject: "x".repeat(201), body: `{{code}}${"y".repeat(5001)}` },
    { subject: "a\nb", body: "{{code}}" },
  ];
  for (const draft of drafts) {
    assert.deepEqual(validatePrizeWinnerEmailDraft(draft), mobile.validatePrizeWinnerEmailTemplate(draft), JSON.stringify(draft).slice(0, 60));
    if (validatePrizeWinnerEmailDraft(draft).length === 0) {
      assert.deepEqual(renderPrizeWinnerEmail(draft, values), mobile.renderPrizeWinnerEmail({ ...draft, enabled: true }, values));
    }
  }
});

test("email propre au jeu : écriture, lecture, modèle de départ", () => {
  assert.equal(GAME_WINNER_EMAIL_FIELD, "winner_email");
  assert.deepEqual(buildGameWinnerEmailField({ subject: " Bravo {{prenom}} ", body: "\r\nCode : {{code}}\r\n" }),
    { subject: "Bravo {{prenom}}", body: "Code : {{code}}", enabled: true });
  assert.throws(() => buildGameWinnerEmailField({ subject: "Bravo", body: "sans code" }), /Email au gagnant : .*\{\{code\}\}/);
  assert.throws(() => buildGameWinnerEmailField({ subject: "", body: "{{code}}" }), /objet est obligatoire/);

  assert.deepEqual(readGameWinnerEmail({ winner_email: { subject: "S", body: "B {{code}}", enabled: true } }), { subject: "S", body: "B {{code}}" });
  for (const game of [null, undefined, {}, { winner_email: null }, { winner_email: "texte" },
    { winner_email: { subject: "S", body: "B", enabled: false } }, { winner_email: { subject: 1, body: "B", enabled: true } }]) {
    assert.equal(readGameWinnerEmail(game as Record<string, unknown> | null | undefined), null);
  }

  assert.equal(prizeWinnerEmailKindForFulfillment("platform"), "platform");
  for (const type of ["merchant", "partner", undefined, null, ""]) assert.equal(prizeWinnerEmailKindForFulfillment(type), "merchant");
});

test("email propre au jeu : écrit à la création, recopié à la duplication, modifiable sur la fiche", async () => {
  const { readFileSync } = await import("node:fs");
  const fixed = readFileSync("lib/firebase/gamesQueriesFixed.ts", "utf8");
  const create = fixed.slice(fixed.indexOf("export async function createGame"), fixed.indexOf("function timestampFromSource"));
  assert.ok(create.indexOf("buildGameWinnerEmailField(input.winnerEmail)") < create.indexOf("batch.commit()"), "valide avant toute écriture");
  assert.match(create, /\[GAME_WINNER_EMAIL_FIELD\]: \{ \.\.\.winnerEmail/);
  const duplicate = fixed.slice(fixed.indexOf("export async function duplicateGameDocument"));
  assert.match(duplicate, /\[GAME_WINNER_EMAIL_FIELD\]: \{ \.\.\.source\[GAME_WINNER_EMAIL_FIELD\] \}/);
  assert.doesNotMatch(fixed.slice(fixed.indexOf("export async function updateGame"), fixed.indexOf("export async function createGame")),
    /GAME_WINNER_EMAIL_FIELD|winner_email/, "la modale d'édition ne touche jamais à l'email du jeu");

  const form = readFileSync("app/admin/games/NewGameForm.tsx", "utf8");
  assert.match(form, /winnerEmail: winnerEmail\.enabled \? \{ subject: winnerEmail\.subject, body: winnerEmail\.body \} : null/);
  const layout = readFileSync("app/admin/games/[gameId]/layout.tsx", "utf8");
  assert.match(layout, /<GameWinnerEmailEditor gameId=\{gameId\} \/>/);
  const editor = readFileSync("app/admin/games/[gameId]/GameWinnerEmailEditor.tsx", "utf8");
  assert.match(editor, /\[GAME_WINNER_EMAIL_FIELD\]: deleteField\(\)/);
  assert.match(editor, /buildGameWinnerEmailField\(value\)/);
});
