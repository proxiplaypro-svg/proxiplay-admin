import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";

// Firestore et la callable sont remplaces par des faux dans la page : aucun
// service Firebase n'est contacte. Le faux Firestore n'expose AUCUNE
// fonction d'ecriture : si le panneau en importait une, le bundle echouerait.
const firestoreStub = `
const ts = iso => ({ toDate: () => new Date(iso) });
export const doc = (_db, ...path) => path.join('/');
export const collection = (_db, ...path) => path.join('/');
export const orderBy = () => null; export const limit = () => null;
export const query = path => path;
export function onSnapshot(path, next) { window.listeners.push(next); next({ data: () => window.hydrate(window.config) }); return () => {}; }
export async function getDocs(path) { window.reads.push(path); return { docs: window.historyDocs.map(h => ({ data: () => window.hydrate(h) })) }; }
export async function getDoc(path) { window.reads.push(path); return { data: () => window.users[path] }; }
window.hydrate = value => value && JSON.parse(JSON.stringify(value), (k, v) => (k === 'effective_at' || k === 'updated_at') && typeof v === 'string' ? ts(v) : v);
window.publishSnapshot = config => { window.config = config; for (const next of window.listeners) next({ data: () => window.hydrate(config) }); };`;
const functionsStub = `export const httpsCallable = (_client, name) => async payload => {
  window.calls.push({ name, payload });
  const response = window.respond(payload);
  if (response.error) throw response.error;
  return { data: response };
};`;

const v1 = {
  version: 1, format: "plain_v1", title: "Conditions du programme de parrainage commerçant",
  text: "Le programme est ouvert aux joueurs et aux commerçants disposant d'un compte ProxiPlay.\n\nConditions :\n\n- Nouveau client ProxiPlay.\n- Parrainé une seule fois.",
  effective_at: "2026-11-20T10:30:00Z", updated_at: "2026-11-20T10:30:00Z",
};
const history = [{ ...v1, published_by: "users/admin1", reason: "Conditions validées le 10/11/2026", previous_version: null }];

async function render(state, run) {
  const executablePath = process.env.CHROME_PATH || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
  assert.ok(executablePath);
  const entry = `window.listeners=[];window.calls=[];window.reads=[];
window.config=${JSON.stringify(state.config)};window.historyDocs=${JSON.stringify(state.history)};window.users=${JSON.stringify(state.users || {})};
window.respond=${state.respond};
import React from'react';import{createRoot}from'react-dom/client';import{MerchantReferralConditionsPanel}from'./components/admin/MerchantReferralConditionsPanel';
createRoot(document.getElementById('root')).render(<MerchantReferralConditionsPanel/>);`;
  const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, jsx: "automatic",
    plugins: [{ name: "isolated-firebase", setup(builder) {
      const stubs = { "firebase/firestore": firestoreStub, "firebase/functions": functionsStub,
        "@/lib/firebase/client-app": "export const db={}", "@/lib/firebase/functions": "export const canonicalFunctionsClient={}" };
      builder.onResolve({ filter: /.*/ }, args => Object.hasOwn(stubs, args.path) ? { path: args.path, namespace: "stub" } : undefined);
      builder.onLoad({ filter: /.*/, namespace: "stub" }, args => ({ contents: stubs[args.path], loader: "js" }));
    } }] });
  const server = createServer((_req, res) => { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(`<div id="root"></div><script>${bundle.outputFiles[0].text}</script>`); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
    const page = await browser.newPage(); page.setDefaultTimeout(10000);
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const click = async text => { assert.ok(await page.evaluate(text => { const b = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === text); if (!b || b.disabled) return false; b.click(); return true; }, text), text); };
    const isDisabled = text => page.evaluate(text => [...document.querySelectorAll("button")].find(b => b.textContent.trim() === text)?.disabled ?? null, text);
    const type = async (selector, value) => page.evaluate((selector, value) => {
      const field = document.querySelector(selector);
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set;
      setter.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true }));
    }, selector, value);
    const text = () => page.evaluate(() => document.getElementById("root").textContent);
    const waitText = value => page.waitForFunction(value => document.getElementById("root").textContent.includes(value), {}, value);
    await run({ page, click, isDisabled, type, text, waitText });
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
}

const okResponder = `payload => payload.dryRun ? { status: "preview", version: payload.expectedVersion + 1, title: payload.title, blocks: [] } : { status: "published", version: payload.expectedVersion + 1 }`;

test("version publiée, date d'entrée en vigueur et historique en lecture seule", async () => {
  await render({ config: { enabled: false, conditions: v1 }, history, users: { "users/admin1": { email: "admin@proxiplay.test" } }, respond: okResponder },
    async ({ text, waitText, page }) => {
      // Heure de Paris ; Intl separe date et heure par une espace insecable.
      await waitText("Version 1 · en vigueur depuis le 20/11/2026");
      assert.match(await text(), /20\/11\/2026\s11:30/u);
      await waitText("admin@proxiplay.test");
      const body = await text();
      assert.match(body, /Conditions du programme de parrainage commerçant/);
      assert.match(body, /Nouveau client ProxiPlay\./);
      assert.match(body, /Conditions validées le 10\/11\/2026/);
      // Aperçu : la liste est rendue en puces, comme dans l'app.
      assert.equal(await page.evaluate(() => document.querySelectorAll("[data-testid=conditions-preview] li").length >= 2), true);
      assert.deepEqual(await page.evaluate(() => window.calls), []);
    });
});

test("modifier, prévisualiser, motif obligatoire, confirmation puis publication par la callable", async () => {
  await render({ config: { enabled: true, conditions: v1 }, history, respond: okResponder },
    async ({ page, click, type, text, waitText }) => {
      await waitText("Version 1 · en vigueur");
      await click("Modifier les conditions");
      await type("textarea[rows='18']", `${v1.text}\n- Pas de parrainage de soi-même.`);
      await waitText("Pas de parrainage de soi-même.");
      assert.match(await text(), /Version 2 · en vigueur dès la publication/);

      // Sans motif : refus local, aucun appel.
      await click("Publier une nouvelle version");
      await waitText("Motif obligatoire");
      assert.deepEqual(await page.evaluate(() => window.calls), []);

      await type("textarea[rows='2']", "Ajout de l'interdiction du parrainage de soi-même");
      await click("Publier une nouvelle version");
      await waitText("Publier la version 2 ?");
      assert.match(await text(), /immédiatement applicable/);
      await click("Confirmer la publication");
      await waitText("Version 2 publiée");

      const calls = await page.evaluate(() => window.calls);
      assert.equal(calls.length, 2);
      assert.ok(calls.every(call => call.name === "adminPublishMerchantReferralConditions"));
      assert.equal(calls[0].payload.dryRun, true);
      assert.equal(calls[1].payload.dryRun, undefined);
      for (const call of calls) {
        assert.equal(call.payload.expectedVersion, 1);
        assert.equal(call.payload.title, v1.title);
        assert.match(call.payload.text, /Pas de parrainage de soi-même\./);
        assert.equal(call.payload.reason, "Ajout de l'interdiction du parrainage de soi-même");
        assert.equal("enabled" in call.payload, false);
      }
    });
});

test("annuler la confirmation : rien n'est publié", async () => {
  await render({ config: { enabled: false, conditions: v1 }, history, respond: okResponder },
    async ({ page, click, type, waitText }) => {
      await waitText("Version 1 · en vigueur");
      await click("Modifier les conditions");
      await type("input", "Conditions du programme (mise à jour)");
      await type("textarea[rows='2']", "Nouveau titre demandé");
      await click("Publier une nouvelle version");
      await waitText("Publier la version 2 ?");
      await click("Annuler");
      const calls = await page.evaluate(() => window.calls);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].payload.dryRun, true);
    });
});

test("conflit : un autre administrateur publie pendant la modification", async () => {
  await render({ config: { enabled: true, conditions: v1 }, history, respond: okResponder },
    async ({ page, click, type, isDisabled, waitText }) => {
      await waitText("Version 1 · en vigueur");
      await click("Modifier les conditions");
      await type("textarea[rows='2']", "Motif de ma modification");
      await page.evaluate(v1 => window.publishSnapshot({ enabled: true, conditions: { ...v1, version: 2, text: v1.text + "\n\nAutre." } }), v1);
      await waitText("Un autre administrateur a publié la version 2");
      assert.equal(await isDisabled("Publier une nouvelle version"), true);
      assert.deepEqual(await page.evaluate(() => window.calls), []);
      await click("Recharger la version publiée");
      await waitText("Version 3 · en vigueur dès la publication");
      assert.equal(await isDisabled("Publier une nouvelle version"), false);
    });
});

test("refus du serveur (version modifiée) : message clair, rien de publié", async () => {
  const conflictResponder = `payload => ({ error: Object.assign(new Error("Les conditions ont ete modifiees"), { code: "functions/aborted" }) })`;
  await render({ config: { enabled: true, conditions: v1 }, history, respond: conflictResponder },
    async ({ page, click, type, waitText, text }) => {
      await waitText("Version 1 · en vigueur");
      await click("Modifier les conditions");
      await type("input", "Conditions modifiées");
      await type("textarea[rows='2']", "Motif valable ici");
      await click("Publier une nouvelle version");
      await waitText("Rechargez les conditions avant de publier");
      assert.doesNotMatch(await text(), /Publier la version/);
      assert.equal((await page.evaluate(() => window.calls)).length, 1);
    });
});

test("aucune version publiée : l'administrateur est prévenu", async () => {
  await render({ config: { enabled: false }, history: [], respond: okResponder },
    async ({ waitText, text }) => {
      await waitText("Aucune version publiée : l'app affiche le texte intégré");
      assert.match(await text(), /Historique des versions/);
    });
});
