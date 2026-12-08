#!/usr/bin/env node
// Parcours LOCAL complet d'un lien de prospection, avec le vrai serveur Next
// (`next start`, apres `next build`) et les emulateurs Auth et Firestore.
// Aucun service reel n'est contacte, aucun e-mail n'est envoye.
//   firebase --config firebase.emulator.json emulators:exec --project demo-admin-qr-campaigns \
//     --only firestore,auth "node scripts/campagnes-liens-local-parcours.mjs <dossier-captures>"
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
const shots = process.argv[2] || "captures";
mkdirSync(shots, { recursive: true });
const port = 3197;
const base = `http://127.0.0.1:${port}`;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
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
    try { await fetch(`${base}/api/admin/qr-campaigns`); break; } catch { if (i > 120) throw new Error(serverLog); await new Promise((r) => setTimeout(r, 500)); }
  }
  const signUp = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "proxiplay.pro@gmail.com", password: "test-password", returnSecureToken: true }),
  }).then((r) => r.json());
  const auth = { authorization: `Bearer ${signUp.idToken}`, "content-type": "application/json" };
  const api = (url, method = "GET", body) => fetch(`${base}${url}`, { method, headers: auth, body: body ? JSON.stringify(body) : undefined });

  // 0. Avant creation : le lien n'est pas operationnel (accueil du site, rien compte).
  const before = await fetch(`${base}/api/public/qr/prospection-dec26`, { redirect: "manual", headers: { "user-agent": IPHONE, "x-forwarded-for": "10.9.0.1" } });
  assert.equal(before.status, 302);
  step("avant création, le lien mène à", before.headers.get("location"));

  // 1. Creation (a preparer), comme dans l'Admin.
  const created = await api("/api/admin/qr-campaigns", "POST", {
    id: "prospection_2026_12", name: "Prospection commerçants – décembre 2026", slug: "prospection-dec26",
    destinationUrl: "https://www.proxiplay.fr/solution-commercants/", channel: "email", kind: "link",
    prospectionCampaign: "Prospection décembre 2026",
  });
  assert.equal(created.status, 201, await created.clone().text());
  const campaign = (await created.json()).campaign;
  assert.equal(campaign.publicUrl, "https://proxiplay.fr/c/prospection-dec26");
  step("campagne créée", `${campaign.publicUrl} (${campaign.status})`);

  // 2. A preparer : redirige deja vers la destination, compte « hors periode ».
  await new Promise((r) => setTimeout(r, 61_000)); // cache des destinations du serveur (60 s)
  const draft = await fetch(`${base}/api/public/qr/prospection-dec26`, { redirect: "manual", headers: { "user-agent": IPHONE, "x-forwarded-for": "10.9.0.2" } });
  step("à préparer, le lien mène à", draft.headers.get("location"));

  // 3. Activation, puis ouvertures depuis un iPhone, un Android, un robot, une rafale.
  assert.equal((await api("/api/admin/qr-campaigns/prospection_2026_12", "PATCH", { status: "active" })).status, 200);
  await new Promise((r) => setTimeout(r, 61_000));
  const opened = [];
  for (const [ua, ip] of [[IPHONE, "10.9.1.1"], ["Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36", "10.9.1.2"],
    [IPHONE, "10.9.1.2"], [IPHONE, "10.9.1.2"], ["Mimecast/1.0 URL Protect", "10.9.1.3"], ["WhatsApp/2.23.20.0", "10.9.1.4"]]) {
    const started = Date.now();
    const response = await fetch(`${base}/api/public/qr/prospection-dec26`, { redirect: "manual", headers: { "user-agent": ua, "x-forwarded-for": ip } });
    opened.push({ status: response.status, location: response.headers.get("location"), cookie: response.headers.get("set-cookie"), ms: Date.now() - started });
  }
  for (const item of opened) {
    assert.equal(item.status, 302);
    assert.equal(item.location, "https://www.proxiplay.fr/solution-commercants/");
    assert.equal(item.cookie, null);
  }
  step("active : 6 requêtes, toutes en 302 vers", `${opened[0].location} (sans cookie, ${Math.max(...opened.map((o) => o.ms))} ms au plus)`);
  await new Promise((r) => setTimeout(r, 1500)); // comptage apres la reponse (after())

  // 4. Comptage et affichage.
  const list = await (await api("/api/admin/qr-campaigns")).json();
  const row = list.campaigns.find((c) => c.id === "prospection_2026_12");
  const day = new Date().toISOString().slice(0, 10);
  const stats = (await (await api(`/api/admin/qr-campaigns/prospection_2026_12/stats?from=${day}&to=${day}`)).json()).stats;
  step("ouvertures comptées (tableau)", String(row.opensTotal));
  step("détail", `iPhone ${stats.devices.ios}, Android ${stats.devices.android}, écartés ${stats.totals.excluded_automated}, hors période ${stats.totals.outside_campaign}`);
  assert.equal(row.opensTotal, 3, "iPhone + Android + iPhone d'une autre origine ; rafale, Mimecast et WhatsApp exclus");
  const prospection = (await (await api("/api/admin/qr-campaigns/prospection_2026_12/prospection")).json()).prospection;
  step("panneau Prospection (aucun lot de ce nom dans l'émulateur)", JSON.stringify(prospection));

  // 5. Rendu mobile et ordinateur des composants avec les vraies reponses de l'API,
  //    dans la meme enveloppe que app/admin/layout.tsx (texte fonce).
  const entry = `import React from'react';import{createRoot}from'react-dom/client';
import{CampaignTable}from'./components/admin/qr/CampaignTable';import{ProspectionPanel}from'./components/admin/qr/ProspectionPanel';import{QrStatsPanel}from'./components/admin/qr/QrStatsPanel';
createRoot(document.getElementById('root')).render(<div className="min-h-screen bg-[#F7F7F5] text-[#1A1A1A]" style={{padding:12,display:'grid',gap:16}}>
<h1 style={{fontSize:22,margin:0}}>Campagnes &amp; liens</h1>
<CampaignTable campaigns={${JSON.stringify(list.campaigns)}} loading={false}/>
<ProspectionPanel name={${JSON.stringify(row.prospectionCampaign)}} stats={${JSON.stringify(prospection)}}/>
<QrStatsPanel stats={${JSON.stringify(stats)}}/></div>);`;
  const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, jsx: "automatic", alias: { "@": process.cwd() }, define: { "process.env.NODE_ENV": '"production"' } });
  const css = await build({ entryPoints: ["app/globals.css"], bundle: true, write: false, external: ["*"] }).then((r) => r.outputFiles[0].text).catch(() => "");
  const page = createServer((_req, res) => { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><script src="https://cdn.tailwindcss.com"></script><style>${css}</style><body style="margin:0;font-family:system-ui"><div id="root"></div><script>window.process={env:{NODE_ENV:"production"}};</script><script>${bundle.outputFiles[0].text}</script></body>`); });
  await new Promise((r) => page.listen(0, "127.0.0.1", r));
  const executablePath = process.env.CHROME_PATH || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
  const browser = await puppeteer.launch({ executablePath, headless: true });
  try {
    for (const [name, width] of [["mobile-390", 390], ["ordinateur-1280", 1280]]) {
      const tab = await browser.newPage();
      await tab.setViewport({ width, height: 900, deviceScaleFactor: 1 });
      await tab.goto(`http://127.0.0.1:${page.address().port}`, { waitUntil: "networkidle0" });
      await tab.waitForSelector("[data-testid=campaign-row]");
      const overflow = await tab.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      const file = path.join(shots, `campagnes-liens-${name}.png`);
      await tab.screenshot({ path: file, fullPage: true });
      step(`capture ${width} px`, `${file} (débordement de page : ${overflow ? "OUI" : "non"})`);
      assert.equal(overflow, false);
    }
  } finally {
    await browser.close();
    page.close();
  }
  console.log("OK : parcours local complet vérifié.");
} finally {
  server.kill();
}
