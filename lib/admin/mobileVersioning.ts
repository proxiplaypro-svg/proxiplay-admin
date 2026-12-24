// Réglage des mises à jour de l'application mobile : document
// app_config/mobile_versioning, lu par l'app (lib/services/app_update_service.dart,
// depuis la 1.1.0). Un seul réglage pour Android et iOS.
//  - latest_version : en dessous, fenêtre « Mise à jour disponible » (fermable).
//  - min_supported_version : en dessous, fenêtre « Mise à jour requise » qui
//    bloque l'app (seul bouton : ouvrir le store).
// L'app compare seulement le numéro de version (« 1.1.5 », sans le build).

export type MobileVersioningForm = {
  enabled: boolean;
  latestVersion: string;
  minSupportedVersion: string;
  androidStoreUrl: string;
  iosStoreUrl: string;
  updateTitle: string;
  updateMessage: string;
  forceTitle: string;
  forceMessage: string;
  remindLaterHours: string;
};

export const DEFAULT_UPDATE_TITLE = "Mise à jour disponible";
export const DEFAULT_FORCE_TITLE = "Mise à jour requise";
export const DEFAULT_FORCE_MESSAGE =
  "Votre version de Proxiplay n’est plus compatible. Veuillez mettre à jour l’application pour continuer.";

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function formFromMobileVersioning(data: Record<string, unknown> | undefined): MobileVersioningForm {
  const d = data ?? {};
  const hours = d.remind_later_hours;
  return {
    enabled: d.enabled === true,
    latestVersion: text(d.latest_version),
    minSupportedVersion: text(d.min_supported_version),
    androidStoreUrl: text(d.android_store_url),
    iosStoreUrl: text(d.ios_store_url),
    updateTitle: text(d.update_title),
    updateMessage: text(d.update_message),
    forceTitle: text(d.force_title),
    forceMessage: text(d.force_message),
    remindLaterHours: typeof hours === "number" && hours > 0 ? String(hours) : "",
  };
}

const VERSION = /^\d+\.\d+\.\d+$/;

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

const isHttps = (value: string) => {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
};

export function validateMobileVersioning(form: MobileVersioningForm): string[] {
  const errors: string[] = [];
  const latest = form.latestVersion.trim();
  const min = form.minSupportedVersion.trim();
  if (!VERSION.test(latest)) errors.push("Dernière version : format attendu 1.1.5.");
  if (!VERSION.test(min)) errors.push("Version minimale : format attendu 1.1.4.");
  if (VERSION.test(latest) && VERSION.test(min) && compareVersions(min, latest) > 0) {
    errors.push("La version minimale ne peut pas dépasser la dernière version.");
  }
  for (const [label, url] of [["Google Play", form.androidStoreUrl], ["App Store", form.iosStoreUrl]] as const) {
    if (!isHttps(url.trim())) errors.push(`Lien ${label} : une adresse https est obligatoire.`);
  }
  const hours = form.remindLaterHours.trim();
  if (hours && !(/^\d+$/.test(hours) && Number(hours) >= 1 && Number(hours) <= 720)) {
    errors.push("Rappel : un nombre d'heures entre 1 et 720.");
  }
  if (form.updateTitle.length > 80 || form.forceTitle.length > 80) errors.push("Titres : 80 caractères au plus.");
  if (form.updateMessage.length > 400 || form.forceMessage.length > 400) errors.push("Messages : 400 caractères au plus.");
  return errors;
}

// Le nouvel enregistrement bloque-t-il plus de versions qu'avant ? Il faut
// alors une confirmation explicite (version disponible sur les deux stores).
export function raisesForcedVersion(before: MobileVersioningForm, after: MobileVersioningForm): boolean {
  if (!after.enabled || !VERSION.test(after.minSupportedVersion.trim())) return false;
  if (!before.enabled || !VERSION.test(before.minSupportedVersion.trim())) return true;
  return compareVersions(after.minSupportedVersion.trim(), before.minSupportedVersion.trim()) > 0;
}

// Un texte vide est retiré du document (valeur `remove`, deleteField() côté
// page) : l'app n'applique son texte par défaut que si le champ est absent ;
// une chaîne vide donnerait une fenêtre sans titre.
export function mobileVersioningPayload(form: MobileVersioningForm, remove: unknown): Record<string, unknown> {
  const hours = form.remindLaterHours.trim();
  const optional = (value: string) => (value.trim() ? value.trim() : remove);
  return {
    enabled: form.enabled,
    latest_version: form.latestVersion.trim(),
    min_supported_version: form.minSupportedVersion.trim(),
    android_store_url: form.androidStoreUrl.trim(),
    ios_store_url: form.iosStoreUrl.trim(),
    update_title: optional(form.updateTitle),
    update_message: optional(form.updateMessage),
    force_title: optional(form.forceTitle),
    force_message: optional(form.forceMessage),
    remind_later_hours: hours ? Number(hours) : 24,
  };
}

// Phrase d'état affichée en haut de l'écran.
export function describeMobileVersioning(form: MobileVersioningForm): string {
  if (!form.enabled) return "Désactivé : aucune fenêtre de mise à jour n'est affichée.";
  const latest = form.latestVersion.trim();
  const min = form.minSupportedVersion.trim();
  if (!VERSION.test(latest) || !VERSION.test(min)) return "Incomplet : l'application n'affiche rien tant que les deux versions ne sont pas renseignées.";
  const forced = `Versions inférieures à ${min} : bloquées (mise à jour obligatoire).`;
  const invited = compareVersions(min, latest) < 0 ? ` Versions de ${min} à moins de ${latest} : invitées à mettre à jour.` : "";
  return forced + invited;
}
