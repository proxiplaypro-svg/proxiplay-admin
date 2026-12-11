import { FirebaseError } from "firebase/app";
import { httpsCallable } from "firebase/functions";
import { auth } from "@/lib/firebase/auth";
import { canonicalFunctionsClient } from "@/lib/firebase/functions";
import type { PrizeWinnerEmailDraft, PrizeWinnerEmailTemplate } from "./prizeWinnerEmail";

async function call(method: "GET" | "PUT", body?: unknown) {
  if (!auth.currentUser) throw new Error("Connexion admin requise.");
  const token = await auth.currentUser.getIdToken();
  const response = await fetch("/api/admin/prize-winner-email", {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const payload = (await response.json().catch(() => ({}))) as { template?: PrizeWinnerEmailTemplate | null; error?: string };
  if (!response.ok) throw new Error(payload.error || "Action impossible.");
  return payload.template ?? null;
}

export function loadPrizeWinnerEmailTemplate() {
  return call("GET");
}

export function savePrizeWinnerEmailTemplate(draft: PrizeWinnerEmailDraft & { enabled: boolean }) {
  return call("PUT", draft);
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
