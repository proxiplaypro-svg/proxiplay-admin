// Email envoye automatiquement au joueur gagnant d'un lot (Cloud Function
// notifyPrizeWon, depot mobile). Objet et corps modifiables ici, stockes dans
// app_config/prize_winner_email {subject, body, enabled, updated_at, updated_by}.
//
// Miroir de firebase/functions/prize_winner_email_template.js (depot mobile) :
// memes variables, memes limites, memes refus, meme rendu. Un test croise
// (prize-winner-email.test.ts) compare les deux quand le worktree mobile est
// present. Toute regle changee ici doit l'etre la-bas.
//
// Texte brut uniquement : aucun HTML n'est envoye ni interprete.
// Cote Function, un document absent, desactive ou invalide => texte par
// defaut code en dur. Seuls les lots standard (enseigne + code a presenter)
// utilisent ce modele ; lots du jeu du parrainage et lots remis par ProxiPlay
// gardent leurs textes.

export const PRIZE_WINNER_EMAIL_CONFIG_PATH = "app_config/prize_winner_email";
export const PRIZE_WINNER_EMAIL_SUBJECT_MAX = 200;
export const PRIZE_WINNER_EMAIL_BODY_MAX = 5000;

export const PRIZE_WINNER_EMAIL_PLACEHOLDERS = [
  { name: "prenom", label: "Prénom du gagnant" },
  { name: "lot", label: "Nom du lot" },
  { name: "enseigne", label: "Nom de l'enseigne" },
  { name: "code", label: "Code de retrait (obligatoire)" },
  { name: "lien_boutique", label: "Site ou plan de la boutique" },
  { name: "ville", label: "Ville du gagnant" },
] as const;

export type PrizeWinnerEmailPlaceholder = (typeof PRIZE_WINNER_EMAIL_PLACEHOLDERS)[number]["name"];
const placeholderNames: readonly string[] = PRIZE_WINNER_EMAIL_PLACEHOLDERS.map((item) => item.name);

export const DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT = "Bravo {{prenom}}, vous avez gagné !";
export const DEFAULT_PRIZE_WINNER_EMAIL_BODY = [
  "Bonjour {{prenom}},",
  "Félicitations, vous avez remporté {{lot}} offert par {{enseigne}}",
  "Votre code à présenter au commerçant / partenaire : {{code}}",
  "Retrouvez la boutique ici : {{lien_boutique}}",
  "Continuez à jouer chaque jour pour multiplier vos chances !",
  "À très vite sur ProxiPlay",
].join("\n");

/** Donnees fictives de l'apercu et de l'email de test (identiques au backend). */
export const PRIZE_WINNER_EMAIL_SAMPLE_VALUES: Record<PrizeWinnerEmailPlaceholder, string> = {
  prenom: "Camille",
  lot: "Un café gourmand offert",
  enseigne: "Boulangerie des Halles",
  code: "TEST-1234",
  lien_boutique: "https://www.proxiplay.fr",
  ville: "Lille",
};

export type PrizeWinnerEmailDraft = { subject: string; body: string };

export type PrizeWinnerEmailTemplate = PrizeWinnerEmailDraft & {
  enabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
};

const placeholderPattern = () => /\{\{\s*([^{}]*?)\s*\}\}/g;

function normalizeBody(value: string) {
  return value.replace(/\r\n?/g, "\n");
}

function listPlaceholders(text: string): string[] {
  return Array.from(text.matchAll(placeholderPattern()), (match) => match[1]);
}

/** Objet et corps tels qu'ils seront enregistres. */
export function normalizePrizeWinnerEmailDraft(draft: { subject?: unknown; body?: unknown }): PrizeWinnerEmailDraft {
  return {
    subject: typeof draft.subject === "string" ? draft.subject.trim() : "",
    body: typeof draft.body === "string" ? normalizeBody(draft.body).trim() : "",
  };
}

/** Liste des refus (vide = enregistrable). Memes messages que le backend. */
export function validatePrizeWinnerEmailDraft(draft: { subject?: unknown; body?: unknown }): string[] {
  const { subject, body } = normalizePrizeWinnerEmailDraft(draft);
  const errors: string[] = [];
  if (!subject) errors.push("L'objet est obligatoire.");
  if (subject.length > PRIZE_WINNER_EMAIL_SUBJECT_MAX) {
    errors.push(`L'objet dépasse ${PRIZE_WINNER_EMAIL_SUBJECT_MAX} caractères.`);
  }
  if (/[\r\n]/.test(subject)) errors.push("L'objet doit tenir sur une ligne.");
  if (!body) errors.push("Le corps est obligatoire.");
  if (body.length > PRIZE_WINNER_EMAIL_BODY_MAX) {
    errors.push(`Le corps dépasse ${PRIZE_WINNER_EMAIL_BODY_MAX} caractères.`);
  }
  const unknown = new Set<string>();
  for (const text of [subject, body]) {
    for (const name of listPlaceholders(text)) {
      if (!placeholderNames.includes(name)) unknown.add(name);
    }
    if (/\{\{|\}\}/.test(text.replace(placeholderPattern(), ""))) {
      errors.push("Accolades mal fermées : écrivez les variables sous la forme {{code}}.");
    }
  }
  if (unknown.size > 0) {
    errors.push(`Variable inconnue : ${Array.from(unknown, (name) => `{{${name}}}`).join(", ")}.`);
  }
  if (body && !listPlaceholders(body).includes("code")) {
    errors.push("Le corps doit contenir {{code}} : sans code, le joueur ne peut pas retirer son lot.");
  }
  return Array.from(new Set(errors));
}

function applyPlaceholders(text: string, values: Partial<Record<string, string>>) {
  return text.replace(placeholderPattern(), (_match, name: string) =>
    placeholderNames.includes(name) && values[name] != null ? String(values[name]) : "",
  );
}

/** Rendu identique a celui de la Function (apercu de l'Admin). */
export function renderPrizeWinnerEmail(
  draft: PrizeWinnerEmailDraft,
  values: Partial<Record<string, string>> = PRIZE_WINNER_EMAIL_SAMPLE_VALUES,
): PrizeWinnerEmailDraft {
  const { subject, body } = normalizePrizeWinnerEmailDraft(draft);
  return {
    subject: applyPlaceholders(subject, values).replace(/\s+/g, " ").trim(),
    body: applyPlaceholders(body, values),
  };
}

/** Insere « {{name}} » a la position du curseur. */
export function insertPlaceholder(text: string, name: string, start: number, end: number) {
  const token = `{{${name}}}`;
  const from = Math.max(0, Math.min(start, text.length));
  const to = Math.max(from, Math.min(end, text.length));
  return { text: `${text.slice(0, from)}${token}${text.slice(to)}`, cursor: from + token.length };
}

/** Lecture tolerante du document Firestore (null si absent). */
export function readPrizeWinnerEmailTemplate(data: Record<string, unknown> | null | undefined): PrizeWinnerEmailTemplate | null {
  if (!data) return null;
  const updatedAt = data.updated_at as { toDate?: () => Date } | null | undefined;
  return {
    subject: typeof data.subject === "string" ? data.subject : "",
    body: typeof data.body === "string" ? data.body : "",
    enabled: data.enabled === true,
    updatedAt: typeof updatedAt?.toDate === "function" ? updatedAt.toDate().toISOString() : null,
    updatedBy: typeof data.updated_by === "string" ? data.updated_by : null,
  };
}
