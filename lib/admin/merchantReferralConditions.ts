// Conditions du programme de parrainage commercant (app mobile 1.1.4).
//
// Stockage unique, dans le backend mobile (docs/merchant-referral-conditions-1.1.4.md
// du depot mobile) :
//  - app_config/merchant_referral.conditions : version en vigueur ;
//  - app_config/merchant_referral/conditions_versions/{version} : historique.
// Publication uniquement par la callable adminPublishMerchantReferralConditions
// (us-central1) : validation, historique, controle de version, et jamais
// d'ecriture de `enabled`. La console ne fait que lire et appeler.
//
// Ce module contient la logique pure (testable sans Firebase) : meme
// decoupage que l'app Flutter et que la callable, memes controles.

export const CONDITIONS_FORMAT = "plain_v1";
export const DEFAULT_CONDITIONS_TITLE = "Conditions du programme de parrainage commerçant";
export const TITLE_MAX_LENGTH = 120;
export const TEXT_MIN_LENGTH = 100;
export const TEXT_MAX_LENGTH = 8000;
export const MAX_BLOCKS = 40;
export const MAX_LINE_LENGTH = 600;
export const REASON_MIN_LENGTH = 5;
export const REASON_MAX_LENGTH = 200;

export type ConditionsBlock =
  | { type: "paragraph"; text: string }
  | { type: "list"; items: string[] };

export type PublishedConditions = {
  version: number;
  title: string;
  text: string;
  effectiveAt: Date | null;
  updatedAt: Date | null;
};

export type ConditionsHistoryEntry = PublishedConditions & {
  publishedBy: string;
  reason: string;
  previousVersion: number | null;
};

export type PublishConditionsPayload = {
  title: string;
  text: string;
  reason: string;
  expectedVersion: number;
  dryRun?: boolean;
};

export type PublishConditionsResult =
  | { status: "preview"; version: number; title: string; blocks: ConditionsBlock[] }
  | { status: "published"; version: number };

export function normalizeConditionsText(value: string): string {
  return String(value ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();
}

/** Paragraphes separes par une ligne vide ; ligne "- " = element de liste. */
export function parseConditionsText(text: string): ConditionsBlock[] {
  const blocks: ConditionsBlock[] = [];
  for (const chunk of normalizeConditionsText(text).split(/\n\s*\n/)) {
    const lines = chunk.split("\n").map((line) => line.trim()).filter(Boolean);
    let paragraph: string[] = [];
    let items: string[] = [];
    const flushParagraph = () => {
      if (paragraph.length) blocks.push({ type: "paragraph", text: paragraph.join(" ") });
      paragraph = [];
    };
    const flushList = () => {
      if (items.length) blocks.push({ type: "list", items });
      items = [];
    };
    for (const line of lines) {
      if (line.startsWith("- ")) {
        flushParagraph();
        items.push(line.slice(2).trim());
      } else {
        flushList();
        paragraph.push(line);
      }
    }
    flushParagraph();
    flushList();
  }
  return blocks;
}

/** Memes controles que la callable ; liste vide = publiable. */
export function validateConditionsDraft(input: { title: string; text: string; reason: string }): string[] {
  const errors: string[] = [];
  const title = normalizeConditionsText(input.title);
  const text = normalizeConditionsText(input.text);
  const reason = normalizeConditionsText(input.reason).replace(/\s+/g, " ");
  if (!title || title.length > TITLE_MAX_LENGTH || title.includes("\n")) {
    errors.push(`Titre obligatoire, sur une ligne, ${TITLE_MAX_LENGTH} caractères au plus.`);
  }
  if (text.length < TEXT_MIN_LENGTH || text.length > TEXT_MAX_LENGTH) {
    errors.push(`Texte de ${TEXT_MIN_LENGTH} à ${TEXT_MAX_LENGTH} caractères.`);
  }
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text + title)) {
    errors.push("Caractères de contrôle interdits.");
  }
  if (/<\s*\/?\s*[a-z][^>]*>/i.test(text + title)) {
    errors.push("Balises HTML interdites : texte simple seulement.");
  }
  const blocks = parseConditionsText(text);
  if (!blocks.length || blocks.length > MAX_BLOCKS) {
    errors.push(`Entre 1 et ${MAX_BLOCKS} paragraphes ou listes.`);
  }
  const lines = blocks.flatMap((block) => (block.type === "list" ? block.items : [block.text]));
  if (lines.some((line) => !line || line.length > MAX_LINE_LENGTH)) {
    errors.push(`Chaque paragraphe ou élément de liste : ${MAX_LINE_LENGTH} caractères au plus.`);
  }
  if (reason.length < REASON_MIN_LENGTH || reason.length > REASON_MAX_LENGTH) {
    errors.push(`Motif obligatoire (${REASON_MIN_LENGTH} à ${REASON_MAX_LENGTH} caractères).`);
  }
  return errors;
}

type TimestampLike = { toDate?: () => Date } | Date | null | undefined;

function readDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  const date = (value as TimestampLike & { toDate?: () => Date })?.toDate?.();
  return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
}

function readVersionFields(raw: Record<string, unknown>): PublishedConditions | null {
  const version = raw.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return null;
  if (raw.format !== CONDITIONS_FORMAT) return null;
  if (typeof raw.title !== "string" || typeof raw.text !== "string") return null;
  return {
    version,
    title: raw.title,
    text: raw.text,
    effectiveAt: readDate(raw.effective_at),
    updatedAt: readDate(raw.updated_at),
  };
}

/** Version en vigueur lue dans app_config/merchant_referral (null si aucune). */
export function readPublishedConditions(config: Record<string, unknown> | undefined): PublishedConditions | null {
  const raw = config?.conditions;
  return raw && typeof raw === "object" ? readVersionFields(raw as Record<string, unknown>) : null;
}

/** Version attendue par la callable : 0 tant que rien n'est publie. */
export function currentConditionsVersion(config: Record<string, unknown> | undefined): number {
  const version = (config?.conditions as { version?: unknown } | undefined)?.version;
  return typeof version === "number" && Number.isInteger(version) && version > 0 ? version : 0;
}

export function readHistoryEntry(raw: Record<string, unknown>): ConditionsHistoryEntry | null {
  const base = readVersionFields(raw);
  if (!base) return null;
  return {
    ...base,
    publishedBy: typeof raw.published_by === "string" ? raw.published_by : "",
    reason: typeof raw.reason === "string" ? raw.reason : "",
    previousVersion: typeof raw.previous_version === "number" ? raw.previous_version : null,
  };
}

export function formatParisDate(date: Date | null): string {
  if (!date) return "—";
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}

export function formatParisDateTime(date: Date | null): string {
  if (!date) return "—";
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(date);
}

/** Meme libelle que l'app : « Version 2 · en vigueur depuis le 10/11/2026 ». */
export function conditionsVersionLabel(version: number | null, effectiveAt: Date | null): string {
  if (!version) return "";
  return effectiveAt ? `Version ${version} · en vigueur depuis le ${formatParisDate(effectiveAt)}` : `Version ${version}`;
}

/** Un autre administrateur a publie depuis le chargement du brouillon. */
export function hasPublicationConflict(loadedVersion: number, liveVersion: number): boolean {
  return loadedVersion !== liveVersion;
}

export function hasDraftChanges(published: PublishedConditions | null, draft: { title: string; text: string }): boolean {
  const title = normalizeConditionsText(draft.title);
  const text = normalizeConditionsText(draft.text);
  if (!published) return text.length > 0;
  return title !== normalizeConditionsText(published.title) || text !== normalizeConditionsText(published.text);
}

export function getPublishConditionsErrorMessage(error: unknown): string {
  const code = String((error as { code?: unknown })?.code ?? "").replace(/^functions\//, "");
  const message = String((error as { message?: unknown })?.message ?? "");
  switch (code) {
    case "aborted":
      return "Un autre administrateur a publié une nouvelle version entre-temps. Rechargez les conditions avant de publier.";
    case "invalid-argument":
      return message ? `Conditions refusées par le serveur : ${message}` : "Conditions refusées par le serveur.";
    case "failed-precondition":
      return "Le réglage du programme (enabled) n'est pas initialisé : activez ou désactivez d'abord le programme ci-dessus.";
    case "permission-denied":
      return "Publication réservée aux administrateurs.";
    case "unauthenticated":
      return "Session expirée : reconnectez-vous.";
    case "not-found":
    case "unimplemented":
      return "La fonction de publication n'est pas encore déployée.";
    default:
      return "Publication impossible pour le moment. Réessayez.";
  }
}
