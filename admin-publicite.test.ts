import assert from "node:assert/strict";
import test from "node:test";
import {
  AD_APP_SCREENS,
  adAppDestination,
  adAppScreenOf,
  adCampaignsOverlap,
  isValidAdDestination,
  createAdPlacementWrite,
  formatAdDateInput,
  getAdCampaignStatus,
  isAdPlacement,
  parseAdDateInput,
  readAdPlacement,
  validateAdCampaign,
} from "@/lib/admin/adCampaign";
import { getAdImageFormat, isAdImageRatioCompatible } from "@/lib/admin/adImageFormat";

const validCampaign = {
  enabled: true,
  imageUrl: "https://firebasestorage.googleapis.com/ad.png",
  destinationUrl: "https://example.com/offre",
  startDate: "2026-10-10",
  endDate: "2026-10-20",
  frequencyCapHours: "24",
  requiresFrequencyCap: true,
};

test("accepts a valid opening campaign", () => {
  assert.equal(validateAdCampaign(validCampaign), null);
});

test("requires an image before activating a campaign", () => {
  assert.equal(
    validateAdCampaign({ ...validCampaign, imageUrl: "  " }),
    "Une image est obligatoire pour activer une publicité.",
  );
});

test("rejects an invalid click destination", () => {
  assert.equal(
    validateAdCampaign({ ...validCampaign, destinationUrl: "javascript:alert(1)" }),
    "La destination doit être une URL http(s) valide ou un écran de l’application.",
  );
});

test("accepts a listed app screen as click destination, and only those", () => {
  const referral = adAppDestination("parrainageCommercantPage");
  assert.equal(referral, "proxiplay://proxiplay.com/parrainageCommercantPage");
  assert.equal(validateAdCampaign({ ...validCampaign, destinationUrl: referral }), null);
  assert.equal(adAppScreenOf(referral), "parrainageCommercantPage");
  for (const screen of AD_APP_SCREENS) {
    assert.equal(adAppScreenOf(adAppDestination(screen.path)), screen.path);
  }
  // Unknown screen, other host, game link, extra path or query: refused.
  for (const value of [
    "proxiplay://proxiplay.com/adminPage",
    "proxiplay://game/parrainageCommercantPage",
    "proxiplay://proxiplay.com/parrainageCommercantPage/x",
    "proxiplay://proxiplay.com/parrainageCommercantPage?x=1",
    "proxiplay://proxiplay.com/",
  ]) {
    assert.equal(adAppScreenOf(value), null, value);
    assert.equal(isValidAdDestination(value), false, value);
  }
  assert.equal(isValidAdDestination(""), true, "no action on tap");
  assert.equal(isValidAdDestination("https://example.com/offre"), true);
  assert.equal(adAppScreenOf("https://example.com/offre"), null);
});

test("accepts a zero opening frequency for every app opening", () => {
  assert.equal(
    validateAdCampaign({ ...validCampaign, frequencyCapHours: "0" }),
    null,
  );
});

test("rejects a negative opening frequency", () => {
  assert.equal(
    validateAdCampaign({ ...validCampaign, frequencyCapHours: "-1" }),
    "La fréquence doit être un nombre d’heures positif ou nul.",
  );
});

test("allows a one-day campaign and rejects a reversed campaign window", () => {
  assert.equal(validateAdCampaign({ ...validCampaign, startDate: "2026-10-20", endDate: "2026-10-20" }), null);
  assert.notEqual(validateAdCampaign({ ...validCampaign, startDate: "2026-10-20", endDate: "2026-10-19" }), null);
});

test("stores civil summer dates at Paris midnight and keeps the end date inclusive", () => {
  const start = parseAdDateInput("2026-07-14", "start");
  const end = parseAdDateInput("2026-07-14", "end");
  assert.equal(start?.toISOString(), "2026-07-13T22:00:00.000Z");
  assert.equal(end?.toISOString(), "2026-07-14T22:00:00.000Z");
  assert.equal(formatAdDateInput({ toDate: () => start! }, "start"), "2026-07-14");
  assert.equal(formatAdDateInput({ toDate: () => end! }, "end"), "2026-07-14");
});

test("stores civil winter dates at Paris midnight and keeps the end date inclusive", () => {
  const start = parseAdDateInput("2026-01-15", "start");
  const end = parseAdDateInput("2026-01-15", "end");
  assert.equal(start?.toISOString(), "2026-01-14T23:00:00.000Z");
  assert.equal(end?.toISOString(), "2026-01-15T23:00:00.000Z");
  assert.equal(formatAdDateInput({ toDate: () => start! }, "start"), "2026-01-15");
  assert.equal(formatAdDateInput({ toDate: () => end! }, "end"), "2026-01-15");
});

test("considers a campaign active through the full Paris end date", () => {
  const campaign = { ...validCampaign, id: "c", name: "Campagne", advertiser: "Annonceur", placement: "open" as const, sourceCampaignId: null, impressions: 0, clicks: 0, createdAt: null, updatedAt: null, enabled: true, published: true, status: "draft" as const, startDate: "2026-10-08", endDate: "2026-10-11" };
  assert.equal(getAdCampaignStatus(campaign, new Date("2026-10-11T21:59:59.999Z")), "active");
  assert.equal(getAdCampaignStatus(campaign, new Date("2026-10-11T22:00:00.000Z")), "ended");
});

test("allows a banner without opening-only frequency", () => {
  assert.equal(
    validateAdCampaign({ ...validCampaign, frequencyCapHours: "", requiresFrequencyCap: false }),
    null,
  );
});

function assertSaveThenReadPreservesCampaign(requiresFrequencyCap: boolean) {
  const form = {
    enabled: true,
    imageUrl: "https://firebasestorage.googleapis.com/ads/campaign.png",
    destinationUrl: "https://example.com/offre",
    startDate: "2026-10-10",
    endDate: "2026-10-20",
    frequencyCapHours: requiresFrequencyCap ? "24" : "",
    impressions: 12,
    clicks: 3,
  };

  const written = createAdPlacementWrite(form, {
    requiresFrequencyCap,
    createTimestamp: (date) => ({ toDate: () => date }),
  });
  const reloaded = readAdPlacement({
    ...written,
    impressions: form.impressions,
    clicks: form.clicks,
  });

  assert.deepEqual(reloaded, form);
}

test("save then reload preserves an opening campaign", () => {
  assertSaveThenReadPreservesCampaign(true);
});

test("save then reload preserves a Home banner campaign", () => {
  assertSaveThenReadPreservesCampaign(false);
});

test("campaign status distinguishes draft, scheduled, active, ended and disabled", () => {
  const base = { ...validCampaign, id: "c", name: "Campagne", advertiser: "Annonceur", placement: "open" as const, sourceCampaignId: null, impressions: 0, clicks: 0, createdAt: null, updatedAt: null, enabled: true, published: true, status: "draft" as const };
  assert.equal(getAdCampaignStatus({ ...base, startDate: "2026-10-20", endDate: "2026-10-30" }, new Date("2026-10-15")), "scheduled");
  assert.equal(getAdCampaignStatus({ ...base, startDate: "2026-10-10", endDate: "2026-10-20" }, new Date("2026-10-15")), "active");
  assert.equal(getAdCampaignStatus({ ...base, startDate: "2026-10-01", endDate: "2026-10-10" }, new Date("2026-10-15")), "ended");
  assert.equal(getAdCampaignStatus({ ...base, published: false, status: "disabled" }, new Date("2026-10-15")), "disabled");
});

test("overlapping campaigns on one placement are detected", () => {
  assert.equal(adCampaignsOverlap({ startDate: "2026-10-10", endDate: "2026-10-20" }, { startDate: "2026-10-19", endDate: "2026-10-30" }), true);
  assert.equal(adCampaignsOverlap({ startDate: "2026-10-10", endDate: "2026-10-20" }, { startDate: "2026-10-21", endDate: "2026-10-30" }), false);
});

test("accepts flexible 3:1 Home banner dimensions and warns on a vertical image", () => {
  assert.equal(getAdImageFormat("home_banner").ratioLabel, "3:1");
  assert.equal(isAdImageRatioCompatible("home_banner", 1200, 400), true);
  assert.equal(isAdImageRatioCompatible("home_banner", 1800, 600), true);
  assert.equal(isAdImageRatioCompatible("home_banner", 1080, 1920), false);
});

test("accepts the referral Home banner as an independent 3:1 placement", () => {
  assert.equal(isAdPlacement("home_banner_referral"), true);
  assert.equal(getAdImageFormat("home_banner_referral").ratioLabel, "3:1");
  assert.equal(isAdImageRatioCompatible("home_banner_referral", 1200, 400), true);
  assert.equal(isAdImageRatioCompatible("home_banner_referral", 1080, 1920), false);
});

test("accepts flexible 9:16 opening dimensions and warns on a banner", () => {
  assert.equal(getAdImageFormat("open").ratioLabel, "9:16");
  assert.equal(isAdImageRatioCompatible("open", 1080, 1920), true);
  assert.equal(isAdImageRatioCompatible("open", 2160, 3840), true);
  assert.equal(isAdImageRatioCompatible("open", 1200, 400), false);
});

test("formulaire : un seul champ « Libellé affiché dans l’application », plus de type de communication", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync("app/admin/publicite/page.tsx", "utf8");
  assert.equal(page.includes("Type de communication"), false, "ni sélecteur ni filtre de type");
  assert.equal(page.includes("communication_type"), false, "le formulaire n’envoie plus de type");
  assert.match(page, /Libellé affiché dans l’application<input value=\{form\.displayLabel\} maxLength=\{AD_DISPLAY_LABEL_MAX_LENGTH\}/);
  assert.match(page, /display_label: form\.displayLabel/);
  // Default for a new campaign, and copied by "Dupliquer" / "Relancer".
  assert.match(page, /displayLabel: AD_DEFAULT_DISPLAY_LABEL \}/);
  assert.match(page, /displayLabel: campaign\.displayLabel \?\? resolveAdDisplayLabel\(null, campaign\.communicationType\)/);
  const { AD_DEFAULT_DISPLAY_LABEL, resolveAdDisplayLabel } = await import("@/lib/admin/adCampaign");
  assert.equal(AD_DEFAULT_DISPLAY_LABEL, "Publicité");
  assert.equal(resolveAdDisplayLabel(undefined, undefined), "Publicité", "campagne existante sans libellé");
});
