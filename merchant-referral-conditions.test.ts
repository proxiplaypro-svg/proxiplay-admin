import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import {
  conditionsVersionLabel,
  currentConditionsVersion,
  getPublishConditionsErrorMessage,
  hasDraftChanges,
  hasPublicationConflict,
  parseConditionsText,
  readHistoryEntry,
  readPublishedConditions,
  validateConditionsDraft,
} from "@/lib/admin/merchantReferralConditions";

// Backend de publication (depot mobile, branche release/proxiplay-1.1.4).
// Verification croisee quand ce worktree est present sur le poste.
const mobileFunctions = path.resolve("..", "Proxiplay-release-1.1.4", "firebase", "functions");
const mobileModule = path.join(mobileFunctions, "merchant_referral_conditions.js");
const mobileAvailable = existsSync(mobileModule) && existsSync(path.join(mobileFunctions, "node_modules"));

const reason = "Précision validée par le service juridique";
const sampleText = [
  "Le programme de parrainage ProxiPlay est ouvert aux joueurs et aux commerçants disposant d'un compte ProxiPlay.",
  "",
  "Le parrain reçoit 50 € en bons cadeaux, sous réserve des conditions suivantes :",
  "",
  "- Le commerçant parrainé doit être un nouveau client ProxiPlay.",
  "- Un commerçant ne peut être parrainé qu'une seule fois.",
].join("\n");
const timestamp = (iso: string) => ({ toDate: () => new Date(iso) });

test("découpage : paragraphes, listes, lignes jointes, fins de ligne Windows", () => {
  assert.deepEqual(parseConditionsText("Ligne 1\nsuite\n\n- un\n- deux\nAprès liste\r\n\r\n\n   \nFin.  "), [
    { type: "paragraph", text: "Ligne 1 suite" },
    { type: "list", items: ["un", "deux"] },
    { type: "paragraph", text: "Après liste" },
    { type: "paragraph", text: "Fin." },
  ]);
  assert.deepEqual(parseConditionsText(""), []);
});

test("mêmes contrôles que la callable, motif compris", () => {
  assert.deepEqual(validateConditionsDraft({ title: "Conditions", text: sampleText, reason }), []);
  const cases: Array<[{ title: string; text: string; reason: string }, RegExp]> = [
    [{ title: "", text: sampleText, reason }, /Titre/],
    [{ title: "A\nB", text: sampleText, reason }, /Titre/],
    [{ title: "x".repeat(121), text: sampleText, reason }, /Titre/],
    [{ title: "T", text: "court", reason }, /Texte de 100/],
    [{ title: "T", text: `${sampleText}\n\n<b>gras</b>`, reason }, /HTML/],
    [{ title: "T", text: `${sampleText}\u0007`, reason }, /contrôle/],
    [{ title: "T", text: `${sampleText}\n\n${"x".repeat(601)}`, reason }, /600/],
    [{ title: "T", text: sampleText, reason: "abc" }, /Motif/],
    [{ title: "T", text: sampleText, reason: "x".repeat(201) }, /Motif/],
  ];
  for (const [input, expected] of cases) {
    assert.match(validateConditionsDraft(input).join(" "), expected, JSON.stringify(input).slice(0, 80));
  }
});

test("lecture de la version publiée et de l'historique", () => {
  const config = {
    enabled: false,
    conditions: { version: 2, format: "plain_v1", title: "Conditions", text: sampleText,
      effective_at: timestamp("2026-11-20T10:30:00Z"), updated_at: timestamp("2026-11-20T10:30:00Z") },
  };
  const published = readPublishedConditions(config);
  assert.equal(published?.version, 2);
  assert.equal(published?.effectiveAt?.toISOString(), "2026-11-20T10:30:00.000Z");
  assert.equal(currentConditionsVersion(config), 2);
  for (const invalid of [undefined, { enabled: true }, { conditions: { ...config.conditions, format: "html" } },
    { conditions: { ...config.conditions, version: 0 } }, { conditions: { ...config.conditions, version: "2" } }]) {
    assert.equal(readPublishedConditions(invalid as Record<string, unknown> | undefined), null);
  }
  assert.equal(currentConditionsVersion({ enabled: false }), 0);
  const entry = readHistoryEntry({ ...config.conditions, published_by: "users/admin1", reason, previous_version: 1 });
  assert.equal(entry?.publishedBy, "users/admin1");
  assert.equal(entry?.reason, reason);
  assert.equal(entry?.previousVersion, 1);
});

test("libellé de version identique à l'app (heure de Paris)", () => {
  assert.equal(conditionsVersionLabel(2, new Date("2026-11-19T23:30:00Z")), "Version 2 · en vigueur depuis le 20/11/2026");
  assert.equal(conditionsVersionLabel(1, null), "Version 1");
  assert.equal(conditionsVersionLabel(null, null), "");
});

test("conflit et modifications", () => {
  assert.equal(hasPublicationConflict(1, 1), false);
  assert.equal(hasPublicationConflict(1, 2), true);
  assert.equal(hasPublicationConflict(0, 1), true);
  const published = { version: 1, title: "T", text: sampleText, effectiveAt: null, updatedAt: null };
  assert.equal(hasDraftChanges(published, { title: "T ", text: `${sampleText}\n` }), false);
  assert.equal(hasDraftChanges(published, { title: "T2", text: sampleText }), true);
  assert.equal(hasDraftChanges(null, { title: "T", text: "" }), false);
});

test("messages d'erreur de la callable", () => {
  assert.match(getPublishConditionsErrorMessage({ code: "functions/aborted" }), /autre administrateur/);
  assert.match(getPublishConditionsErrorMessage({ code: "functions/invalid-argument", message: "Texte de 100 a 8000 caracteres." }), /Texte de 100/);
  assert.match(getPublishConditionsErrorMessage({ code: "functions/failed-precondition" }), /enabled/);
  assert.match(getPublishConditionsErrorMessage({ code: "functions/permission-denied" }), /administrateurs/);
  assert.match(getPublishConditionsErrorMessage({ code: "functions/not-found" }), /pas encore déployée/);
  assert.match(getPublishConditionsErrorMessage(new Error("x")), /Réessayez/);
});

test("le panneau ne peut écrire que par la callable, jamais enabled", () => {
  const panel = readFileSync("components/admin/MerchantReferralConditionsPanel.tsx", "utf8");
  assert.match(panel, /httpsCallable<[^>]+>\(\s*canonicalFunctionsClient,\s*"adminPublishMerchantReferralConditions"/);
  for (const write of ["setDoc", "updateDoc", "addDoc", "deleteDoc", "writeBatch", "runTransaction"]) {
    assert.ok(!panel.includes(write), write);
  }
  assert.ok(!/enabled\s*:/.test(panel));
  const page = readFileSync("app/admin/parrainage-commercants/page.tsx", "utf8");
  assert.match(page, /<MerchantReferralConditionsPanel \/>/);
  assert.ok(page.indexOf("<MerchantReferralProgramToggle />") < page.indexOf("<MerchantReferralConditionsPanel />"));
});

test("même découpage et mêmes refus que le backend mobile", { skip: !mobileAvailable && "worktree mobile 1.1.4 absent" }, () => {
  const mobile = createRequire(mobileModule)(mobileModule);
  const texts = [mobile.kInitialConditionsText, sampleText, "a\r\nb\r\n\r\n- c\r\n- d\n\n\n e ", "- seul\n- liste"];
  for (const text of texts) assert.deepEqual(parseConditionsText(text), mobile.parseConditionsText(text));
  assert.deepEqual(validateConditionsDraft({ title: mobile.kDefaultConditionsTitle, text: mobile.kInitialConditionsText, reason }), []);
  for (const text of ["court", `${sampleText}\n\n<i>x</i>`, `${sampleText}\u0001`]) {
    assert.ok(validateConditionsDraft({ title: "T", text, reason }).length > 0);
    assert.ok(mobile.validateConditions({ title: "T", text }).errors.length > 0);
  }
});
