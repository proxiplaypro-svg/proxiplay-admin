import { FirebaseError } from "firebase/app";
import { httpsCallable } from "firebase/functions";
import { auth } from "@/lib/firebase/auth";
import { canonicalFunctionsClient } from "@/lib/firebase/functions";
import type { PrizeWinnerEmailDraft, PrizeWinnerEmailKind, PrizeWinnerEmailTemplate } from "./prizeWinnerEmail";

type ApiPayload = {
  templates?: Record<PrizeWinnerEmailKind, PrizeWinnerEmailTemplate | null>;
  template?: PrizeWinnerEmailTemplate | null;
  error?: string;
};

async function call(method: "GET" | "PUT", body?: unknown): Promise<ApiPayload> {
  if (!auth.currentUser) throw new Error("Connexion admin requise.");
  const token = await auth.currentUser.getIdToken();
  const response = await fetch("/api/admin/prize-winner-email", {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const payload = (await response.json().catch(() => ({}))) as ApiPayload;
  if (!response.ok) throw new Error(payload.error || "Action impossible.");
  return payload;
}

/** Les deux modeles (null = jamais enregistre). */
export async function loadPrizeWinnerEmailTemplates() {
  const payload = await call("GET");
  return { merchant: payload.templates?.merchant ?? null, platform: payload.templates?.platform ?? null };
}

export async function savePrizeWinnerEmailTemplate(kind: PrizeWinnerEmailKind, draft: PrizeWinnerEmailDraft & { enabled: boolean }) {
  return (await call("PUT", { ...draft, kind })).template ?? null;
}

/**
 * « M'envoyer un test » : callable adminSendPrizeWinnerEmailTest du backend
 * mobile (us-central1), meme mailer et meme rendu que l'email reel. Le
 * destinataire est l'email du compte connecte, fixe cote serveur.
 */
export async function sendPrizeWinnerEmailTest(draft: PrizeWinnerEmailDraft) {
  const callable = httpsCallable<PrizeWinnerEmailDraft, { sent: boolean; to: string }>(
    canonicalFunctionsClient,
    "adminSendPrizeWinnerEmailTest",
  );
  try {
    return (await callable(draft)).data;
  } catch (error) {
    if (error instanceof FirebaseError && error.code === "functions/not-found") {
      throw new Error("La fonction d'envoi de test n'est pas encore déployée.");
    }
    throw error instanceof Error ? error : new Error("Envoi impossible.");
  }
}
