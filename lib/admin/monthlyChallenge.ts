// Attendance campaigns ("Défi d'assiduité") as edited in the web Admin, on a
// free period (start and end dates, any months or years). The server callable
// adminUpsertMonthlyChallenge is the only writer and re-checks every rule; this
// module converts between the form and its payload and explains errors early.

import { formatEuros, parseEuros } from "./euros";
import {
  normalizePrizeWinnerEmailDraft,
  PRIZE_WINNER_EMAIL_SAMPLE_VALUES,
  prizeWinnerEmailKindForFulfillment,
  readGameWinnerEmail,
  validatePrizeWinnerEmailDraft,
  type PrizeWinnerEmailDraft,
} from "./prizeWinnerEmail";

export type MonthlyChallengeType = "attendance" | "merchant";

export type MonthlyChallengeForm = {
  id: string | null; // null = new campaign, its id is given by the server
  type: MonthlyChallengeType;
  startDate: string; // YYYY-MM-DD, Paris day
  endDate: string; // YYYY-MM-DD, Paris day, included
  targetDays: string;
  title: string;
  description: string;
  prizeTitle: string;
  prizeDescription: string;
  prizeValue: string;
  imageUrl: string;
  partnerShopId: string; // "" = ProxiPlay campaign, no partner
  enabled: boolean;
  winnerEmail: PrizeWinnerEmailDraft & { enabled: boolean }; // disabled = model of the lot type, as for a game
};

export type MonthlyChallengeState = {
  enabled: boolean;
  cancelled: boolean;
  startMs: number | null;
  drawMs: number | null; // midnight (Paris) after the last day
  drawStatus: string;
};

export type FormErrors = Partial<Record<keyof MonthlyChallengeForm, string>>;
export type Campaign = { id: string; label: string; startDate: string; endDate: string };
type Config = Record<string, unknown>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function dayNumber(day: string) {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
}

/** Number of days from start to end, both included; 0 when not a valid period. */
export function periodDays(startDate: string, endDate: string): number {
  if (!DAY.test(startDate) || !DAY.test(endDate)) return 0;
  return Math.max(0, dayNumber(endDate) - dayNumber(startDate) + 1);
}

function frenchDay(day: string) {
  return day.split("-").reverse().join("/");
}

export function formatPeriod(startDate: string, endDate: string) {
  return startDate && endDate ? `du ${frenchDay(startDate)} au ${frenchDay(endDate)}` : "dates non définies";
}

export function parisDay(ms: number | null): string {
  if (ms == null) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(ms));
}

export function defaultDescription(targetDays: string) {
  return `Jouez sur Proxiplay pendant au moins ${targetDays || "15"} jours différents pendant la période du jeu. Une seule journée est comptabilisée, quel que soit le nombre de parties jouées ce jour-là. Les joueurs ayant atteint l'objectif participent automatiquement au tirage au sort organisé à la fin du jeu.`;
}

export function emptyForm(): MonthlyChallengeForm {
  return {
    id: null, type: "attendance", startDate: "", endDate: "", targetDays: "15", title: "", description: defaultDescription("15"),
    prizeTitle: "", prizeDescription: "", prizeValue: "", imageUrl: "", partnerShopId: "", enabled: false, winnerEmail: { enabled: false, subject: "", body: "" },
  };
}

// Callable responses carry Firestore timestamps as {_seconds}, the client SDK as {seconds}.
export function toMillis(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const seconds = typeof raw._seconds === "number" ? raw._seconds : typeof raw.seconds === "number" ? raw.seconds : null;
  return seconds == null ? null : seconds * 1000;
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function shopId(value: unknown): string {
  const path = value && typeof value === "object" ? text((value as Record<string, unknown>).path) : text(value);
  return path.startsWith("enseignes/") ? path.slice("enseignes/".length) : "";
}

// Former campaigns may only carry a month: they cover it entirely.
function periodOf(config: Config) {
  const startDate = parisDay(toMillis(config.start_date));
  const endDate = parisDay(toMillis(config.end_date));
  if (startDate && endDate) return { startDate, endDate };
  const month = text(config.month);
  if (!/^\d{4}-\d{2}$/.test(month)) return { startDate, endDate };
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { startDate: `${month}-01`, endDate: `${month}-${String(lastDay).padStart(2, "0")}` };
}

export function formFromConfig(config: Config): MonthlyChallengeForm {
  const ownEmail = readGameWinnerEmail(config);
  return {
    ...emptyForm(),
    ...(ownEmail ? { winnerEmail: { ...ownEmail, enabled: true } } : {}),
    ...periodOf(config),
    id: text(config.challenge_id) || null,
    type: config.type === "merchant" || config.type === "restaurant" ? "merchant" : "attendance",
    targetDays: config.target_days != null ? String(config.target_days) : "15",
    title: text(config.title),
    description: text(config.description),
    prizeTitle: text(config.prize_title),
    prizeDescription: text(config.prize_description),
    prizeValue: Number(config.prize_value) > 0 ? formatEuros(Number(config.prize_value)) : "",
    imageUrl: text(config.image_url),
    partnerShopId: shopId(config.enseigne_ref),
    enabled: config.enabled === true,
  };
}

/** Every stored campaign, most recent first: the history is never trimmed. */
export function campaignsFromDocs(docs: { id: string; data: Config }[]): Campaign[] {
  return docs.map(({ id, data }) => {
    const { startDate, endDate } = periodOf(data);
    return { id, startDate, endDate, label: `${text(data.title) || "Sans titre"} — ${formatPeriod(startDate, endDate)}` };
  }).sort((left, right) => right.startDate.localeCompare(left.startDate) || right.id.localeCompare(left.id));
}

export function stateFromConfig(config: Config): MonthlyChallengeState {
  return {
    enabled: config.enabled === true,
    cancelled: config.cancelled === true,
    startMs: toMillis(config.start_date),
    drawMs: toMillis(config.draw_date),
    drawStatus: text(config.draw_status),
  };
}

export type ChallengeStatus = "draft" | "scheduled" | "running" | "awaiting_draw" | "drawn" | "cancelled" | "ended";

export function challengeStatus(state: MonthlyChallengeState, nowMs = Date.now()): ChallengeStatus {
  const over = state.drawMs != null && nowMs >= state.drawMs;
  if (["completed", "no_eligible_users"].includes(state.drawStatus)) return "drawn";
  if (state.cancelled) return "cancelled";
  if (!state.enabled) return over ? "ended" : "draft";
  if (state.startMs != null && parisDay(nowMs) < parisDay(state.startMs)) return "scheduled";
  return over ? "awaiting_draw" : "running";
}

export const STATUS_LABEL: Record<ChallengeStatus, string> = {
  draft: "Désactivé",
  scheduled: "Programmé",
  running: "En cours",
  awaiting_draw: "Tirage en attente",
  drawn: "Tiré au sort",
  cancelled: "Annulé",
  ended: "Terminé sans activation",
};

/**
 * What may still be changed, as on the server: everything before the start,
 * only the texts and the lot once started, nothing once it is history.
 */
export function editableScope(state: MonthlyChallengeState | null, nowMs = Date.now()): "all" | "texts" | "none" {
  if (!state) return "all";
  const status = challengeStatus(state, nowMs);
  if (status === "draft" || status === "scheduled") return "all";
  return status === "running" || status === "awaiting_draw" ? "texts" : "none";
}

export function validateForm(form: MonthlyChallengeForm, today = parisDay(Date.now())): FormErrors {
  const errors: FormErrors = {};
  if (!DAY.test(form.startDate)) errors.startDate = "La date de début est obligatoire.";
  if (!DAY.test(form.endDate)) errors.endDate = "La date de fin est obligatoire.";
  const days = periodDays(form.startDate, form.endDate);
  if (!errors.startDate && !errors.endDate) {
    if (days < 1) errors.endDate = "La date de fin doit être le même jour ou après la date de début.";
    else if (!form.id && form.endDate < today) errors.endDate = "La date de fin est déjà passée.";
  }
  const target = Number(form.targetDays);
  if (!form.targetDays.trim() || !Number.isInteger(target)) errors.targetDays = "L'objectif doit être un nombre entier de jours.";
  else if (target < 1) errors.targetDays = "L'objectif doit être d'au moins 1 jour.";
  else if (days > 0 && target > days) errors.targetDays = `L'objectif (${target} jours) dépasse la durée de la période (${days} jours).`;
  if (!form.title.trim()) errors.title = "Le titre est obligatoire.";
  if (!form.prizeTitle.trim()) errors.prizeTitle = "Le lot est obligatoire.";
  if (parseEuros(form.prizeValue) === null) errors.prizeValue = "La valeur du lot doit être un montant positif, avec deux décimales au maximum (exemple : 11,90).";
  if (form.type === "merchant" && !form.partnerShopId) errors.partnerShopId = "Choisissez le commerçant partenaire.";
  const emailErrors = form.winnerEmail.enabled ? validatePrizeWinnerEmailDraft(form.winnerEmail) : [];
  if (emailErrors.length > 0) errors.winnerEmail = emailErrors[0];
  return errors;
}

/** Who hands the lot over decides the model: the partner shop, otherwise ProxiPlay. */
export function winnerEmailKind(form: MonthlyChallengeForm) {
  return prizeWinnerEmailKindForFulfillment(form.partnerShopId ? "merchant" : "platform");
}

export function winnerEmailPreviewValues(form: MonthlyChallengeForm, partnerName: string | null) {
  return {
    ...PRIZE_WINNER_EMAIL_SAMPLE_VALUES,
    ...(form.prizeTitle.trim() ? { lot: form.prizeTitle.trim() } : {}),
    ...(form.partnerShopId ? { enseigne: partnerName ?? "" } : { enseigne: "ProxiPlay", lien_boutique: "Lien indisponible" }),
  };
}

export function hasErrors(errors: FormErrors) {
  return Object.keys(errors).length > 0;
}

// Dates are sent at noon UTC so the server always reads the chosen Paris day.
export function payloadFromForm(form: MonthlyChallengeForm, partner: { name: string; image: string } | null = null) {
  return {
    ...(form.id ? { create: false, challenge_id: form.id } : { create: true }),
    type: form.type,
    enabled: form.enabled,
    start_date: `${form.startDate}T12:00:00Z`,
    end_date: `${form.endDate}T12:00:00Z`,
    target_days: Number(form.targetDays),
    title: form.title.trim(),
    description: form.description.trim(),
    prize_title: form.prizeTitle.trim(),
    prize_description: form.prizeDescription.trim(),
    prize_value: parseEuros(form.prizeValue) ?? 0,
    image_url: form.imageUrl.trim(),
    enseigne_ref: form.partnerShopId ? `enseignes/${form.partnerShopId}` : null,
    enseigne_name: form.partnerShopId ? partner?.name ?? "" : "",
    enseigne_image: form.partnerShopId ? partner?.image ?? "" : "",
    winner_email: form.winnerEmail.enabled ? { ...normalizePrizeWinnerEmailDraft(form.winnerEmail), enabled: true } : null,
  };
}
