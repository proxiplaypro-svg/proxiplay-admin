// Dates du jeu de parrainage saisies dans l'Admin (champs « date », heure du
// navigateur de l'admin, donc Paris).
//  - Début : 00:00:00 du jour choisi.
//  - Fin : 23:59:59 du jour choisi. Avant le 23/12/2026, la fin était
//    enregistrée à 00:00:00 : le jeu se terminait au début du jour affiché.

export type TimestampPayload = { seconds: number; nanoseconds: number };

export function parseReferralGameDate(value: string, edge: "start" | "end"): TimestampPayload | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T${edge === "end" ? "23:59:59" : "00:00:00"}`);
  if (Number.isNaN(date.getTime())) return null;
  return { seconds: Math.floor(date.getTime() / 1000), nanoseconds: 0 };
}

// Valeur du champ « date » pour une date enregistrée (ISO) : le jour local,
// jamais le jour UTC. Avec toISOString().slice(0, 10), une fin à 00:00 à
// Paris (23:00 UTC la veille) s'affichait la veille, et un nouvel
// enregistrement avançait la fin d'un jour.
export function toReferralGameDateInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
