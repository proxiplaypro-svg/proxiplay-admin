// Interface « Campagnes & liens » rendue dans Chrome (mobile 390 px et
// ordinateur 1280 px) : tableau, copie du lien, QR seulement pour les QR,
// panneau Prospection distinct des ouvertures.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";

const campaigns = [
  {
    id: "bus_dunkerque", name: "Bus Dunkerque", slug: "bus", publicUrl: "https://proxiplay.fr/bus",
    destinationUrl: "https://onelink.to/jx4ee7", status: "active", channel: "bus", kind: "qr", prospectionCampaign: null,
    launchAt: null, createdAt: "2026-11-11T09:00:00.000Z", updatedAt: null, updatedBy: "", opensTotal: 1234,
  },
  {
    id: "prospection_2026_12", name: "Prospection commerçants – décembre 2026", slug: "prospection-dec26",
    publicUrl: "https://proxiplay.fr/c/prospection-dec26", destinationUrl: "https://www.proxiplay.fr/solution-commercants/",
    status: "draft", channel: "email", kind: "link", prospectionCampaign: "Prospection décembre 2026",
    launchAt: null, createdAt: "2026-12-08T10:00:00.000Z", updatedAt: null, updatedBy: "", opensTotal: null,
  },
];

const prospection = { name: "Prospection décembre 2026", batches: 2, emailsSent: 5, prospectsContacted: 4, replies: 3, conversions: 2, truncated: false };

async function render(width, run) {
  const executablePath = process.env.CHROME_PATH || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/chromium"].find(existsSync);
  assert.ok(executablePath, "Chrome introuvable (CHROME_PATH)");
  const entry = `import React from'react';import{createRoot}from'react-dom/client';
import{CampaignTable}from'./components/admin/qr/CampaignTable';import{ProspectionPanel}from'./components/admin/qr/ProspectionPanel';
createRoot(document.getElementById('root')).render(<div style={{maxWidth:'100%'}}>
<CampaignTable campaigns={${JSON.stringify(campaigns)}} loading={false}/>
<ProspectionPanel name="Prospection décembre 2026" stats={${JSON.stringify(prospection)}}/>
<div id="empty"><ProspectionPanel name={null} stats={null}/></div>
<div id="unused"><ProspectionPanel name="Jamais utilisée" stats={${JSON.stringify({ ...prospection, name: "Jamais utilisée", batches: 0, emailsSent: 0, prospectsContacted: 0, replies: 0, conversions: 0 })}}/></div>
</div>);`;
  const bundle = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" }, bundle: true, write: false, jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"',},
    alias: { "@": process.cwd() },
  });
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div id="root"></div><script>window.process={env:{NODE_ENV:"production"}};</script><script>${bundle.outputFiles[0].text}</script></body>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
    await browser.defaultBrowserContext().overridePermissions(origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
    const page = await browser.newPage();
    await page.setViewport({ width, height: 900 });
    await page.goto(origin);
    await page.waitForSelector("[data-testid=campaign-row]");
    await run(page);
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

for (const width of [390, 1280]) {
  test(`tableau (${width} px) : colonnes, type, URL, statut, date, ouvertures ; la page ne déborde pas`, async () => {
    await render(width, async (page) => {
      const headers = await page.$$eval("[data-testid=campaign-table] th", (cells) => cells.map((cell) => cell.textContent.trim()));
      assert.deepEqual(headers, ["Campagne", "Type", "Canal", "URL publique", "Destination", "Statut", "Créée le", "Ouvertures"]);
      const rows = await page.$$eval("[data-testid=campaign-row]", (trs) => trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent.replace(/\s+/g, " ").trim())));
      assert.equal(rows.length, 2);
      assert.match(rows[0][0], /Bus Dunkerque/);
      assert.match(rows[0][1], /^QR code/);
      assert.match(rows[0][1], /QR code \(PNG\)/);
      assert.equal(rows[0][2], "Bus");
      assert.match(rows[0][3], /https:\/\/proxiplay\.fr\/bus/);
      assert.equal(rows[0][5], "Active");
      assert.equal(rows[0][6], "11/11/2026");
      assert.equal(rows[0][7].replace(/\s/g, ""), "1234");
      assert.match(rows[1][0], /Prospection : Prospection décembre 2026/);
      assert.equal(rows[1][1], "Lien cliquable", "pas de QR pour un lien");
      assert.equal(rows[1][2], "E-mail");
      assert.match(rows[1][3], /https:\/\/proxiplay\.fr\/c\/prospection-dec26/);
      assert.equal(rows[1][5], "À préparer");
      assert.equal(rows[1][7], "—", "total illisible : jamais affiché comme 0");
      const qrLinks = await page.$$eval("[data-testid=campaign-kind] a", (links) => links.map((link) => link.getAttribute("href")));
      assert.deepEqual(qrLinks, ["/admin/qr-campaigns/bus_dunkerque#qr-code"]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "pas de débordement de la page");
      const text = await page.evaluate(() => document.body.textContent);
      assert.doesNotMatch(text, /visiteurs uniques :|visiteurs\b(?! uniques)/i);
    });
  });
}

test("copier le lien : l'URL publique exacte va dans le presse-papiers, retour « Copié »", async () => {
  await render(390, async (page) => {
    const buttons = await page.$$("[data-testid=campaign-row] [data-testid=copy-link]");
    assert.equal(buttons.length, 2);
    await buttons[1].click();
    await page.waitForFunction(() => document.querySelectorAll("[data-testid=copy-link]")[1].textContent.includes("Copié"));
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "https://proxiplay.fr/c/prospection-dec26");
  });
});

test("panneau Prospection : quatre indicateurs distincts des ouvertures, cas sans rattachement et sans envoi", async () => {
  await render(1280, async (page) => {
    const panels = await page.$$eval("[data-testid=prospection-panel]", (nodes) => nodes.map((node) => node.textContent.replace(/\s+/g, " ")));
    assert.equal(panels.length, 3);
    for (const expected of ["E-mails envoyés5", "Prospects contactés4", "Réponses3", "Conversions2", "un clic n’est jamais attribué à un commerçant", "2 lots d’envoi"]) {
      assert.ok(panels[0].includes(expected), expected);
    }
    assert.doesNotMatch(panels[0], /Ouvertures/);
    assert.match(panels[1], /Aucune campagne de prospection rattachée/);
    assert.match(panels[2], /Aucun envoi groupé ne porte encore ce nom/);
  });
});

test("pages : libellés « Campagnes & liens », QR code seulement pour le type QR, panneau Prospection sur la fiche", () => {
  const list = readFileSync("app/admin/qr-campaigns/page.tsx", "utf8");
  const detail = readFileSync("app/admin/qr-campaigns/[id]/page.tsx", "utf8");
  assert.match(list, /Campagnes &amp; liens/);
  assert.match(list, /QR_CAMPAIGN_KINDS\.map/);
  assert.match(list, /aria-label="Campagne de prospection"/);
  assert.match(detail, /← Campagnes &amp; liens/);
  assert.match(detail, /campaign\.kind !== "qr" \? \(/);
  assert.match(detail, /if \(!campaign\?\.publicUrl \|\| campaign\.kind !== "qr"\)/);
  assert.match(detail, /<ProspectionPanel /);
  assert.match(detail, /<CopyLinkButton value=\{campaign\.publicUrl\} \/>/);
  // Le QR encode toujours l'URL publique, jamais la destination.
  assert.match(detail, /QRCode\.toDataURL\(campaign\.publicUrl/);
});
