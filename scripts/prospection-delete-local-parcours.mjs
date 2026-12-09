#!/usr/bin/env node
// Parcours LOCAL du bouton « Supprimer » de la liste des prospects : vrai serveur
// Next (`next start` apres `next build`), emulateurs Auth et Firestore, vraie page
// Prospection dans Chrome. Aucun service reel n'est contacte, aucun e-mail n'est envoye.
//   firebase --config firebase.emulator.json emulators:exec --project demo-prospection-delete \
//     --only firestore,auth "node scripts/prospection-delete-local-parcours.mjs <dossier-captures>"
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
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
const port = 3197;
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
  const names = async () => (await (await api()).json()).prospects.map((p) => p.name).sort();

  for (const [name, email] of [["Brasserie des 4 écluses", "contact@brasserie-essai.fr"], ["Undiz essai", "contact@undiz-essai.fr"], ["Rubiz essai", "rubiz@rubiz-essai.fr"]]) {
    const created = await api("POST", { action: "create", fields: { name, email, city: "Dunkerque" } });
    assert.equal(created.status, 200, await created.clone().text());
  }
  assert.deepEqual(await names(), ["Brasserie des 4 écluses", "Rubiz essai", "Undiz essai"]);
  step("base de test", "3 prospects");

  // Vraie page Prospection, appels relayes vers le vrai serveur avec le jeton admin.
  const shims = {
    "lib/prospection/client": `export async function prospectRequest(method = "GET", body, id) {
      const response = await fetch("/api/admin/prospection" + (id ? "?id=" + encodeURIComponent(id) : ""), { method, headers: { Authorization: "Bearer " + window.__TOKEN, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store" });
      const payload = await response.json(); if (!response.ok) throw new Error(payload.error || "L’opération a échoué."); return payload; }`,
    "lib/prospection/emailClient": `export async function emailRequest() { throw new Error("Service email désactivé pour ce parcours local."); }`,
    "next/link": `import React from "react"; export default function Link({ href, children, ...rest }) { return React.createElement("a", { href: typeof href === "string" ? href : "#", ...rest }, children); }`,
  };
  const entry = `import React from'react';import{createRoot}from'react-dom/client';import Page from'./app/admin/prospection/page';
createRoot(document.getElementById('root')).render(<Page/>);`;
  const bundle = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, jsx: "automatic",
    alias: { "@": process.cwd() }, define: { "process.env.NODE_ENV": '"production"' }, loader: { ".module.css": "local-css" }, outdir: "out",
    plugins: [{ name: "shims", setup(b) {
      b.onResolve({ filter: /(lib\/prospection\/(client|emailClient)|^next\/link)$/ }, (args) => ({ path: Object.keys(shims).find((k) => args.path.endsWith(k)), namespace: "shim" }));
      b.onLoad({ filter: /.*/, namespace: "shim" }, (args) => ({ contents: shims[args.path], loader: "jsx", resolveDir: process.cwd() }));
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
  try {
    const tab = await browser.newPage();
    const dialogs = [];
    let accept = false;
    tab.on("dialog", async (d) => { dialogs.push(d.message()); if (accept) await d.accept(); else await d.dismiss(); });
    await tab.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
    await tab.goto(url, { waitUntil: "load" });
    await tab.waitForFunction(() => document.querySelectorAll("[data-prospect-id]").length === 3, { timeout: 30_000 });
    const rowButtons = await tab.$$eval("[data-prospect-id]", (rows) => rows.map((r) => [...r.querySelectorAll("a, button")].map((e) => e.textContent.replace(/\s+/g, " ").trim())));
    for (const buttons of rowButtons) assert.ok(buttons.some((t) => t.startsWith("Voir")) && buttons.some((t) => t.startsWith("Supprimer")), JSON.stringify(buttons));
    await tab.screenshot({ path: path.join(shots, "suppression-liste.png"), fullPage: true });
    step("bouton Supprimer à côté de Voir", `${rowButtons.length} lignes`);

    const deleteButton = () => tab.$("xpath/.//li[.//a[contains(., 'Undiz essai')]]//button[starts-with(., 'Supprimer')]");
    await (await deleteButton()).click();
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(dialogs.length, 1);
    assert.match(dialogs[0], /Supprimer définitivement « Undiz essai » et tout son historique \?/);
    assert.equal((await names()).length, 3);
    step("annulation de la confirmation", "rien n'est supprimé");

    accept = true;
    await (await deleteButton()).click();
    await tab.waitForFunction(() => /Prospect « Undiz essai » supprimé\./.test(document.body.innerText), { timeout: 30_000 });
    await tab.waitForFunction(() => document.querySelectorAll("[data-prospect-id]").length === 2);
    assert.deepEqual(await names(), ["Brasserie des 4 écluses", "Rubiz essai"]);
    assert.equal(await deleteButton(), null);
    await tab.screenshot({ path: path.join(shots, "suppression-faite.png"), fullPage: true });
    step("suppression confirmée", "Undiz essai retiré de la base et de la liste, les 2 autres intacts");

    // Suppression groupee : deux prospects supprimables, un bloque par un envoi en cours.
    for (const [name, email] of [["Lot essai 1", "lot1@lot-essai.fr"], ["Lot essai 2", "lot2@lot-essai.fr"], ["Lot bloqué", "bloque@lot-essai.fr"]]) {
      const created = await api("POST", { action: "create", fields: { name, email, city: "Dunkerque" } });
      assert.equal(created.status, 200, await created.clone().text());
    }
    const blocked = (await (await api()).json()).prospects.find((p) => p.name === "Lot bloqué");
    const firestore = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${projectId}/databases/(default)/documents`;
    const marked = await fetch(`${firestore}/prospects/${blocked.id}?updateMask.fieldPaths=email_sending_id`, {
      method: "PATCH", headers: { authorization: "Bearer owner", "content-type": "application/json" },
      body: JSON.stringify({ fields: { email_sending_id: { stringValue: "envoi-essai" } } }),
    });
    assert.equal(marked.status, 200, await marked.text());
    await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
    await tab.waitForFunction(() => document.querySelectorAll("[data-prospect-id]").length === 5, { timeout: 30_000 });
    const bulkButton = async () => (await tab.$$("xpath/.//button[starts-with(., 'Supprimer la sélection')]"))[0];
    assert.equal(await bulkButton().then((b) => b.evaluate((e) => e.disabled)), true);
    for (const name of ["Lot essai 1", "Lot essai 2", "Lot bloqué"]) await (await tab.$(`input[aria-label="Sélectionner ${name}"]`)).click();
    assert.equal(await bulkButton().then((b) => b.evaluate((e) => e.textContent.trim())), "Supprimer la sélection (3)");
    accept = false;
    await (await bulkButton()).click();
    await new Promise((r) => setTimeout(r, 500));
    assert.match(dialogs.at(-1), /^Supprimer définitivement 3 prospect\(s\) et tout leur historique \?/);
    assert.match(dialogs.at(-1), /« Lot essai 1 »/);
    assert.equal((await names()).length, 5);
    step("suppression groupée annulée", "rien n'est supprimé");

    accept = true;
    await (await bulkButton()).click();
    await tab.waitForFunction(() => /2 prospect\(s\) supprimé\(s\)\./.test(document.body.innerText), { timeout: 30_000 });
    const alert = await tab.$eval("[role=alert]", (e) => e.textContent.replace(/\s+/g, " ").trim());
    assert.match(alert, /1 suppression\(s\) refusée\(s\) — « Lot bloqué » : Un envoi est en cours/);
    assert.deepEqual(await names(), ["Brasserie des 4 écluses", "Lot bloqué", "Rubiz essai"]);
    await tab.waitForFunction(() => document.querySelectorAll("[data-prospect-id]").length === 3);
    assert.equal(await bulkButton().then((b) => b.evaluate((e) => e.textContent.trim())), "Supprimer la sélection (1)");
    await tab.screenshot({ path: path.join(shots, "suppression-groupee.png"), fullPage: true });
    step("suppression groupée confirmée", "2 supprimés, « Lot bloqué » refusé (envoi en cours) et resté sélectionné, les autres intacts");

    // Filtre « Sans e-mail » puis selection de tous les prospects affiches.
    for (const [index, name] of ["Sans mail 1", "Sans mail 2"].entries()) {
      const created = await api("POST", { action: "create", fields: { name, phone: `03 28 00 00 0${index + 1}`, city: "Dunkerque" } });
      assert.equal(created.status, 200, await created.clone().text());
    }
    await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
    await tab.waitForFunction(() => document.querySelectorAll("[data-prospect-id]").length === 5, { timeout: 30_000 });
    const emailSelect = await tab.$("xpath/.//select[option[@value='without_email']]");
    const shown = async () => tab.$$eval("[data-prospect-id] a[title]", (links) => links.map((a) => a.textContent.trim()).sort());
    await emailSelect.select("without_email");
    await tab.waitForFunction(() => document.querySelectorAll("[data-prospect-id]").length === 2);
    assert.deepEqual(await shown(), ["Sans mail 1", "Sans mail 2"]);
    await emailSelect.select("with_email");
    await tab.waitForFunction(() => document.querySelectorAll("[data-prospect-id]").length === 3);
    assert.deepEqual(await shown(), ["Brasserie des 4 écluses", "Lot bloqué", "Rubiz essai"]);
    await emailSelect.select("without_email");
    await tab.waitForFunction(() => document.querySelectorAll("[data-prospect-id]").length === 2);
    await (await tab.$("xpath/.//button[starts-with(., 'Sélectionner les prospects')]")).click();
    assert.equal(await bulkButton().then((b) => b.evaluate((e) => e.textContent.trim())), "Supprimer la sélection (2)");
    const checked = await tab.$$eval("[data-prospect-id] input[type=checkbox]", (boxes) => boxes.filter((b) => b.checked).length);
    assert.equal(checked, 2);
    await tab.screenshot({ path: path.join(shots, "filtre-sans-email.png"), fullPage: true });
    step("filtre Sans e-mail", "2 prospects sans e-mail affichés et sélectionnés ; Avec e-mail en affiche 3");

    await tab.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await new Promise((r) => setTimeout(r, 300));
    // Les lignes seules : la page de test ne charge pas la CSS globale de l’Admin (box-sizing des champs).
    const overflow = await tab.$$eval("[data-prospect-id], [data-prospect-id] a, [data-prospect-id] button", (els) => els.some((e) => e.getBoundingClientRect().right > window.innerWidth));
    await tab.screenshot({ path: path.join(shots, "suppression-mobile.png"), fullPage: true });
    assert.equal(overflow, false);
    step("mobile 390 px", "Voir et Supprimer restent dans l’écran");
  } finally {
    await browser.close();
    page.close();
  }
} finally {
  server.kill();
}
