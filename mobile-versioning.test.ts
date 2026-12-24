import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  compareVersions,
  describeMobileVersioning,
  formFromMobileVersioning,
  mobileVersioningPayload,
  raisesForcedVersion,
  validateMobileVersioning,
  type MobileVersioningForm,
} from "./lib/admin/mobileVersioning";

const base: MobileVersioningForm = {
  enabled: true, latestVersion: "1.1.5", minSupportedVersion: "1.1.4",
  androidStoreUrl: "https://play.google.com/store/apps/details?id=x", iosStoreUrl: "https://apps.apple.com/app/id1",
  updateTitle: "", updateMessage: "", forceTitle: "", forceMessage: "", remindLaterHours: "",
};

test("comparaison des versions comme l'app", () => {
  assert.equal(compareVersions("1.1.4", "1.1.5"), -1);
  assert.equal(compareVersions("1.1.10", "1.1.9"), 1);
  assert.equal(compareVersions("1.2.0", "1.2.0"), 0);
});

test("validation", () => {
  assert.deepEqual(validateMobileVersioning(base), []);
  assert.ok(validateMobileVersioning({ ...base, latestVersion: "1.1.5+77" }).length > 0);
  assert.ok(validateMobileVersioning({ ...base, minSupportedVersion: "1.1.6" }).some((e) => e.includes("dépasser")));
  assert.ok(validateMobileVersioning({ ...base, iosStoreUrl: "" }).some((e) => e.includes("App Store")));
  assert.ok(validateMobileVersioning({ ...base, androidStoreUrl: "http://x" }).some((e) => e.includes("Google Play")));
  assert.ok(validateMobileVersioning({ ...base, remindLaterHours: "0" }).length > 0);
  assert.deepEqual(validateMobileVersioning({ ...base, remindLaterHours: "48" }), []);
});

test("confirmation demandée seulement quand on bloque davantage de versions", () => {
  const off = { ...base, enabled: false };
  assert.equal(raisesForcedVersion(off, base), true);
  assert.equal(raisesForcedVersion(base, { ...base, latestVersion: "1.1.6" }), false);
  assert.equal(raisesForcedVersion(base, { ...base, minSupportedVersion: "1.1.5" }), true);
  assert.equal(raisesForcedVersion({ ...base, minSupportedVersion: "1.1.5" }, base), false);
  assert.equal(raisesForcedVersion(base, off), false);
});

test("textes vides retirés du document (sinon fenêtre sans titre)", () => {
  const REMOVE = Symbol("remove");
  const payload = mobileVersioningPayload({ ...base, forceTitle: "  ", updateMessage: "Nouveautés" }, REMOVE);
  assert.equal(payload.force_title, REMOVE);
  assert.equal(payload.update_title, REMOVE);
  assert.equal(payload.update_message, "Nouveautés");
  assert.equal(payload.remind_later_hours, 24);
  assert.equal(payload.min_supported_version, "1.1.4");
});

test("lecture du document et phrase d'état", () => {
  const form = formFromMobileVersioning({ enabled: true, latest_version: "1.1.5", min_supported_version: "1.1.4", remind_later_hours: 12 });
  assert.equal(form.remindLaterHours, "12");
  assert.match(describeMobileVersioning(form), /inférieures à 1\.1\.4 : bloquées.*1\.1\.4 à moins de 1\.1\.5 : invitées/);
  assert.match(describeMobileVersioning(formFromMobileVersioning(undefined)), /^Désactivé/);
  assert.match(describeMobileVersioning({ ...base, latestVersion: "" }), /^Incomplet/);
});

test("écran branché : menu, double confirmation, désactivation d'urgence", () => {
  const panel = readFileSync("components/admin/MobileVersioningPanel.tsx", "utf8");
  assert.match(panel, /doc\(db, "app_config", "mobile_versioning"\)/);
  assert.match(panel, /forcing && !storesConfirmed/);
  assert.match(panel, /window\.confirm/);
  assert.match(panel, /Désactiver tout de suite/);
  assert.match(panel, /mobileVersioningPayload\(form, deleteField\(\)\)/);
  assert.match(readFileSync("components/admin/Sidebar.tsx", "utf8"), /href: "\/admin\/mises-a-jour"/);
});
