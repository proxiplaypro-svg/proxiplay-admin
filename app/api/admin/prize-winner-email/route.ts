import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin-app";
import { assertIsAdminRequest, handleAdminAuthError } from "@/lib/firebase/adminAuth";
import {
  normalizePrizeWinnerEmailDraft,
  PRIZE_WINNER_EMAIL_CONFIG_PATH,
  readPrizeWinnerEmailTemplate,
  validatePrizeWinnerEmailDraft,
} from "@/lib/admin/prizeWinnerEmail";

// Modele de l'email au joueur gagnant (app_config/prize_winner_email), lu par
// la Function notifyPrizeWon du backend mobile. Seule voie d'ecriture : les
// regles Firestore refusent toute ecriture client, meme admin, pour que cette
// validation serveur ne puisse pas etre contournee.

type AdminCheck = { email: string } | { response: Response };

async function checkAdmin(request: Request): Promise<AdminCheck> {
  try {
    const decoded = await assertIsAdminRequest(request);
    return { email: decoded.email ?? decoded.uid };
  } catch (error) {
    // Jeton expire ou invalide : meme reponse qu'un appel sans jeton.
    return { response: handleAdminAuthError(error) ?? Response.json({ error: "Connexion admin requise." }, { status: 401 }) };
  }
}

function serverError(error: unknown, message: string) {
  console.error("[api/admin/prize-winner-email]", error);
  return Response.json({ error: message }, { status: 500 });
}

export async function GET(request: Request) {
  const admin = await checkAdmin(request);
  if ("response" in admin) return admin.response;
  try {
    const snapshot = await getAdminDb().doc(PRIZE_WINNER_EMAIL_CONFIG_PATH).get();
    return Response.json({ template: readPrizeWinnerEmailTemplate(snapshot.exists ? snapshot.data() : null) });
  } catch (error) {
    return serverError(error, "Modèle illisible.");
  }
}

export async function PUT(request: Request) {
  const admin = await checkAdmin(request);
  if ("response" in admin) return admin.response;

  let payload: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    payload = parsed as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Requête invalide." }, { status: 400 });
  }

  if (typeof payload.enabled !== "boolean") {
    return Response.json({ error: "Le champ « actif » doit être vrai ou faux." }, { status: 400 });
  }
  const errors = validatePrizeWinnerEmailDraft(payload);
  if (errors.length > 0) {
    return Response.json({ error: errors.join(" "), errors }, { status: 400 });
  }

  try {
    const { subject, body } = normalizePrizeWinnerEmailDraft(payload);
    const ref = getAdminDb().doc(PRIZE_WINNER_EMAIL_CONFIG_PATH);
    await ref.set({
      subject,
      body,
      enabled: payload.enabled,
      updated_at: FieldValue.serverTimestamp(),
      updated_by: admin.email,
    });
    const saved = await ref.get();
    return Response.json({ template: readPrizeWinnerEmailTemplate(saved.data()) });
  } catch (error) {
    return serverError(error, "Enregistrement impossible.");
  }
}
