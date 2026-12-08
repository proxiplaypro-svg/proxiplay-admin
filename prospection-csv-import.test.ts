import assert from "node:assert/strict";
import test from "node:test";
import { chunks, csvToProspects, parseCsv } from "./lib/prospection/csvImport";
import { duplicateOf, identityKeys, isSharedWebsiteDomain, parseFields } from "./lib/prospection/model";
import { isImportableEmail } from "./lib/prospection/csvImport";

const file = "﻿email;enseigne;ville;secteur;telephone;site_web;adresse;segment\r\n" +
  "contact@casa.fr;Casa Del Pasta;Dunkerque;Alimentaire spécialisé;03 28 21 83 02;www.casa.fr;\"5 rue de bourgogne, 59140 Dunkerque\";A_domaine_propre\r\n" +
  "bad-mail;Sans email;Dunkerque;Commerce;;;;A_domaine_propre\r\n" +
  "CONTACT@casa.fr;Doublon;Dunkerque;Commerce;;;;A_domaine_propre\r\n" +
  "jean@gmail.com;\"Chez \"\"Jean\"\"\";Dunkerque;Bar;;;;B_grand_public\r\n" +
  ";Sans nom;;;;;;A_domaine_propre\r\n";

test("lecture CSV : BOM, point-virgule, guillemets doublés, fins de ligne Windows", () => {
  const rows = parseCsv(file);
  assert.equal(rows.length, 6);
  assert.equal(rows[1][6], "5 rue de bourgogne, 59140 Dunkerque");
  assert.equal(rows[4][1], 'Chez "Jean"');
  assert.deepEqual(parseCsv("a,b\n1,2\n")[1], ["1", "2"]);
});
test("conversion : validation, doublons, site sans schéma, code postal, filtre de segment", () => {
  const all = csvToProspects(parseCsv(file));
  assert.equal(all.prospects.length, 2);
  assert.deepEqual(all.issues.map(issue => issue.reason).sort(), ["Email en double dans le fichier", "Email invalide ou manquant", "Email invalide ou manquant"].sort());
  const first = all.prospects[0];
  assert.equal(first.website, "https://www.casa.fr/");
  assert.equal(first.postal_code, "59140");
  assert.equal(first.source, "csv_import");
  const onlyA = csvToProspects(parseCsv(file), { segments: ["A_domaine_propre"] });
  assert.equal(onlyA.prospects.length, 1);
  // Les champs produits passent la validation serveur existante, statut « Nouveau » par défaut.
  for (const prospect of all.prospects) assert.equal(parseFields(prospect).status, "new");
});
test("e-mail : forme courante seulement", () => {
  for (const ok of ["contact@casa.fr", "jean.dupont+promo@gmail.com", "o'brien@pub-irlandais.co.uk", "a@b.co"]) assert.equal(isImportableEmail(ok), true, ok);
  for (const bad of ["<b>x</b>@ex.fr", "x@ex", "x y@ex.fr", "x@ex..fr", "x..y@ex.fr", ".x@ex.fr", "x@-ex.fr", "x@ex.f", "x@ex.fr>", "\"x\"@ex.fr", "x@@ex.fr"]) assert.equal(isImportableEmail(bad), false, bad);
  const rows = parseCsv("email;enseigne\n<b>x</b>@ex.fr;Piège\nok@ex.fr;Bon\n");
  const preview = csvToProspects(rows);
  assert.deepEqual(preview.prospects.map(prospect => prospect.name), ["Bon"]);
  assert.equal(preview.issues[0].reason, "Email invalide ou manquant");
});
test("doublons : une page Facebook, Instagram ou un annuaire n'identifie pas un commerce", () => {
  assert.equal(isSharedWebsiteDomain("www.facebook.com"), true);
  assert.equal(isSharedWebsiteDomain("m.facebook.com"), true);
  assert.equal(isSharedWebsiteDomain("instagram.com"), true);
  assert.equal(isSharedWebsiteDomain("www.pagesjaunes.fr"), true);
  assert.equal(isSharedWebsiteDomain("myfacebook.com"), false);
  assert.equal(isSharedWebsiteDomain("casa.fr"), false);
  assert.deepEqual(identityKeys({ name: "Fleurs 1", website: "https://www.facebook.com/fleurs1" }), []);
  const existing = [{ id: "p1", kind: "prospect" as const, data: { name: "Fleurs 1", website: "https://www.facebook.com/fleurs1", email: "fb1@ex.fr" } }];
  assert.equal(duplicateOf({ name: "Fleurs 2", website: "https://facebook.com/fleurs2", email: "fb2@ex.fr" }, existing), null);
  // Le même e-mail reste un doublon ; un vrai site propre aussi.
  assert.equal(duplicateOf({ name: "Fleurs 2", website: "https://facebook.com/fleurs2", email: "FB1@ex.fr" }, existing)?.reason, "email");
  const own = [{ id: "p2", kind: "prospect" as const, data: { name: "Casa", website: "https://www.casa.fr/" } }];
  assert.equal(duplicateOf({ name: "Casa bis", website: "casa.fr/menu" }, own)?.reason, "domain");
});
test("colonnes obligatoires et découpage par 50", () => {
  assert.deepEqual(csvToProspects(parseCsv("ville\nX\n")).missingColumns.sort(), ["email", "enseigne"]);
  assert.equal(chunks(Array.from({ length: 148 }, (_, i) => i)).length, 3);
  assert.equal(chunks(Array.from({ length: 148 }, (_, i) => i))[2].length, 48);
});
