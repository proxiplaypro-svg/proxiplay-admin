// Envoi groupé : le « Nom de campagne » facultatif est transmis au lot
// (campaignName, déjà accepté par la fonction prospectEmail) seulement s'il
// est rempli. Rendu dans Chrome, appels de la fonction simulés.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";

async function prepareWith(campaignName) {
  const requests = [];
  const fixture = `import React from 'react';import {createRoot} from 'react-dom/client';import {ProspectBulkEmail} from './components/admin/prospection/ProspectBulkEmail';
    window.fixtureCall=async input=>(await fetch('/mock',{method:'POST',body:JSON.stringify(input)})).json();
    createRoot(document.getElementById('root')).render(<ProspectBulkEmail ids={['one','two']} emailCount={2} disabled={false}/>);`;
  const output = await build({ stdin: { contents: fixture, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, jsx: "automatic", outfile: "fixture.js", plugins: [{ name: "mock", setup(b) {
    b.onResolve({ filter: /prospection\/emailClient$/ }, () => ({ path: "email", namespace: "mock" }));
    b.onResolve({ filter: /prospection\/list$/ }, () => ({ path: "list", namespace: "mock" }));
    b.onLoad({ filter: /.*/, namespace: "mock" }, (a) => ({ contents: a.path === "list" ? "export const notifyProspectsChanged=()=>{}" : "export const emailRequest=input=>window.fixtureCall(input)", loader: "js", resolveDir: process.cwd() }));
  } }] });
  const js = output.outputFiles.find((f) => f.path.endsWith(".js")).text;
  const css = output.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
  const server = createServer(async (req, res) => {
    if (req.url === "/mock") {
      let raw = ""; for await (const chunk of req) raw += chunk;
      const input = JSON.parse(raw); requests.push(input);
      const reply = input.action === "batch_template" ? { subject: "Objet modèle", body: "Message modèle" }
        : { batch: { id: input.batchId, confirmed: false, identity: { from: "ProxiPlay <no-reply@proxiplay.fr>", replyTo: "contact@proxiplay.fr" }, items: [] } };
      res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(reply)); return;
    }
    res.setHeader("Content-Type", req.url === "/fixture.js" ? "text/javascript" : "text/html; charset=utf-8");
    res.end(req.url === "/fixture.js" ? js : `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style><div id="root"></div><script src="/fixture.js"></script>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    const executablePath = process.env.CHROME_PATH || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
    browser = await puppeteer.launch({ executablePath, headless: true });
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(() => [...document.querySelectorAll("input")].some((input) => input.value === "Objet modèle"));
    const field = await page.evaluateHandle(() => [...document.querySelectorAll("label")].find((label) => label.textContent.startsWith("Nom de campagne"))?.querySelector("input"));
    assert.ok(await field.evaluate((input) => Boolean(input)), "champ « Nom de campagne » présent");
    assert.equal(await field.evaluate((input) => input.maxLength), 120);
    if (campaignName) await field.type(campaignName);
    await page.evaluate(() => [...document.querySelectorAll("button")].find((button) => button.textContent.startsWith("Prévisualiser")).click());
    await page.waitForFunction(() => document.body.textContent.includes("Prévisualisation avant envoi"));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    return requests.find((request) => request.action === "batch_prepare");
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("envoi groupé : le nom de campagne saisi est transmis au lot (espaces retirés)", async () => {
  const prepared = await prepareWith("  Prospection décembre 2026 ");
  assert.equal(prepared.campaignName, "Prospection décembre 2026");
  assert.deepEqual(prepared.ids, ["one", "two"]);
  assert.equal(prepared.subject, "Objet modèle");
});

test("envoi groupé : sans nom de campagne, la requête est identique à avant (aucun champ ajouté)", async () => {
  const prepared = await prepareWith("");
  assert.equal("campaignName" in prepared, false);
  assert.deepEqual(Object.keys(prepared).sort(), ["action", "batchId", "body", "ids", "personalized", "subject"]);
});
