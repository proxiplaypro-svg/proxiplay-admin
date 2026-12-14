// Page « Jeu de parrainage » rendue dans Chrome avec un Firestore et une API
// simulés dans la page : aucun service Firebase n'est contacté.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";

const stubs = {
  "firebase/firestore": `export class Timestamp{constructor(ms){this.ms=ms}toDate(){return new Date(this.ms)}}
export class DocumentReference{}
export const collection=(_db,...path)=>path.join('/');export const documentId=()=>'id';export const query=(path)=>path;export const where=()=>null;
export const getDocs=async()=>({docs:[]});
export function onSnapshot(_path,next){window.emit=()=>next({docs:window.games.map(g=>({id:g.id,data:()=>({...g,start_date:new Timestamp(g.start),end_date:new Timestamp(g.end)})}))});window.emit();return()=>{}}`,
  "firebase/functions": "export const getFunctions=()=>({});export const httpsCallable=()=>async()=>({data:{}});",
  "firebase/storage": "export const getDownloadURL=()=>{};export const ref=()=>{};export const uploadBytes=()=>{};",
  "@/lib/firebase/client-app": "export const db={},firebaseApp={},storage={};",
  "@/lib/firebase/auth": "export const auth={currentUser:{getIdToken:async()=>'jeton'}};",
  "next/link": "import React from'react';export default function Link(p){return React.createElement('a',p)}",
};

const day = 24 * 3600 * 1000;
const past = { start: Date.now() - 40 * day, end: Date.now() - 10 * day, ticket_count: 48 };
const drawn = { ...past, status: "ended", draw_status: "completed", winner_uid: "u1", winner_ticket_count: 5, total_ticket_count: 48 };

async function render(games, run) {
  const executablePath = process.env.CHROME_PATH || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
  assert.ok(executablePath, "Chrome introuvable (CHROME_PATH)");
  const entry = `window.games=${JSON.stringify(games)};window.calls=[];window.confirms=[];window.answer=true;window.refuse=null;
window.confirm=m=>{window.confirms.push(m);return window.answer};
window.fetch=async(url,o)=>{const body=JSON.parse(o.body);window.calls.push({url,method:o.method,body});
if(window.refuse)return{ok:false,json:async()=>({error:window.refuse})};
const g=window.games.find(g=>url.endsWith('/'+g.id));Object.assign(g,body);window.emit();return{ok:true,json:async()=>({ok:true})}};
import React from'react';import{createRoot}from'react-dom/client';import Page from'./app/admin/parrainage/jeu/page';
createRoot(document.getElementById('root')).render(<Page/>);`;
  const bundle = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "stubs", setup(builder) {
      builder.onResolve({ filter: /.*/ }, (args) => Object.hasOwn(stubs, args.path) ? { path: args.path, namespace: "stub" } : undefined);
      builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path], loader: "js", resolveDir: process.cwd() }));
    } }],
  });
  const server = createServer((_req, res) => { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(`<div id="root"></div><script>${bundle.outputFiles[0].text}</script>`); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForSelector("tbody tr");
    const buttons = (title) => page.evaluate((title) => {
      const row = [...document.querySelectorAll("tbody tr")].find((r) => r.textContent.includes(title));
      return { text: row.textContent, buttons: Object.fromEntries([...row.querySelectorAll("button")].map((b) => [b.textContent.trim(), !b.disabled])) };
    }, title);
    const click = (title, label) => page.evaluate((title, label) => {
      const row = [...document.querySelectorAll("tbody tr")].find((r) => r.textContent.includes(title));
      [...row.querySelectorAll("button")].find((b) => b.textContent.trim() === label).click();
    }, title, label);
    await run({ page, buttons, click });
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("masquer puis réafficher un jeu tiré", async () => {
  await render([{ id: "g1", title: "Grand Morien", ...drawn }], async ({ page, buttons, click }) => {
    let row = await buttons("Grand Morien");
    assert.equal(row.buttons["Masquer de l'accueil"], true);
    assert.ok(!("Réafficher" in row.buttons));

    await click("Grand Morien", "Masquer de l'accueil");
    await page.waitForFunction(() => document.body.textContent.includes("Terminé · masqué"));
    assert.deepEqual(await page.evaluate(() => window.calls), [
      { url: "/api/admin/referral-games/g1", method: "PATCH", body: { status: "ended_hidden" } },
    ]);
    assert.match(await page.evaluate(() => window.confirms[0]), /conservés[\s\S]*réafficher à tout moment/);
    row = await buttons("Grand Morien");
    assert.equal(row.buttons["Réafficher"], true);
    assert.match(row.text, /Gagnant : 5\/48 tickets/);
    // La réparation écrit « ended » : elle réafficherait le jeu.
    for (const label of ["Reparer le jeu", "Masquer de l'accueil", "Activer maintenant", "Tirer le gagnant"]) assert.ok(!(label in row.buttons), label);
    await page.waitForFunction(() => document.body.textContent.includes("est masqué de l'accueil"));
    if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT, fullPage: true });

    await click("Grand Morien", "Réafficher");
    await page.waitForFunction(() => document.body.textContent.includes("de nouveau visible"));
    assert.deepEqual(await page.evaluate(() => window.calls[1].body), { status: "ended" });
    row = await buttons("Grand Morien");
    assert.equal(row.buttons["Masquer de l'accueil"], true);
    assert.ok(!row.text.includes("masqué"));
  });
});

test("masquage indisponible avant la fin du tirage", async () => {
  await render([
    { id: "a", title: "Jeu actif", ...past, end: Date.now() + day, status: "active" },
    { id: "b", title: "Brouillon prêt", ...past, status: "draft" },
    { id: "c", title: "Jeu suspendu", ...past, status: "suspended" },
    { id: "d", title: "Tirage en attente", ...past, status: "ended" },
    { id: "e", title: "Sans participant", ...past, status: "ended", draw_status: "no_eligible_entries" },
  ], async ({ buttons }) => {
    for (const title of ["Jeu actif", "Brouillon prêt", "Jeu suspendu"]) assert.ok(!("Masquer de l'accueil" in (await buttons(title)).buttons), title);
    for (const title of ["Tirage en attente", "Sans participant"]) assert.equal((await buttons(title)).buttons["Masquer de l'accueil"], false, title);
  });
});

test("annulation : aucun appel ; refus de l'API : message et statut inchangé", async () => {
  await render([{ id: "g1", title: "Grand Morien", ...drawn }], async ({ page, buttons, click }) => {
    await page.evaluate(() => { window.answer = false; });
    await click("Grand Morien", "Masquer de l'accueil");
    assert.equal(await page.evaluate(() => window.calls.length), 0);
    await page.evaluate(() => { window.answer = true; window.refuse = "Refus simulé."; });
    await click("Grand Morien", "Masquer de l'accueil");
    await page.waitForFunction(() => document.body.textContent.includes("Refus simulé."));
    const row = await buttons("Grand Morien");
    assert.ok(!row.text.includes("masqué"));
    assert.equal(await page.evaluate(() => document.body.textContent.includes("est masqué de l'accueil")), false);
  });
});
