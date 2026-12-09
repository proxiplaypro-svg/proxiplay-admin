// Date limite de retrait / d'utilisation du lot d'un jeu de parrainage joueur.
//
// Champ Firestore : referral_games/{id}.prize_claim_deadline (Timestamp,
// facultatif). Il s'agit du dernier jour ou le gagnant peut retirer ou utiliser
// son lot ; la valeur stockee est la fin de ce jour (23 h 59 min 59 s, heure
// locale de l'admin, donc Paris), pour que le dernier jour compte en entier.
//
// Ce module ne depend ni de firebase ni de React : il sert a la fois a la page
// Admin et aux routes API.

export const PRIZE_CLAIM_DEADLINE_FIELD = "prize_claim_deadline";

export type TimestampPayload = { seconds: number; nanoseconds: number };

// "2026-12-31" -> fin de ce jour, en heure locale. Vide ou invalide -> null.
export function claimDeadlinePayloadFromInput(value: string): TimestampPayload | null {
  if (!value) return null;
  const date = new Date(`${value}T23:59:59`);
  if (Number.isNaN(date.getTime())) return null;
  return { seconds: Math.floor(date.getTime() / 1000), nanoseconds: 0 };
}

// Date ISO (UTC) -> "AAAA-MM-JJ" pour un <input type="date">, en heure locale.
// Ne pas utiliser iso.slice(0, 10) : minuit a Paris est la veille en UTC.
export function isoToLocalDateInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Message d'erreur si la date limite n'est pas apres la fin du jeu (le tirage),
// sinon null. Les deux valeurs sont en secondes.
export function claimDeadlineRefusal(deadlineSeconds: number, endSeconds: number | null): string | null {
  if (!Number.isFinite(deadlineSeconds)) return "Date limite de retrait invalide.";
  if (endSeconds !== null && deadlineSeconds <= endSeconds) {
    return "La date limite de retrait doit etre apres la date de fin du jeu (le tirage).";
  }
  return null;
}
