import assert from "node:assert/strict";
import test from "node:test";
import { chunks, csvToProspects, parseCsv } from "./lib/prospection/csvImport";
import { parseFields } from "./lib/prospection/model";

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
test("colonnes obligatoires et découpage par 50", () => {
  assert.deepEqual(csvToProspects(parseCsv("ville\nX\n")).missingColumns.sort(), ["email", "enseigne"]);
  assert.equal(chunks(Array.from({ length: 148 }, (_, i) => i)).length, 3);
  assert.equal(chunks(Array.from({ length: 148 }, (_, i) => i))[2].length, 48);
});
