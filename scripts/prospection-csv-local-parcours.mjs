#!/usr/bin/env node
// Parcours LOCAL de l'import CSV de prospects : vrai serveur Next (`next start`
// apres `next build`), emulateurs Auth et Firestore, vrai composant
// ProspectCsvImport dans Chrome (depot du fichier, apercu, import, reimport).
// Aucun service reel n'est contacte, aucun e-mail n'est envoye.
//   firebase --config firebase.emulator.json emulators:exec --project demo-prospection-csv \
//     --only firestore,auth "node scripts/prospection-csv-local-parcours.mjs <dossier-captures>"
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import assert from "node:assert/strict";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";

const projectId = process.env.GCLOUD_PROJECT;
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST || !String(projectId).startsWith("demo-")) {
  throw new Error("Lancer sous emulators:exec avec un projet demo- (Firestore et Auth).");
}
const shots = path.resolve(process.argv[2] || "captures");
mkdirSync(shots, { recursive: true });
const port = 3198;
const base = `http://127.0.0.1:${port}`;
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], {
  env: { ...process.env, NODE_ENV: "production", FIREBASE_PROJECT_ID: projectId, FIREBASE_CLIENT_EMAIL: `local@${projectId}.iam.gserviceaccount.com`, FIREBASE_PRIVATE_KEY: privateKey, NEXT_PUBLIC_FIREBASE_PROJECT_ID: projectId },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (c) => { serverLog += c; });
server.stderr.on("data", (c) => { serverLog += c; });
const step = (label, value = "") => console.log(`✓ ${label}${value ? ` : ${value}` : ""}`);
const firestore = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${projectId}/databases/(default)/documents`;

// Fichier d'essai : 55 commerces valides (segment A), plus les cas particuliers.
const header = "email;enseigne;ville;secteur;telephone;site_web;adresse;segment";
const lines = [header];
for (let i = 1; i <= 55; i++) {
  lines.push(`contact${i}@commerce${i}.fr;Commerce n°${i} – Café « Les Amis »;Dunkerque;Café;03 28 00 ${String(i).padStart(2, "0")} 00;www.commerce${i}.fr;"${i} rue de l'Église, 59140 Dunkerque";A_domaine_propre`);
}
lines.push(
  "client@boulangerie-client.fr;Boulangerie déjà cliente;Dunkerque;Boulangerie;;;;A_domaine_propre", // client Proxiplay
  "deja@prospect.fr;Déjà prospect;Dunkerque;Fleuriste;;;;A_domaine_propre", // deja en base
  "fb1@exemple-fb1.fr;Fleurs Facebook 1;Dunkerque;Fleuriste;;https://www.facebook.com/fleurs1;;A_domaine_propre",
  "fb2@exemple-fb2.fr;Fleurs Facebook 2;Dunkerque;Fleuriste;;https://www.facebook.com/fleurs2;;A_domaine_propre",
  "pas-un-email;E-mail invalide;Dunkerque;Bar;;;;A_domaine_propre",
  ";Sans e-mail;Dunkerque;Bar;;;;A_domaine_propre",
  "sansnom@exemple.fr;;Dunkerque;Bar;;;;A_domaine_propre",
  "CONTACT1@commerce1.fr;Doublon dans le fichier;Dunkerque;Café;;;;A_domaine_propre",
  "jean@gmail.com;\"Chez \"\"Jean\"\"\";Dunkerque;Bar;;;;B_grand_public",
  "<b>x</b>@ex.fr;<img src=x onerror=alert(1)>;Dunkerque;Bar;;javascript:alert(1);;A_domaine_propre",
);
const csvPath = path.join(shots, "prospects-essai.csv");
writeFileSync(csvPath, `\uFEFF${lines.join("\r\n")}\r\n`, "utf8");

try {
  for (let i = 0; ; i++) {
    try { await fetch(`${base}/api/admin/prospection`); break; } catch { if (i > 120) throw new Error(serverLog); await new Promise((r) => setTimeout(r, 500)); }
  }
  const signUp = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "proxiplay.pro@gmail.com", password: "test-password", returnSecureToken: true }),
  }).then((r) => r.json());
  const token = signUp.idToken;
  const api = (method = "GET", body) => fetch(`${base}/api/admin/prospection`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

  // Base de test : un client Proxiplay (enseigne) et un prospect deja present.
  const seeded = await fetch(`${firestore}/enseignes?documentId=client_test`, {
    method: "POST", headers: { authorization: "Bearer owner", "content-type": "application/json" },
    body: JSON.stringify({ fields: { name: { stringValue: "Boulangerie déjà cliente" }, email: { stringValue: "client@boulangerie-client.fr" } } }),
  });
  assert.equal(seeded.status, 200, await seeded.text());
  const existing = await api("POST", { action: "create", fields: { name: "Déjà prospect", email: "deja@prospect.fr", city: "Dunkerque" } });
  assert.equal(existing.status, 200, await existing.clone().text());
  const before = (await (await api()).json()).prospects.length;
  step("base de test", `1 client Proxiplay, ${before} prospect déjà présent`);

  // Vrai composant, appels relayes vers le vrai serveur avec le jeton admin.
  const shim = `export async function prospectRequest(method = "GET", body, id) {
    const response = await fetch("/api/admin/prospection" + (id ? "?id=" + encodeURIComponent(id) : ""), { method, headers: { Authorization: "Bearer " + window.__TOKEN, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store" });
    const payload = await response.json(); if (!response.ok) throw new Error(payload.error || "L’opération a échoué."); return payload; }`;
  const entry = `import React from'react';import{createRoot}from'react-dom/client';import{ProspectCsvImport}from'./components/admin/prospection/ProspectCsvImport';
window.__reloads=0;createRoot(document.getElementById('root')).render(<div style={{padding:12,display:'flex',flexWrap:'wrap',gap:8}}><button type="button">+ Ajouter un prospect</button><ProspectCsvImport onImported={()=>{window.__reloads++;}}/></div>);`;
  const bundle = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, jsx: "automatic",
    alias: { "@": process.cwd() }, define: { "process.env.NODE_ENV": '"production"' }, loader: { ".module.css": "local-css" }, outdir: "out",
    plugins: [{ name: "client-shim", setup(b) {
      b.onResolve({ filter: /lib\/prospection\/client$/ }, () => ({ path: "shim", namespace: "shim" }));
      b.onLoad({ filter: /.*/, namespace: "shim" }, () => ({ contents: shim, loader: "js" }));
    } }],
  });
  const js = bundle.outputFiles.find((f) => f.path.endsWith(".js")).text;
  const css = bundle.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
  const page = createServer(async (req, res) => {
    if (req.url.startsWith("/api/")) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const upstream = await fetch(base + req.url, { method: req.method, headers: { authorization: req.headers.authorization ?? "", "content-type": "application/json" }, body: chunks.length ? Buffer.concat(chunks) : undefined });
      res.writeHead(upstream.status, { "content-type": "application/json" }); res.end(await upstream.text()); return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><body style="margin:0;font-family:system-ui;color:#1A1A1A;background:#F7F7F5"><div id="root"></div><script>window.process={env:{NODE_ENV:"production"}};window.__TOKEN=${JSON.stringify(token)};</script><script>${js}</script></body>`);
  });
  await new Promise((r) => page.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${page.address().port}`;
  const executablePath = process.env.CHROME_PATH || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
  const browser = await puppeteer.launch({ executablePath, headless: true });
  const alerts = [];
  try {
    const run = async (label, width) => {
      const tab = await browser.newPage();
      tab.on("dialog", async (d) => { alerts.push(d.message()); await d.dismiss(); });
      await tab.setViewport({ width, height: 900, deviceScaleFactor: 1 });
      await tab.goto(url, { waitUntil: "load" });
      const [open] = await tab.$$("xpath/.//button[contains(., 'Importer un CSV')]");
      await open.click();
      const input = await tab.waitForSelector("input[type=file]");
      await input.uploadFile(csvPath);
      await tab.waitForFunction(() => /prospects prêts à importer/.test(document.body.innerText));
      const preview = await tab.evaluate(() => document.body.innerText);
      await tab.screenshot({ path: path.join(shots, `csv-${label}-apercu.png`), fullPage: true });
      const [go] = await tab.$$("xpath/.//button[starts-with(., 'Importer ') and not(contains(., 'CSV'))]");
      await go.click();
      await tab.waitForSelector("[role=status]", { timeout: 60_000 });
      const status = await tab.$eval("[role=status]", (el) => el.textContent.replace(/\s+/g, " ").trim());
      await tab.screenshot({ path: path.join(shots, `csv-${label}-resultat.png`), fullPage: true });
      const reloads = await tab.evaluate(() => window.__reloads);
      const overflow = await tab.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      await tab.close();
      return { preview, status, reloads, overflow };
    };

    const first = await run("import", 1280);
    const ready = first.preview.match(/(\d+) prospects prêts à importer, (\d+) ligne\(s\) ignorée\(s\)/);
    step("aperçu", `${first.preview.match(/(\d+) lignes lues/)[0]} ; ${ready[0]}`);
    step("segments proposés", first.preview.includes("B_grand_public") ? "A_domaine_propre (coché), B_grand_public (décoché)" : "?");
    for (const line of first.preview.split("\n").filter((l) => l.startsWith("Ligne"))) step("  ignorée", line);
    step("résultat du 1er import", first.status);
    assert.equal(ready[1], "59", "60 lignes moins la ligne piégée");
    assert.equal(ready[2], "5");
    assert.ok(first.status.includes("57 prospect(s) créé(s), 2 doublon(s) écarté(s)"), first.status);
    assert.ok(first.status.includes("Boulangerie déjà cliente : déjà client Proxiplay « Boulangerie déjà cliente » (même e-mail)"), first.status);
    assert.ok(first.status.includes("Déjà prospect : déjà prospect « Déjà prospect » (même e-mail)"), first.status);
    assert.equal(first.reloads, 1, "liste rechargée après l'import");

    const after = (await (await api()).json()).prospects;
    const imported = after.filter((p) => p.source === "csv_import");
    step("prospects en base", `${before} → ${after.length} (${imported.length} avec la source csv_import)`);
    const sample = imported.find((p) => p.email === "contact7@commerce7.fr");
    step("exemple enregistré", JSON.stringify({ name: sample.name, email: sample.email, status: sample.status, city: sample.city, phone: sample.phone, website: sample.website, address: sample.address, postal_code: sample.postal_code }));
    assert.ok(imported.every((p) => p.status === "new"), "statut Nouveau");
    assert.ok(!imported.some((p) => p.email === "client@boulangerie-client.fr"), "client Proxiplay écarté");
    assert.ok(!imported.some((p) => p.email === "jean@gmail.com"), "segment B décoché par défaut");
    const fb = imported.filter((p) => p.name.startsWith("Fleurs Facebook")).map((p) => p.name);
    step("deux commerces avec une page Facebook comme site", `importé(s) : ${fb.join(", ") || "aucun"}`);
    const xss = imported.find((p) => p.name.includes("<img"));
    step("ligne piégée (HTML, javascript:)", xss ? `importée en texte brut, site enregistré « ${xss.website} », alertes déclenchées : ${alerts.length}` : "refusée");
    assert.equal(alerts.length, 0);
    assert.equal(xss, undefined, "e-mail piégé refusé");
    assert.equal(fb.length, 2, "deux pages Facebook = deux commerces");

    const emails = await fetch(`${firestore}:runQuery`, { method: "POST", headers: { authorization: "Bearer owner", "content-type": "application/json" }, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: "emails", allDescendants: true }], limit: 1 } }) }).then((r) => r.json());
    const batches = await fetch(`${firestore}/prospection_email_batches?pageSize=1`, { headers: { authorization: "Bearer owner" } }).then((r) => r.json());
    step("e-mails ou lots d'envoi créés", String(emails.filter((r) => r.document).length + (batches.documents?.length ?? 0)));

    const second = await run("reimport-mobile", 390);
    step("réimport du même fichier (390 px)", `${second.status} ; débordement de page : ${second.overflow ? "OUI" : "non"}`);
    const final = (await (await api()).json()).prospects.length;
    step("prospects en base après réimport", `${final} (inchangé : ${final === after.length ? "oui" : "NON"})`);
    assert.equal(final, after.length);
    step("captures", shots);
  } finally {
    await browser.close();
    page.close();
  }
  console.log("OK : parcours local de l'import CSV vérifié.");
} finally {
  server.kill();
}
