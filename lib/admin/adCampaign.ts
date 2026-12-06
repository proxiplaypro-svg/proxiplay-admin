export type AdCampaignInput = {
  enabled: boolean;
  imageUrl: string;
  destinationUrl: string;
  startDate: string;
  endDate: string;
  frequencyCapHours: string;
  requiresFrequencyCap: boolean;
};

export const AD_PLACEMENTS = ["open", "home_banner", "home_banner_referral"] as const;
export type AdPlacement = (typeof AD_PLACEMENTS)[number];

export const AD_CAMPAIGN_STATUSES = [
  "draft",
  "scheduled",
  "active",
  "ended",
  "disabled",
] as const;
export type AdCampaignStatus = (typeof AD_CAMPAIGN_STATUSES)[number];

export type AdCampaignRecord = AdPlacementForm & {
  id: string;
  name: string;
  advertiser: string;
  placement: AdPlacement;
  status: AdCampaignStatus;
  published: boolean;
  sourceCampaignId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  // Never shown to a minor or to an account whose age is unknown (enforced
  // by the server). Not a legal validation of the ad content (e.g. alcohol).
  adultsOnly?: boolean;
  // Label above the Home banners; absent on older campaigns (advertisement).
  communicationType?: AdCommunicationType;
  // Label shown in the app, resolved (custom text or the type label).
  displayLabel?: string;
};

export type AdPlacementForm = {
  enabled: boolean;
  imageUrl: string;
  destinationUrl: string;
  startDate: string;
  endDate: string;
  frequencyCapHours: string;
  impressions: number;
  clicks: number;
};

type TimestampLike = {
  toDate: () => Date;
};

type AdDateBoundary = "start" | "end";

export const AD_CAMPAIGN_TIME_ZONE = "Europe/Paris";

type FirestoreAdPlacement = {
  enabled?: unknown;
  image_url?: unknown;
  destination_url?: unknown;
  start_at?: unknown;
  end_at?: unknown;
  frequency_cap_hours?: unknown;
  impressions?: unknown;
  clicks?: unknown;
};

export const EMPTY_AD_PLACEMENT: AdPlacementForm = {
  enabled: false,
  imageUrl: "",
  destinationUrl: "",
  startDate: "",
  endDate: "",
  frequencyCapHours: "",
  impressions: 0,
  clicks: 0,
};

function isTimestampLike(value: unknown): value is TimestampLike {
  return typeof value === "object" && value !== null && "toDate" in value &&
    typeof (value as TimestampLike).toDate === "function";
}

function parisDateParts(value: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: AD_CAMPAIGN_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(fields.year),
    month: Number(fields.month),
    day: Number(fields.day),
    hour: Number(fields.hour === "24" ? "0" : fields.hour),
    minute: Number(fields.minute),
    second: Number(fields.second),
  };
}

function isValidCivilDate(year: number, month: number, day: number) {
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day;
}

function parisMidnightAsUtc(year: number, month: number, day: number) {
  const utcMidnight = Date.UTC(year, month - 1, day);
  const offsetAt = (instant: number) => {
    const parts = parisDateParts(new Date(instant));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - instant;
  };

  // Re-evaluate the offset after conversion: this covers CET/CEST changes
  // without relying on the server's own timezone.
  let instant = utcMidnight - offsetAt(utcMidnight);
  instant = utcMidnight - offsetAt(instant);
  return new Date(instant);
}

export function formatAdDateInput(value: unknown, boundary: AdDateBoundary = "start"): string {
  if (!isTimestampLike(value)) return "";
  const timestamp = value.toDate();
  const date = boundary === "end" ? new Date(timestamp.getTime() - 1) : timestamp;
  if (Number.isNaN(date.getTime())) return "";

  const { year, month, day } = parisDateParts(date);
  const formattedMonth = String(month).padStart(2, "0");
  const formattedDay = String(day).padStart(2, "0");
  return `${year}-${formattedMonth}-${formattedDay}`;
}

export function parseAdDateInput(value: string, boundary: AdDateBoundary = "start"): Date | null {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day || !isValidCivilDate(year, month, day)) return null;

  if (boundary === "end") {
    const nextDay = new Date(Date.UTC(year, month - 1, day + 1));
    return parisMidnightAsUtc(nextDay.getUTCFullYear(), nextDay.getUTCMonth() + 1, nextDay.getUTCDate());
  }
  return parisMidnightAsUtc(year, month, day);
}

export function readAdPlacement(raw: FirestoreAdPlacement | undefined): AdPlacementForm {
  return {
    enabled: raw?.enabled === true,
    imageUrl: typeof raw?.image_url === "string" ? raw.image_url : "",
    destinationUrl: typeof raw?.destination_url === "string" ? raw.destination_url : "",
    startDate: formatAdDateInput(raw?.start_at, "start"),
    endDate: formatAdDateInput(raw?.end_at, "end"),
    frequencyCapHours: raw?.frequency_cap_hours != null ? String(raw.frequency_cap_hours) : "",
    impressions: typeof raw?.impressions === "number" ? raw.impressions : 0,
    clicks: typeof raw?.clicks === "number" ? raw.clicks : 0,
  };
}

export function createAdPlacementWrite<TTimestamp>(
  input: AdPlacementForm,
  options: {
    requiresFrequencyCap: boolean;
    createTimestamp: (date: Date) => TTimestamp;
  },
) {
  const startDate = parseAdDateInput(input.startDate, "start");
  const endDate = parseAdDateInput(input.endDate, "end");
  const frequencyCapHours = input.frequencyCapHours.trim();

  return {
    enabled: input.enabled,
    image_url: input.imageUrl.trim(),
    destination_url: input.destinationUrl.trim(),
    start_at: startDate ? options.createTimestamp(startDate) : null,
    end_at: endDate ? options.createTimestamp(endDate) : null,
    ...(options.requiresFrequencyCap
      ? { frequency_cap_hours: frequencyCapHours ? Number(frequencyCapHours) : null }
      : {}),
  };
}

export function isAdPlacement(value: unknown): value is AdPlacement {
  return typeof value === "string" && AD_PLACEMENTS.includes(value as AdPlacement);
}

export function getAdCampaignStatus(
  campaign: Pick<AdCampaignRecord, "published" | "startDate" | "endDate" | "status">,
  now = new Date(),
): AdCampaignStatus {
  if (!campaign.published || campaign.status === "disabled") return campaign.status === "disabled" ? "disabled" : "draft";
  const start = parseAdDateInput(campaign.startDate, "start");
  const end = parseAdDateInput(campaign.endDate, "end");
  if (!start || !end) return "draft";
  if (end.getTime() <= now.getTime()) return "ended";
  if (start.getTime() > now.getTime()) return "scheduled";
  return "active";
}

export function adCampaignsOverlap(
  left: Pick<AdCampaignRecord, "startDate" | "endDate">,
  right: Pick<AdCampaignRecord, "startDate" | "endDate">,
): boolean {
  const leftStart = parseAdDateInput(left.startDate, "start");
  const leftEnd = parseAdDateInput(left.endDate, "end");
  const rightStart = parseAdDateInput(right.startDate, "start");
  const rightEnd = parseAdDateInput(right.endDate, "end");
  if (!leftStart || !leftEnd || !rightStart || !rightEnd) return false;
  return leftStart.getTime() < rightEnd.getTime() && rightStart.getTime() < leftEnd.getTime();
}

// Click destination opening a screen of the app instead of a web page.
// Stored as a link to the app's own scheme (host proxiplay.com, which the
// Android app already accepts): an app version older than this choice hands
// it to the phone, which reopens ProxiPlay on that screen; a newer one opens
// the screen directly. Must stay in step with the app
// (lib/utils/ad_destination.dart, kAdAppScreens).
export const AD_APP_DESTINATION_PREFIX = "proxiplay://proxiplay.com/";
export const AD_APP_SCREENS = [
  { path: "parrainageCommercantPage", label: "Parrainage commerçant" },
  { path: "parrainageJoueurPage", label: "Parrainage joueur" },
  { path: "lotsJoueurPage", label: "Mes lots / gagnants" },
  { path: "favorisJoueurPage", label: "Favoris" },
  { path: "profilJoueurPage", label: "Profil" },
] as const;
export type AdAppScreen = (typeof AD_APP_SCREENS)[number]["path"];

export function adAppDestination(screen: AdAppScreen): string {
  return `${AD_APP_DESTINATION_PREFIX}${screen}`;
}

/** The app screen a destination opens, or null (web page, empty, unknown). */
export function adAppScreenOf(value: unknown): AdAppScreen | null {
  if (typeof value !== "string") return null;
  const destination = value.trim();
  if (!destination.startsWith(AD_APP_DESTINATION_PREFIX)) return null;
  const path = destination.slice(AD_APP_DESTINATION_PREFIX.length);
  return AD_APP_SCREENS.find((screen) => screen.path === path)?.path ?? null;
}

/** Empty (no action on tap), an http(s) page, or a listed app screen. */
export function isValidAdDestination(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const destination = value.trim();
  if (!destination) return true;
  if (adAppScreenOf(destination)) return true;
  try {
    const url = new URL(destination);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export const AD_INVALID_DESTINATION_MESSAGE =
  "La destination doit être une URL http(s) valide ou un écran de l’application.";

export function validateAdCampaign(input: AdCampaignInput): string | null {
  const imageUrl = input.imageUrl.trim();

  if (input.enabled && !imageUrl) {
    return "Une image est obligatoire pour activer une publicité.";
  }

  if (!isValidAdDestination(input.destinationUrl)) {
    return AD_INVALID_DESTINATION_MESSAGE;
  }

  if (input.startDate && input.endDate && input.endDate < input.startDate) {
    return "La date de fin doit être égale ou postérieure à la date de début.";
  }

  if (input.requiresFrequencyCap && input.frequencyCapHours.trim()) {
    const frequency = Number(input.frequencyCapHours);
    if (!Number.isInteger(frequency) || frequency < 0) {
      return "La fréquence doit être un nombre d’heures positif ou nul.";
    }
  }

  return null;
}

// Nature of a campaign, shown as the label above the Home banners.
// Campaigns created before this field are advertisements.
export const AD_COMMUNICATION_TYPES = ["advertisement", "discovery", "proxiplay_info"] as const;
export type AdCommunicationType = (typeof AD_COMMUNICATION_TYPES)[number];
export const DEFAULT_AD_COMMUNICATION_TYPE: AdCommunicationType = "advertisement";
export const AD_COMMUNICATION_LABEL: Record<AdCommunicationType, string> = {
  advertisement: "Publicité",
  discovery: "À découvrir",
  proxiplay_info: "Info ProxiPlay",
};
export const AD_COMMUNICATION_DESCRIPTION: Record<AdCommunicationType, string> = {
  advertisement: "Communication commerciale payante.",
  discovery: "Mise en avant gratuite d’un événement culturel, associatif ou local.",
  proxiplay_info: "Communication officielle de ProxiPlay.",
};

export function isAdCommunicationType(value: unknown): value is AdCommunicationType {
  return typeof value === "string" && (AD_COMMUNICATION_TYPES as readonly string[]).includes(value);
}

export function normalizeAdCommunicationType(value: unknown): AdCommunicationType {
  return isAdCommunicationType(value) ? value : DEFAULT_AD_COMMUNICATION_TYPE;
}

// "Libellé affiché dans l’application": free label, own to each campaign,
// shown in the app above the Home banners and on the opening ad. Empty or
// absent (older campaigns): "Publicité". The former communication type (no
// longer in the form, absent from every production campaign) only remains
// as a fallback for a campaign that would still carry one.
export const AD_DEFAULT_DISPLAY_LABEL = AD_COMMUNICATION_LABEL.advertisement;

// Short, so it never overflows in the app (same limit in the app, which also
// cuts a longer value).
export const AD_DISPLAY_LABEL_MAX_LENGTH = 24;

export function cleanAdDisplayLabel(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

// Length in characters (an emoji counts as one), never a control character.
export function isValidAdDisplayLabel(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== "string" || /[\u0000-\u001f\u007f]/.test(value)) return false;
  return [...cleanAdDisplayLabel(value)].length <= AD_DISPLAY_LABEL_MAX_LENGTH;
}

export function resolveAdDisplayLabel(displayLabel: unknown, communicationType: unknown): string {
  return cleanAdDisplayLabel(displayLabel) || AD_COMMUNICATION_LABEL[normalizeAdCommunicationType(communicationType)];
}
