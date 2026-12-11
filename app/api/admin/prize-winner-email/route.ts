import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin-app";
import { assertIsAdminRequest, handleAdminAuthError } from "@/lib/firebase/adminAuth";
import {
  isPrizeWinnerEmailKind,
  normalizePrizeWinnerEmailDraft,
  PRIZE_WINNER_EMAIL_CONFIG_PATHS,
  PRIZE_WINNER_EMAIL_KINDS,
  readPrizeWinnerEmailTemplate,
  validatePrizeWinnerEmailDraft,
} from "@/lib/admin/prizeWinnerEmail";

// Modeles de l'email au joueur gagnant, lus par la Function notifyPrizeWon du
// backend mobile : app_config/prize_winner_email (lot remis par le
// commercant) et app_config/prize_winner_email_platform (lot remis par
// ProxiPlay). Seule voie d'ecriture : aucune regle Firestore ne couvre ces
// documents, donc tout acces client est refuse, et cette validation serveur
// ne peut pas etre contournee.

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
    const db = getAdminDb();
    const snapshots = await Promise.all(PRIZE_WINNER_EMAIL_KINDS.map((kind) => db.doc(PRIZE_WINNER_EMAIL_CONFIG_PATHS[kind]).get()));
    const templates = Object.fromEntries(PRIZE_WINNER_EMAIL_KINDS.map((kind, index) => [
      kind,
      readPrizeWinnerEmailTemplate(snapshots[index].exists ? snapshots[index].data() : null),
    ]));
    return Response.json({ templates });
  } catch (error) {
    return serverError(error, "Modèles illisibles.");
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

  if (!isPrizeWinnerEmailKind(payload.kind)) {
    return Response.json({ error: "Type de lot inconnu." }, { status: 400 });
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
    const ref = getAdminDb().doc(PRIZE_WINNER_EMAIL_CONFIG_PATHS[payload.kind]);
    await ref.set({
      subject,
      body,
      enabled: payload.enabled,
      updated_at: FieldValue.serverTimestamp(),
      updated_by: admin.email,
    });
    const saved = await ref.get();
    return Response.json({ kind: payload.kind, template: readPrizeWinnerEmailTemplate(saved.data()) });
  } catch (error) {
    return serverError(error, "Enregistrement impossible.");
  }
}
