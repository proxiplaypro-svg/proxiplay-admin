import assert from "node:assert/strict";
import test from "node:test";
import { getApps, initializeApp } from "firebase-admin/app";
import { NextRequest } from "next/server";

// Route /api/admin/prize-winner-email contre Firestore et Auth Emulator.
// Aucun email n'est envoye : la route ne fait qu'enregistrer le modele.
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error("Les tests prize-winner-email exigent Firestore et Auth Emulator.");
}
process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS = "true";
process.env.GCLOUD_PROJECT ||= "demo-prize-winner-email";
// App Admin sans identifiants, reprise par getAdminApp() : jamais la production.
if (getApps().length === 0) initializeApp({ projectId: process.env.GCLOUD_PROJECT });

let GET: typeof import("./app/api/admin/prize-winner-email/route").GET;
let PUT: typeof import("./app/api/admin/prize-winner-email/route").PUT;
let db: ReturnType<typeof import("./lib/firebase/admin-app").getAdminDb>;
let adminToken = "";
let playerToken = "";
const docPath = "app_config/prize_winner_email";
const platformPath = "app_config/prize_winner_email_platform";
const url = "http://localhost/api/admin/prize-winner-email";
const valid = { kind: "merchant", subject: "Bravo {{prenom}} !", body: "Bonjour {{prenom}},\r\nVotre code : {{code}}\n", enabled: true };

function request(method: string, body?: unknown, token = adminToken) {
  return new NextRequest(url, {
    method,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
}

async function signUp(email: string) {
  const response = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "test-password", returnSecureToken: true }),
  });
  const payload = await response.json() as { idToken?: string };
  if (!response.ok || !payload.idToken) throw new Error(`Jeton Emulator impossible pour ${email}.`);
  return payload.idToken;
}

test.before(async () => {
  ({ GET, PUT } = await import("./app/api/admin/prize-winner-email/route"));
  db = (await import("./lib/firebase/admin-app")).getAdminDb();
  adminToken = await signUp("proxiplay.pro@gmail.com");
  playerToken = await signUp(`joueur-${Date.now()}@example.com`);
});

test.beforeEach(async () => {
  await Promise.all([db.doc(docPath).delete(), db.doc(platformPath).delete()]);
});

test("refus non connecté (401) et non-admin (403), sans écriture", async () => {
  assert.equal((await GET(request("GET", undefined, ""))).status, 401);
  assert.equal((await PUT(request("PUT", valid, ""))).status, 401);
  assert.equal((await GET(request("GET", undefined, playerToken))).status, 403);
  assert.equal((await PUT(request("PUT", valid, playerToken))).status, 403);
  assert.equal((await PUT(request("PUT", valid, "jeton-invalide"))).status, 401);
  assert.equal((await db.doc(docPath).get()).exists, false);
  assert.equal((await db.doc(platformPath).get()).exists, false);
});

test("refus sans {{code}}, placeholder inconnu, champs invalides : 400, rien n'est écrit", async () => {
  const cases: unknown[] = [
    { ...valid, body: "Bonjour {{prenom}}" },
    { ...valid, body: "{{code}} {{montant}}" },
    { ...valid, subject: "" },
    { ...valid, enabled: "true" },
    { ...valid, kind: "partner" },
    { ...valid, kind: undefined },
    { subject: "Bravo", body: "{{code}}", enabled: true },
    "pas du json",
    [],
  ];
  for (const body of cases) {
    const response = await PUT(request("PUT", body));
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.ok(((await response.json()) as { error?: string }).error);
  }
  const noCode = await PUT(request("PUT", { ...valid, body: "Bonjour" }));
  assert.match(((await noCode.json()) as { error: string }).error, /\{\{code\}\}/);
  assert.equal((await db.doc(docPath).get()).exists, false);
  assert.equal((await db.doc(platformPath).get()).exists, false);
});

test("enregistrement OK : texte normalisé, auteur et date, relu par GET", async () => {
  assert.deepEqual(await (await GET(request("GET"))).json(), { templates: { merchant: null, platform: null } });
  const response = await PUT(request("PUT", valid));
  assert.equal(response.status, 200);
  const stored = (await db.doc(docPath).get()).data();
  assert.equal(stored?.subject, "Bravo {{prenom}} !");
  assert.equal(stored?.body, "Bonjour {{prenom}},\nVotre code : {{code}}");
  assert.equal(stored?.enabled, true);
  assert.equal(stored?.updated_by, "proxiplay.pro@gmail.com");
  assert.equal(typeof stored?.updated_at?.toDate, "function");
  assert.deepEqual(Object.keys(stored ?? {}).sort(), ["body", "enabled", "subject", "updated_at", "updated_by"]);

  assert.equal((await db.doc(platformPath).get()).exists, false, "seul le modèle commerçant est écrit");

  const read = (await (await GET(request("GET"))).json()) as { templates: Record<string, Record<string, unknown> | null> };
  assert.equal(read.templates.merchant?.subject, "Bravo {{prenom}} !");
  assert.equal(read.templates.merchant?.enabled, true);
  assert.equal(read.templates.merchant?.updatedBy, "proxiplay.pro@gmail.com");
  assert.equal(read.templates.platform, null);

  const disabled = await PUT(request("PUT", { ...valid, enabled: false }));
  assert.equal(disabled.status, 200);
  assert.equal((await db.doc(docPath).get()).data()?.enabled, false);
});

test("modèle ProxiPlay : enregistré dans son propre document", async () => {
  const response = await PUT(request("PUT", { ...valid, kind: "platform", subject: "ProxiPlay vous offre {{lot}}" }));
  assert.equal(response.status, 200);
  assert.equal(((await response.json()) as { kind: string }).kind, "platform");
  assert.equal((await db.doc(platformPath).get()).data()?.subject, "ProxiPlay vous offre {{lot}}");
  assert.equal((await db.doc(docPath).get()).exists, false, "le modèle commerçant n'est pas touché");
  const read = (await (await GET(request("GET"))).json()) as { templates: Record<string, Record<string, unknown> | null> };
  assert.equal(read.templates.platform?.subject, "ProxiPlay vous offre {{lot}}");
  assert.equal(read.templates.merchant, null);
});
