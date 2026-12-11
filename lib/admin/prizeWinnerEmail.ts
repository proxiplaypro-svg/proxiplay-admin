// Email envoye automatiquement au joueur gagnant d'un lot (Cloud Function
// notifyPrizeWon, backend mobile). Deux modeles selon « Qui remet le lot »
// (fulfillment_type du lot, herite du jeu) :
//   - merchant : commercant, partenaire ou non renseigne => app_config/prize_winner_email
//   - platform : ProxiPlay                               => app_config/prize_winner_email_platform
// Chaque document : {subject, body, enabled, updated_at, updated_by}.
// Un jeu peut avoir son propre email (champ "winner_email" du jeu), qui passe
// avant ces modeles.
//
// Miroir de firebase/functions/prize_winner_email_template.js (depot mobile) :
// memes variables, memes limites, memes refus, meme rendu. Un test croise
// (prize-winner-email.test.ts) compare les deux quand le worktree mobile est
// present. Toute regle changee ici doit l'etre la-bas.
//
// Texte brut uniquement : aucun HTML n'est envoye ni interprete.
// Cote Function, un document absent, desactive ou invalide => texte par
// defaut code en dur. Les lots du jeu du parrainage gardent leur texte.

export const PRIZE_WINNER_EMAIL_KINDS = ["merchant", "platform"] as const;
export type PrizeWinnerEmailKind = (typeof PRIZE_WINNER_EMAIL_KINDS)[number];

export const PRIZE_WINNER_EMAIL_CONFIG_PATHS: Record<PrizeWinnerEmailKind, string> = {
  merchant: "app_config/prize_winner_email",
  platform: "app_config/prize_winner_email_platform",
};

export const PRIZE_WINNER_EMAIL_KIND_LABELS: Record<PrizeWinnerEmailKind, { title: string; description: string }> = {
  merchant: {
    title: "Lot remis par le commerçant",
    description: "Jeux dont « Qui remet le lot » est le commerçant ou un partenaire, et anciens jeux sans ce réglage.",
  },
  platform: {
    title: "Lot remis par ProxiPlay",
    description: "Jeux dont « Qui remet le lot » est ProxiPlay (hors jeu du parrainage, qui garde son texte).",
  },
};

export function isPrizeWinnerEmailKind(value: unknown): value is PrizeWinnerEmailKind {
  return typeof value === "string" && (PRIZE_WINNER_EMAIL_KINDS as readonly string[]).includes(value);
}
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
export const DEFAULT_PLATFORM_PRIZE_WINNER_EMAIL_BODY = [
  "Bonjour {{prenom}},",
  "Félicitations, vous avez remporté {{lot}} offert par {{enseigne}}",
  "Remise organisée par ProxiPlay. Code : {{code}}",
  "Contactez ProxiPlay pour recevoir votre lot.",
  "Continuez à jouer chaque jour pour multiplier vos chances !",
  "À très vite sur ProxiPlay",
].join("\n");

/** Texte actuel de la Function pour chaque type (« Restaurer le texte par defaut »). */
export const DEFAULT_PRIZE_WINNER_EMAILS: Record<PrizeWinnerEmailKind, { subject: string; body: string }> = {
  merchant: { subject: DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT, body: DEFAULT_PRIZE_WINNER_EMAIL_BODY },
  platform: { subject: DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT, body: DEFAULT_PLATFORM_PRIZE_WINNER_EMAIL_BODY },
};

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

// Email propre a un jeu : champ "winner_email" du document jeu, meme forme
// que les modeles. Cote Function : email du jeu, sinon modele du type de lot,
// sinon texte par defaut.
export const GAME_WINNER_EMAIL_FIELD = "winner_email";

/** Modele de depart d'un jeu selon « Qui remet le lot » (fulfillment_type). */
export function prizeWinnerEmailKindForFulfillment(fulfillmentType: unknown): PrizeWinnerEmailKind {
  return fulfillmentType === "platform" ? "platform" : "merchant";
}

/** Valeur a ecrire dans le jeu ; leve l'erreur de validation sinon. */
export function buildGameWinnerEmailField(draft: { subject?: unknown; body?: unknown }) {
  const errors = validatePrizeWinnerEmailDraft(draft);
  if (errors.length > 0) throw new Error(`Email au gagnant : ${errors[0]}`);
  return { ...normalizePrizeWinnerEmailDraft(draft), enabled: true as const };
}

/** Email propre au jeu, ou null si le jeu n'en a pas (ou s'il est desactive). */
export function readGameWinnerEmail(gameData: Record<string, unknown> | null | undefined): PrizeWinnerEmailDraft | null {
  const value = gameData?.[GAME_WINNER_EMAIL_FIELD];
  if (!value || typeof value !== "object") return null;
  const { subject, body, enabled } = value as Record<string, unknown>;
  if (enabled !== true || typeof subject !== "string" || typeof body !== "string") return null;
  return { subject, body };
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
