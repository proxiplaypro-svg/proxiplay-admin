import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";

// Isolated browser test of the post-creation panel shared by
// /admin/games/new-scratch and /admin/games/new (NewGameForm). Firebase,
// the game queries, the QR callable and the generation callable are stubbed.
const stubs = {
  gamesQueries: `
    export async function getGameMerchantOptions(){return {merchants:[{id:'shop-1',name:'Boutique test',email:'shop@example.test',hasMerchantOwner:true,ownerInvalid:false}],gameCollection:'games',merchantCollection:'enseignes'}}
    export function getGamesQueryErrorMessage(error){return error&&error.message?error.message:String(error)}
    export async function createGame(input){window.created.push(input);return {game:{id:'game-'+window.created.length}}}
    export async function updateGameStatus(input){window.activations.push(input)}`,
  instantWinners: `
    export function generateInstantWinnersForGame(gameId){window.generations.push(gameId);return new Promise((resolve,reject)=>{window.finishGeneration=(outcome)=>outcome==='incoherent'?resolve({ok:true,createdCount:2,existingCount:0,desiredCount:3}):outcome?resolve({ok:true,createdCount:3,existingCount:0,desiredCount:3}):reject(new Error('internal'))})}`,
  gameQrClient: "export async function issueGameQr(gameId){window.qrIssued.push(gameId)}",
  "client-app": "export const db={}",
  "firebase/firestore": "export const doc=()=>({});export const Timestamp={fromDate:(date)=>date};export async function updateDoc(){}",
  "next/navigation": "export const useRouter=()=>({replace:(path)=>{window.destination=path},push:(path)=>{window.destination=path}})",
  "next/link": "import React from 'react';export default function Link({children,...props}){return React.createElement('a',props,children)}",
};
const boot = "window.created=[];window.activations=[];window.generations=[];window.qrIssued=[];";

async function withPage(pagePath, run) {
  const executablePath = process.env.CHROME_PATH || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
  assert.ok(executablePath, "Chrome introuvable (CHROME_PATH)");
  const bundle = await build({
    stdin: {
      contents: `${boot}import React from 'react';import {createRoot} from 'react-dom/client';import Page from './${pagePath}';createRoot(document.getElementById('root')).render(<Page/>);`,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"development"' },
    plugins: [{
      name: "isolated-new-game",
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, (args) => {
          const key = Object.hasOwn(stubs, args.path) ? args.path : Object.keys(stubs).find((name) => args.path.endsWith(`/${name}`));
          return key ? { path: key, namespace: "stub" } : undefined;
        });
        builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ contents: stubs[args.path], loader: "js", resolveDir: process.cwd() }));
      },
    }],
  });
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<div id="root"></div><script>${bundle.outputFiles[0].text}</script>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    page.on("dialog", (dialog) => { void dialog.dismiss(); throw new Error(`Boite de dialogue native inattendue : ${dialog.message()}`); });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const text = () => page.evaluate(() => document.body.textContent);
    const waitText = (value) => page.waitForFunction((v) => document.body.textContent.includes(v), {}, value);
    const button = (label) => page.evaluate((l) => {
      const b = [...document.querySelectorAll("button")].find((item) => item.textContent.trim() === l);
      return b ? { disabled: b.disabled } : null;
    }, label);
    const click = async (label) => {
      assert.ok(await page.evaluate((l) => {
        const b = [...document.querySelectorAll("button")].find((item) => item.textContent.trim() === l);
        if (!b || b.disabled) return false;
        b.click();
        return true;
      }, label), `bouton cliquable : ${label}`);
    };
    const createDraft = async () => {
      await page.waitForFunction(() => document.querySelector('select option[value="shop-1"]'));
      await page.evaluate(() => {
        const set = (el, value) => {
          const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
          el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
        };
        const field = (label) => [...document.querySelectorAll("label")].find((l) => l.querySelector("span")?.textContent.trim() === label).querySelector("input,select,textarea");
        set(field("Commerçant"), "shop-1");
        set(field("Titre du jeu"), "Jeu test");
        set(field("Date de début"), "2027-01-01");
        set(field("Date de fin"), "2027-01-31");
        set([...document.querySelectorAll("textarea")].filter((t) => t.placeholder !== "Description (facultatif)").at(-1), "Un panier garni");
      });
      await click("+ Ajouter un lot secondaire");
      await page.waitForSelector('input[placeholder="Nom du lot"]');
      await page.evaluate(() => {
        const set = (el, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); };
        set(document.querySelector('input[placeholder="Nom du lot"]'), "Café offert");
        set(document.querySelector('input[placeholder="Quantité"]'), "3");
      });
      await click("Créer le jeu");
      await waitText("Jeu créé en brouillon.");
    };
    await run({ page, text, waitText, button, click, createDraft });
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

for (const route of ["app/admin/games/new-scratch/page", "app/admin/games/new/page"]) {
  test(`${route} : generation reussie, le panneau reste, activation, puis generation impossible`, async () => {
    await withPage(route, async ({ page, text, waitText, button, click, createDraft }) => {
      await createDraft();
      await click("Générer les lots secondaires");
      await waitText("Génération…");
      assert.equal((await button("Activer maintenant")).disabled, true, "activation bloquee pendant la generation");
      assert.equal((await button("Créer un autre jeu")).disabled, true);

      await page.evaluate(() => window.finishGeneration(true));
      await waitText("3 lots secondaires générés.");
      assert.match(await text(), /Jeu créé en brouillon\./, "le panneau reste affiche");
      assert.equal(await page.evaluate(() => window.destination), undefined, "aucune redirection");
      assert.equal(await button("Générer les lots secondaires"), null, "pas de seconde generation apres succes");
      assert.equal((await button("Activer maintenant")).disabled, false, "activation reactivee");

      await click("Activer maintenant");
      await waitText("Jeu créé et activé.");
      assert.deepEqual(await page.evaluate(() => window.activations), [{ gameId: "game-1", collectionName: "games", status: "actif" }]);
      assert.doesNotMatch(await text(), /Activer quand même/, "pas de confirmation apres une generation reussie");
      assert.match(await text(), /Jeu activé : la génération des lots secondaires n'est plus possible depuis cette page\./);
      assert.equal(await button("Générer les lots secondaires"), null);
      assert.deepEqual(await page.evaluate(() => window.generations), ["game-1"]);
    });
  });

  test(`${route} : reponse de generation incoherente affichee comme une erreur, sans faux succes`, async () => {
    await withPage(route, async ({ page, text, waitText, button, click, createDraft }) => {
      await createDraft();
      await click("Générer les lots secondaires");
      await page.evaluate(() => window.finishGeneration("incoherent"));
      await waitText("Impossible de générer les lots secondaires. Tu peux réessayer.");
      assert.equal(await page.$eval('[role="alert"]', (el) => el.textContent), "Impossible de générer les lots secondaires. Tu peux réessayer.", "erreur dans le panneau rouge");
      assert.equal(await page.$('[role="status"]'), null, "aucun resultat de generation affiche");
      assert.doesNotMatch(await text(), /générés?\.|déjà présents?|Aucun lot secondaire à générer/);
      assert.match(await text(), /Jeu créé en brouillon\./, "le panneau reste");
      assert.equal((await button("Générer les lots secondaires")).disabled, false, "generation toujours disponible");

      await click("Activer maintenant");
      await waitText("Les lots secondaires n'ont pas été générés. Activer quand même ?");
      assert.deepEqual(await page.evaluate(() => window.activations), [], "confirmation toujours demandee");
      assert.equal(await page.evaluate(() => window.destination), undefined);
    });
  });

  test(`${route} : generation en erreur, confirmation d'activation, generation impossible apres activation, puis Creer un autre jeu`, async () => {
    await withPage(route, async ({ page, text, waitText, button, click, createDraft }) => {
      await createDraft();
      await click("Générer les lots secondaires");
      await page.evaluate(() => window.finishGeneration(false));
      await waitText("Impossible de générer les lots secondaires. Tu peux réessayer.");
      assert.match(await text(), /Jeu créé en brouillon\./, "le panneau reste apres une erreur");
      assert.equal((await button("Générer les lots secondaires")).disabled, false, "nouvel essai possible");
      assert.equal((await button("Activer maintenant")).disabled, false);

      await click("Activer maintenant");
      await waitText("Les lots secondaires n'ont pas été générés. Activer quand même ?");
      assert.deepEqual(await page.evaluate(() => window.activations), [], "rien n'est active avant confirmation");
      await click("Annuler");
      assert.doesNotMatch(await text(), /Activer quand même/);
      assert.deepEqual(await page.evaluate(() => window.activations), []);

      await click("Activer maintenant");
      await click("Activer quand même");
      await waitText("Jeu créé et activé.");
      assert.equal((await page.evaluate(() => window.activations)).length, 1);
      assert.equal(await button("Générer les lots secondaires"), null, "generation impossible une fois le jeu active");
      assert.match(await text(), /Jeu activé : la génération des lots secondaires n'est plus possible depuis cette page\./);
      assert.equal(await page.evaluate(() => window.generations.length), 1);

      await click("Créer un autre jeu");
      await waitText("Créer le jeu");
      assert.doesNotMatch(await text(), /Jeu créé/, "panneau retire");
      await createDraft();
      const fresh = await text();
      assert.doesNotMatch(fresh, /Impossible de générer|Jeu activé :|générés\.|Activer quand même/, "etat du jeu precedent efface");
      assert.equal((await button("Générer les lots secondaires")).disabled, false);
      assert.equal((await button("Activer maintenant")).disabled, false);
      assert.equal(await page.evaluate(() => window.created.length), 2);
    });
  });
}
