import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { getApps, initializeApp } from "firebase-admin/app";
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error("Les tests qr-campaigns exigent Firestore et Auth Emulator.");
}
process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS = "true";
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||= "proxi-play-odzp2e";
process.env.GCLOUD_PROJECT ||= process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
// Application Admin sur le projet des emulateurs (comme ad-campaigns-api.test.ts).
if (getApps().length === 0) initializeApp({ projectId: process.env.GCLOUD_PROJECT });

type Routes = {
  list: typeof import("./app/api/admin/qr-campaigns/route");
  item: typeof import("./app/api/admin/qr-campaigns/[id]/route");
  stats: typeof import("./app/api/admin/qr-campaigns/[id]/stats/route");
  prospection: typeof import("./app/api/admin/qr-campaigns/[id]/prospection/route");
};
let routes: Routes;
let db: ReturnType<typeof import("./lib/firebase/admin-app").getAdminDb>;
let adminToken = "";
let playerToken = "";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const BUS = { id: "bus_dunkerque", name: "Bus Dunkerque", slug: "bus", destinationUrl: "https://onelink.to/jx4ee7", channel: "bus" };
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";

function call(url: string, method = "GET", body?: unknown, token = adminToken) {
  return new NextRequest(`http://localhost${url}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
}

async function signUp(email: string) {
  const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "test-password", returnSecureToken: true }) });
  const payload = await response.json() as { idToken?: string };
  if (!payload.idToken) throw new Error(`Jeton Emulator impossible pour ${email}`);
  return payload.idToken;
}

test.before(async () => {
  routes = {
    list: await import("./app/api/admin/qr-campaigns/route"),
    item: await import("./app/api/admin/qr-campaigns/[id]/route"),
    stats: await import("./app/api/admin/qr-campaigns/[id]/stats/route"),
    prospection: await import("./app/api/admin/qr-campaigns/[id]/prospection/route"),
  };
  db = (await import("./lib/firebase/admin-app")).getAdminDb();
  adminToken = await signUp("proxiplay.pro@gmail.com");
  playerToken = await signUp(`joueur-${Date.now()}@example.test`);
});

test.beforeEach(async () => {
  await db.recursiveDelete(db.collection("qr_campaigns"));
  await db.recursiveDelete(db.collection("qr_campaign_slugs"));
});

async function createBus() {
  const response = await routes.list.POST(call("/api/admin/qr-campaigns", "POST", BUS));
  assert.equal(response.status, 201);
  return (await response.json()).campaign;
}

test("accès réservé aux administrateurs : 401 sans jeton ou jeton invalide, 403 pour un joueur", async () => {
  await createBus();
  for (const [token, status] of [["", 401], ["jeton-invalide", 401], [playerToken, 403]] as const) {
    const responses = [
      await routes.list.GET(call("/api/admin/qr-campaigns", "GET", undefined, token)),
      await routes.list.POST(call("/api/admin/qr-campaigns", "POST", { ...BUS, id: "autre_campagne", slug: "autre" }, token)),
      await routes.item.GET(call("/api/admin/qr-campaigns/bus_dunkerque", "GET", undefined, token), ctx("bus_dunkerque")),
      await routes.item.PATCH(call("/api/admin/qr-campaigns/bus_dunkerque", "PATCH", { destinationUrl: "https://www.proxiplay.fr/" }, token), ctx("bus_dunkerque")),
      await routes.stats.GET(call("/api/admin/qr-campaigns/bus_dunkerque/stats?from=2026-12-01&to=2026-12-02", "GET", undefined, token), ctx("bus_dunkerque")),
    ];
    for (const response of responses) assert.equal(response.status, status);
  }
  assert.equal((await db.doc("qr_campaign_slugs/bus").get()).data()?.destination_url, BUS.destinationUrl);
  assert.equal((await db.collection("qr_campaign_slugs").get()).size, 1);
});

test("création de bus_dunkerque : à préparer, URL https://proxiplay.fr/bus, fiche de chemin et journal", async () => {
  const campaign = await createBus();
  assert.equal(campaign.status, "draft");
  assert.equal(campaign.publicUrl, "https://proxiplay.fr/bus");
  assert.equal(campaign.destinationUrl, "https://onelink.to/jx4ee7");
  const slug = (await db.doc("qr_campaign_slugs/bus").get()).data();
  assert.equal(slug?.campaign_id, "bus_dunkerque");
  assert.equal(slug?.status, "draft");
  const changes = await db.collection("qr_campaigns/bus_dunkerque/changes").get();
  assert.equal(changes.size, 1);
  assert.equal(changes.docs[0].data().by, "proxiplay.pro@gmail.com");
  // Une campagne est toujours creee a preparer, meme si on demande active.
  const other = await routes.list.POST(call("/api/admin/qr-campaigns", "POST", { ...BUS, id: "flyer_2027", slug: "flyer-2027", status: "active" }));
  assert.equal((await other.json()).campaign.status, "draft");
});

test("refus : doublons, chemin réservé, destination non autorisée, identifiant invalide", async () => {
  await createBus();
  const cases: Array<[Record<string, unknown>, number]> = [
    [BUS, 409],
    [{ ...BUS, id: "bus_lille" }, 409],
    [{ ...BUS, id: "joueurs_page", slug: "joueurs" }, 400],
    [{ ...BUS, id: "evil_campaign", slug: "evil", destinationUrl: "https://evil.example/" }, 400],
    [{ ...BUS, id: "http_campaign", slug: "http", destinationUrl: "http://onelink.to/jx4ee7" }, 400],
    [{ ...BUS, id: "Bus-Dunkerque", slug: "bus2" }, 400],
    [{ ...BUS, id: "no_name", slug: "noname", name: " " }, 400],
  ];
  for (const [body, status] of cases) {
    const response = await routes.list.POST(call("/api/admin/qr-campaigns", "POST", body));
    assert.equal(response.status, status, JSON.stringify(body));
  }
  assert.equal((await db.collection("qr_campaigns").get()).size, 1);
});

test("changer la destination ne change ni l'URL ni le chemin, et la redirection suit", async () => {
  await createBus();
  const response = await routes.item.PATCH(call("/api/admin/qr-campaigns/bus_dunkerque", "PATCH",
    { destinationUrl: "https://apps.apple.com/fr/app/proxiplay/id6753818573", status: "active", launchAt: "2026-12-01T08:00" }), ctx("bus_dunkerque"));
  assert.equal(response.status, 200);
  const campaign = (await response.json()).campaign;
  assert.equal(campaign.publicUrl, "https://proxiplay.fr/bus");
  assert.equal(campaign.status, "active");
  assert.equal(campaign.launchAt, "2026-12-01T07:00:00.000Z");
  const slug = (await db.doc("qr_campaign_slugs/bus").get()).data();
  assert.equal(slug?.destination_url, "https://apps.apple.com/fr/app/proxiplay/id6753818573");
  assert.equal(slug?.status, "active");

  const { createQrRedirectHandler } = await import("./lib/qr/qrRedirect");
  const { createFirestoreQrStore } = await import("./lib/qr/firestoreQrStore");
  const handler = createQrRedirectHandler({ store: createFirestoreQrStore(() => db), resolveTimeoutMs: 5000 });
  const result = await handler.handle(new Request("https://admin.proxiplay.fr/api/public/qr/bus", { headers: { "user-agent": IPHONE } }), "bus");
  assert.equal(result.response.headers.get("location"), "https://apps.apple.com/fr/app/proxiplay/id6753818573");

  const refused = await routes.item.PATCH(call("/api/admin/qr-campaigns/bus_dunkerque", "PATCH", { slug: "bus2" }), ctx("bus_dunkerque"));
  assert.equal(refused.status, 400);
  const invalid = await routes.item.PATCH(call("/api/admin/qr-campaigns/bus_dunkerque", "PATCH", { destinationUrl: "https://evil.example/" }), ctx("bus_dunkerque"));
  assert.equal(invalid.status, 400);
  const detail = await (await routes.item.GET(call("/api/admin/qr-campaigns/bus_dunkerque"), ctx("bus_dunkerque"))).json();
  const update = detail.changes.find((change: { kind: string }) => change.kind === "updated");
  assert.deepEqual(update.changes.destination_url, { from: "https://onelink.to/jx4ee7", to: "https://apps.apple.com/fr/app/proxiplay/id6753818573" });
  assert.deepEqual(update.changes.status, { from: "draft", to: "active" });
});

test("comptage réel : une écriture par ouverture, simultanées réparties sur 4 documents horaires", async () => {
  await createBus();
  await routes.item.PATCH(call("/api/admin/qr-campaigns/bus_dunkerque", "PATCH", { status: "active" }), ctx("bus_dunkerque"));
  const { createQrRedirectHandler } = await import("./lib/qr/qrRedirect");
  const { createFirestoreQrStore } = await import("./lib/qr/firestoreQrStore");
  const handler = createQrRedirectHandler({
    store: createFirestoreQrStore(() => db), resolveTimeoutMs: 5000, writeTimeoutMs: 10_000,
    now: () => new Date("2026-12-01T07:15:00Z"),
  });
  const results = await Promise.all(Array.from({ length: 40 }, (_, i) => handler.handle(new Request("https://admin.proxiplay.fr/api/public/qr/bus", {
    headers: { "user-agent": i % 4 === 0 ? "Mozilla/5.0 (Linux; Android 14) Chrome/124.0 Mobile" : IPHONE, "x-forwarded-for": `10.1.0.${i}` },
  }), "bus")));
  await Promise.all(results.map((result) => result.task?.()));
  const docs = await db.collection("qr_campaigns/bus_dunkerque/hourly_stats").get();
  assert.ok(docs.size >= 1 && docs.size <= 4);
  const sum = (field: string) => docs.docs.reduce((total, doc) => total + (doc.data()[field] ?? 0), 0);
  assert.equal(sum("opens"), 40);
  assert.equal(sum("ios"), 30);
  assert.equal(sum("android"), 10);
  for (const doc of docs.docs) {
    assert.deepEqual(Object.keys(doc.data()).filter((key) => !["campaign_id", "date", "hour", "shard", "opens", "ios", "android", "updated_at"].includes(key)), []);
  }

  const stats = await routes.stats.GET(call("/api/admin/qr-campaigns/bus_dunkerque/stats?from=2026-11-30&to=2026-12-01"), ctx("bus_dunkerque"));
  assert.equal(stats.status, 200);
  const body = (await stats.json()).stats;
  assert.equal(body.totals.opens, 40);
  assert.deepEqual(body.devices, { ios: 30, android: 10, other: 0 });
  assert.deepEqual(body.daily, [{ date: "2026-11-30", opens: 0 }, { date: "2026-12-01", opens: 40 }]);
  assert.equal(body.hourly[8], 40);
  const invalid = await routes.stats.GET(call("/api/admin/qr-campaigns/bus_dunkerque/stats?from=2024-01-01&to=2026-12-01"), ctx("bus_dunkerque"));
  assert.equal(invalid.status, 400);
});

// --- Campagnes & liens -------------------------------------------------------

const PROSPECTION_LINK = {
  id: "prospection_2026_12",
  name: "Prospection commerçants – décembre 2026",
  slug: "prospection-dec26",
  destinationUrl: "https://www.proxiplay.fr/solution-commercants/",
  channel: "email",
  kind: "link",
  prospectionCampaign: "Prospection décembre 2026",
};

async function createLink(body: Record<string, unknown> = PROSPECTION_LINK) {
  const response = await routes.list.POST(call("/api/admin/qr-campaigns", "POST", body));
  assert.equal(response.status, 201, await response.clone().text());
  return (await response.json()).campaign;
}

async function handlerFor(at = "2026-12-01T07:15:00Z") {
  const { createQrRedirectHandler } = await import("./lib/qr/qrRedirect");
  const { createFirestoreQrStore } = await import("./lib/qr/firestoreQrStore");
  return createQrRedirectHandler({ store: createFirestoreQrStore(() => db), resolveTimeoutMs: 5000, writeTimeoutMs: 10_000, cacheTtlMs: 0, now: () => new Date(at) });
}

async function open(handler: Awaited<ReturnType<typeof handlerFor>>, slug: string, ip: string, userAgent = IPHONE) {
  const result = await handler.handle(new Request(`https://admin.proxiplay.fr/api/public/qr/${slug}`, {
    headers: { "user-agent": userAgent, "x-forwarded-for": ip },
  }), slug);
  await result.task?.();
  return result;
}

async function clearProspection() {
  await db.recursiveDelete(db.collection("prospection_email_batches"));
  await db.recursiveDelete(db.collection("prospects"));
}

test("compatibilité : une campagne créée avant ce module (sans type) reste un QR code, et l'enregistrer ne change rien", async () => {
  await createBus();
  // Etat de production : document sans champ kind ni prospection_campaign.
  await db.doc("qr_campaigns/bus_dunkerque").update({ kind: (await import("firebase-admin/firestore")).FieldValue.delete() });
  const detail = await (await routes.item.GET(call("/api/admin/qr-campaigns/bus_dunkerque"), ctx("bus_dunkerque"))).json();
  assert.equal(detail.campaign.kind, "qr");
  assert.equal(detail.campaign.prospectionCampaign, null);
  assert.equal(detail.campaign.publicUrl, "https://proxiplay.fr/bus");
  const saved = await routes.item.PATCH(call("/api/admin/qr-campaigns/bus_dunkerque", "PATCH", { name: "Bus Dunkerque", kind: "qr", prospectionCampaign: null }), ctx("bus_dunkerque"));
  assert.equal(saved.status, 200);
  const changes = await db.collection("qr_campaigns/bus_dunkerque/changes").get();
  assert.equal(changes.size, 1, "aucune modification réelle : aucun journal");
  const slug = (await db.doc("qr_campaign_slugs/bus").get()).data();
  assert.deepEqual(Object.keys(slug ?? {}).sort(), ["campaign_id", "destination_url", "launch_at", "status", "updated_at"]);
});

test("création d'un lien cliquable : type, canal e-mail, URL courte /c/, rattachement prospection, à préparer", async () => {
  const campaign = await createLink();
  assert.equal(campaign.kind, "link");
  assert.equal(campaign.channel, "email");
  assert.equal(campaign.status, "draft");
  assert.equal(campaign.publicUrl, "https://proxiplay.fr/c/prospection-dec26");
  assert.equal(campaign.prospectionCampaign, "Prospection décembre 2026");
  assert.ok(campaign.createdAt);
  const stored = (await db.doc("qr_campaigns/prospection_2026_12").get()).data();
  assert.equal(stored?.kind, "link");
  assert.equal(stored?.prospection_campaign, "Prospection décembre 2026");
  const slug = (await db.doc("qr_campaign_slugs/prospection-dec26").get()).data();
  assert.equal(slug?.destination_url, "https://www.proxiplay.fr/solution-commercants/");
  for (const [body, status] of [
    [{ ...PROSPECTION_LINK, id: "bad_kind", slug: "bad-kind", kind: "sms" }, 400],
    [{ ...PROSPECTION_LINK, id: "long_name", slug: "long-name", prospectionCampaign: "x".repeat(121) }, 400],
    [{ ...PROSPECTION_LINK, id: "open_redirect", slug: "open-redirect", destinationUrl: "https://evil.example/?u=https://www.proxiplay.fr/" }, 400],
    [{ ...PROSPECTION_LINK, id: "js_redirect", slug: "js-redirect", destinationUrl: "javascript:alert(1)" }, 400],
  ] as const) {
    const response = await routes.list.POST(call("/api/admin/qr-campaigns", "POST", body));
    assert.equal(response.status, status, JSON.stringify(body));
  }
  assert.equal((await db.collection("qr_campaigns").get()).size, 1);
});

test("modification : type, canal, rattachement puis détachement, journalisés ; l'URL ne change jamais", async () => {
  await createLink();
  const patch = (body: Record<string, unknown>) => routes.item.PATCH(call("/api/admin/qr-campaigns/prospection_2026_12", "PATCH", body), ctx("prospection_2026_12"));
  let response = await patch({ kind: "qr", channel: "flyer", prospectionCampaign: "  Autre   campagne " });
  assert.equal(response.status, 200);
  let campaign = (await response.json()).campaign;
  assert.equal(campaign.kind, "qr");
  assert.equal(campaign.channel, "flyer");
  assert.equal(campaign.prospectionCampaign, "Autre campagne");
  assert.equal(campaign.publicUrl, "https://proxiplay.fr/c/prospection-dec26");
  response = await patch({ prospectionCampaign: null });
  campaign = (await response.json()).campaign;
  assert.equal(campaign.prospectionCampaign, null);
  assert.equal((await patch({ kind: "video" })).status, 400);
  assert.equal((await patch({ slug: "autre" })).status, 400);
  const detail = await (await routes.item.GET(call("/api/admin/qr-campaigns/prospection_2026_12"), ctx("prospection_2026_12"))).json();
  const updates = detail.changes.filter((change: { kind: string }) => change.kind === "updated");
  assert.equal(updates.length, 2);
  const all = updates.map((change: { changes: Record<string, unknown> }) => change.changes);
  assert.ok(all.some((changes: Record<string, unknown>) => JSON.stringify(changes.kind) === JSON.stringify({ from: "link", to: "qr" })));
  assert.ok(all.some((changes: Record<string, unknown>) => JSON.stringify(changes.prospection_campaign) === JSON.stringify({ from: "Autre campagne", to: null })));
});

test("liste : ouvertures totales par campagne (robots, rafales et hors période exclus), 0 sans ouverture", async () => {
  await createBus();
  await createLink();
  await routes.item.PATCH(call("/api/admin/qr-campaigns/prospection_2026_12", "PATCH", { status: "active" }), ctx("prospection_2026_12"));
  const handler = await handlerFor();
  const opened = await open(handler, "prospection-dec26", "10.2.0.1");
  assert.equal(opened.response.status, 302);
  assert.equal(opened.response.headers.get("location"), "https://www.proxiplay.fr/solution-commercants/");
  assert.equal(opened.response.headers.get("set-cookie"), null, "aucun cookie");
  await open(handler, "prospection-dec26", "10.2.0.2", "Mozilla/5.0 (Linux; Android 14) Chrome/124.0 Mobile");
  await open(handler, "prospection-dec26", "10.2.0.3");
  await open(handler, "prospection-dec26", "10.2.0.3"); // rafale : meme origine dans les 30 s
  await open(handler, "prospection-dec26", "10.2.0.4", "Mimecast/1.0 URL Protect"); // passerelle e-mail
  await open(handler, "bus", "10.2.0.5"); // bus a preparer : hors periode
  const response = await routes.list.GET(call("/api/admin/qr-campaigns"));
  assert.equal(response.status, 200);
  const body = await response.json();
  const byId = Object.fromEntries(body.campaigns.map((campaign: { id: string; opensTotal: number }) => [campaign.id, campaign.opensTotal]));
  assert.deepEqual(byId, { bus_dunkerque: 0, prospection_2026_12: 3 });
  assert.ok(Array.isArray(body.prospectionCampaigns));
  const docs = await db.collection("qr_campaigns/prospection_2026_12/hourly_stats").get();
  const sum = (field: string) => docs.docs.reduce((total, doc) => total + (doc.data()[field] ?? 0), 0);
  assert.equal(sum("opens"), 3);
  assert.equal(sum("excluded_automated"), 1);
});

test("désactivation : le lien redirige toujours, les ouvertures ne sont plus comptées", async () => {
  await createLink();
  const patch = (body: Record<string, unknown>) => routes.item.PATCH(call("/api/admin/qr-campaigns/prospection_2026_12", "PATCH", body), ctx("prospection_2026_12"));
  await patch({ status: "active" });
  const handler = await handlerFor();
  await open(handler, "prospection-dec26", "10.3.0.1");
  await patch({ status: "paused" });
  const paused = await open(handler, "prospection-dec26", "10.3.0.2");
  assert.equal(paused.response.status, 302);
  assert.equal(paused.response.headers.get("location"), "https://www.proxiplay.fr/solution-commercants/");
  assert.equal(paused.outcome, "outside_campaign");
  const list = await (await routes.list.GET(call("/api/admin/qr-campaigns"))).json();
  assert.equal(list.campaigns[0].opensTotal, 1);
  assert.equal(list.campaigns[0].status, "paused");
});

test("redirection : une destination malveillante écrite directement en base n'est jamais suivie", async () => {
  await createLink();
  await db.doc("qr_campaign_slugs/prospection-dec26").update({ destination_url: "https://evil.example/", status: "active" });
  const result = await open(await handlerFor(), "prospection-dec26", "10.4.0.1");
  // Lien /c/ : repli sur l'accueil du site, jamais l'application joueurs.
  assert.equal(result.response.headers.get("location"), "https://www.proxiplay.fr/");
  assert.equal(result.fallback, true);
  const unknown = await open(await handlerFor(), "inconnu", "10.4.0.2");
  assert.equal(unknown.response.headers.get("location"), "https://www.proxiplay.fr/");
});

test("prospection : e-mails envoyés, réponses et conversions lus à part, sans lien avec les ouvertures", async () => {
  await clearProspection();
  await createLink();
  await createBus();
  const now = new Date().toISOString();
  await db.doc("prospection_email_batches/lot-1").set({ actor: "admin", campaign_name: "Prospection décembre 2026", confirmed: true, created_at: now, items: [
    { id: "p1", state: "sent" }, { id: "p2", state: "sent" }, { id: "p3", state: "failed" }, { id: "p4", state: "excluded" },
  ] });
  await db.doc("prospection_email_batches/lot-2").set({ actor: "admin", campaign_name: "Prospection décembre 2026", confirmed: true, created_at: now, kind: "follow_up", items: [
    { id: "p1", state: "sent" }, { id: "p5", state: "sent" }, { id: "p6", state: "sent" },
  ] });
  await db.doc("prospection_email_batches/lot-autre").set({ actor: "admin", campaign_name: "Autre campagne", confirmed: true, created_at: now, items: [{ id: "p7", state: "sent" }] });
  await db.doc("prospection_email_batches/lot-sans-nom").set({ actor: "admin", confirmed: true, created_at: now, items: [{ id: "p8", state: "sent" }] });
  await db.doc("prospects/p1").set({ name: "Boulangerie A", status: "replied" });
  await db.doc("prospects/p2").set({ name: "Fleuriste B", status: "client", converted_enseigne_id: "ens_b" });
  await db.doc("prospects/p5").set({ name: "Café C", status: "contacted", converted_enseigne_id: "ens_c" });
  await db.doc("prospects/p6").set({ name: "Coiffeur D", status: "meeting" });
  await db.doc("prospects/p7").set({ name: "Autre", status: "client" });

  const response = await routes.prospection.GET(call("/api/admin/qr-campaigns/prospection_2026_12/prospection"), ctx("prospection_2026_12"));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).prospection, {
    name: "Prospection décembre 2026", batches: 2, emailsSent: 5, prospectsContacted: 4, replies: 3, conversions: 2, truncated: false,
  });
  const none = await routes.prospection.GET(call("/api/admin/qr-campaigns/bus_dunkerque/prospection"), ctx("bus_dunkerque"));
  assert.deepEqual(await none.json(), { prospection: null });
  const list = await (await routes.list.GET(call("/api/admin/qr-campaigns"))).json();
  assert.deepEqual([...list.prospectionCampaigns].sort(), ["Autre campagne", "Prospection décembre 2026"]);
  // Les ouvertures restent a zero : aucun lien entre e-mails envoyes et clics.
  assert.equal(list.campaigns.find((campaign: { id: string }) => campaign.id === "prospection_2026_12").opensTotal, 0);
  for (const [token, status] of [["", 401], [playerToken, 403]] as const) {
    const refused = await routes.prospection.GET(call("/api/admin/qr-campaigns/prospection_2026_12/prospection", "GET", undefined, token), ctx("prospection_2026_12"));
    assert.equal(refused.status, status);
  }
  // Lecture seule : rien n'a ete ecrit dans la prospection.
  assert.equal((await db.doc("prospects/p1").get()).data()?.status, "replied");
  await clearProspection();
});
