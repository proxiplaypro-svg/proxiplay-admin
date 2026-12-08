"use client";

import { useCallback, useEffect, useState } from "react";
import { CampaignTable } from "@/components/admin/qr/CampaignTable";
import {
  DEFAULT_APP_DESTINATION,
  QR_CAMPAIGN_CHANNELS,
  QR_CAMPAIGN_KINDS,
  QR_CHANNEL_LABELS,
  QR_KIND_LABELS,
  QR_STATUS_LABELS,
  QR_VANITY_SLUGS,
  isValidQrCampaignId,
  qrPublicUrl,
  validateProspectionCampaignName,
  validateQrDestination,
  validateQrSlug,
  type QrCampaignChannel,
  type QrCampaignKind,
} from "@/lib/admin/qrCampaigns";
import type { QrCampaignListItem } from "@/lib/qr/qrCampaignAdmin";
import { qrApi, qrApiError } from "@/lib/qr/qrCampaignClient";

const input = "h-[38px] rounded-[8px] border border-[#E8E8E4] bg-[#F7F7F5] px-3 text-[12.5px] text-[#1A1A1A] outline-none";
const EMPTY = {
  id: "", name: "", slug: "", destinationUrl: DEFAULT_APP_DESTINATION, channel: "autre" as QrCampaignChannel,
  kind: "qr" as QrCampaignKind, prospectionCampaign: "", launchAt: "",
};

export default function QrCampaignsPage() {
  const [campaigns, setCampaigns] = useState<QrCampaignListItem[]>([]);
  const [prospectionNames, setProspectionNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await qrApi("/api/admin/qr-campaigns");
      if (!response.ok) throw new Error(await qrApiError(response, "Impossible de charger les campagnes."));
      const body = (await response.json()) as { campaigns: QrCampaignListItem[]; prospectionCampaigns?: string[] };
      setCampaigns(body.campaigns);
      setProspectionNames(body.prospectionCampaigns ?? []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Impossible de charger les campagnes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const create = async () => {
    if (!form) return;
    const problem = !isValidQrCampaignId(form.id)
      ? "Identifiant invalide : minuscules, chiffres et _, 3 à 40 caractères (ex. bus_dunkerque)."
      : !form.name.trim() ? "Nom obligatoire."
      : validateQrSlug(form.slug) ?? validateQrDestination(form.destinationUrl) ?? validateProspectionCampaignName(form.prospectionCampaign);
    setFormError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const response = await qrApi("/api/admin/qr-campaigns", {
        method: "POST",
        body: JSON.stringify({ ...form, launchAt: form.launchAt || null, prospectionCampaign: form.prospectionCampaign.trim() || null }),
      });
      if (!response.ok) throw new Error(await qrApiError(response, "Création impossible."));
      setForm(null);
      await load();
    } catch (createError) {
      setFormError(createError instanceof Error ? createError.message : "Création impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="min-h-full bg-[#F7F7F5]">
      <div className="mx-auto grid max-w-[1100px] gap-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-medium">Campagnes &amp; liens</h1>
            <p className="mt-1 max-w-[760px] text-sm text-[#666]">
              Une URL courte et stable par campagne : encodée dans un QR code (bus, flyers, affiches…) ou envoyée
              comme lien cliquable (e-mail, SMS, réseaux sociaux), puis redirigée vers sa destination. Les chiffres
              sont des <strong>ouvertures</strong> de cette URL, sans cookie ni identifiant : ni visiteurs uniques, ni
              téléchargements, ni installations.
            </p>
          </div>
          <button type="button" onClick={() => { setForm(EMPTY); setFormError(null); }} className="rounded bg-[#639922] px-4 py-2 text-sm text-white">
            Nouvelle campagne
          </button>
        </div>

        {form ? (
          <div className="grid gap-3 rounded-[12px] border border-[#E8E8E4] bg-white p-5" data-testid="qr-campaign-form">
            <h2 className="text-[15px] font-medium">Nouvelle campagne</h2>
            <div className="grid gap-3 md:grid-cols-2">
              <fieldset className="flex flex-col gap-1 md:col-span-2"><legend className="text-[11px] text-[#666]">Type</legend>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Type">
                  {QR_CAMPAIGN_KINDS.map((kind) => (
                    <label key={kind} className={`flex cursor-pointer items-center gap-2 rounded-[8px] border px-3 py-2 text-[12.5px] ${form.kind === kind ? "border-[#639922] bg-[#EAF3DE]" : "border-[#E8E8E4] bg-white"}`}>
                      <input type="radio" name="kind" value={kind} checked={form.kind === kind}
                        onChange={() => setForm({ ...form, kind, channel: kind === "link" && form.channel === "autre" ? "email" : form.channel })} />
                      {QR_KIND_LABELS[kind]}
                    </label>
                  ))}
                </div>
                <span className="text-[11px] text-[#999]">
                  {form.kind === "qr" ? "Le QR code (PNG) sera disponible sur la fiche de la campagne." : "Lien à copier dans vos e-mails, SMS ou publications ; pas de QR code."}
                </span>
              </fieldset>
              <label className="flex flex-col gap-1"><span className="text-[11px] text-[#666]">Identifiant (définitif)</span>
                <input aria-label="Identifiant" className={input} value={form.id} placeholder={form.kind === "qr" ? "bus_dunkerque" : "prospection_2026_12"} onChange={(e) => setForm({ ...form, id: e.target.value.trim() })} /></label>
              <label className="flex flex-col gap-1"><span className="text-[11px] text-[#666]">Nom</span>
                <input aria-label="Nom" className={input} value={form.name} placeholder={form.kind === "qr" ? "Bus Dunkerque" : "Prospection commerçants – décembre 2026"} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label className="flex flex-col gap-1"><span className="text-[11px] text-[#666]">Chemin public (définitif)</span>
                <input aria-label="Chemin" className={input} value={form.slug} placeholder="bus" onChange={(e) => setForm({ ...form, slug: e.target.value.trim().toLowerCase() })} />
                <span className="text-[11px] text-[#999]">{form.kind === "qr" ? "URL du QR code" : "Lien à partager"} : {form.slug ? qrPublicUrl(form.slug) : "—"}
                  {form.slug && !QR_VANITY_SLUGS.includes(form.slug) ? "" : form.slug ? " (chemin court déclaré sur le site)" : ""}</span></label>
              <label className="flex flex-col gap-1"><span className="text-[11px] text-[#666]">Canal</span>
                <select aria-label="Canal" className={input} value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value as QrCampaignChannel })}>
                  {QR_CAMPAIGN_CHANNELS.map((channel) => <option key={channel} value={channel}>{QR_CHANNEL_LABELS[channel]}</option>)}
                </select></label>
              <label className="flex flex-col gap-1 md:col-span-2"><span className="text-[11px] text-[#666]">Destination</span>
                <input aria-label="Destination" className={input} value={form.destinationUrl} onChange={(e) => setForm({ ...form, destinationUrl: e.target.value })} /></label>
              <label className="flex flex-col gap-1"><span className="text-[11px] text-[#666]">Campagne de prospection (facultatif)</span>
                <input aria-label="Campagne de prospection" className={input} list="prospection-campaign-names" value={form.prospectionCampaign}
                  placeholder="Nom saisi lors de l’envoi groupé" onChange={(e) => setForm({ ...form, prospectionCampaign: e.target.value })} />
                <datalist id="prospection-campaign-names">
                  {prospectionNames.map((name) => <option key={name} value={name} />)}
                </datalist>
                <span className="text-[11px] text-[#999]">Affiche à part les e-mails envoyés, réponses et conversions de la Prospection.</span></label>
              <label className="flex flex-col gap-1"><span className="text-[11px] text-[#666]">Lancement (heure de Paris, facultatif)</span>
                <input aria-label="Lancement" type="datetime-local" className={input} value={form.launchAt} onChange={(e) => setForm({ ...form, launchAt: e.target.value })} /></label>
            </div>
            <p className="text-[11px] text-[#999]">La campagne est créée « {QR_STATUS_LABELS.draft} » : activez-la depuis sa fiche au lancement.</p>
            {formError ? <p role="alert" className="text-[12px] text-[#C0392B]">{formError}</p> : null}
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => void create()} className="rounded-[8px] bg-[#639922] px-4 py-2 text-[12px] font-medium text-white disabled:opacity-50">
                {busy ? "Création..." : "Créer la campagne"}
              </button>
              <button type="button" disabled={busy} onClick={() => setForm(null)} className="rounded-[8px] border border-[#E8E8E4] bg-white px-4 py-2 text-[12px] text-[#666]">Annuler</button>
            </div>
          </div>
        ) : null}

        {error ? <p role="alert" className="feedback error">{error}</p> : null}
        <CampaignTable campaigns={campaigns} loading={loading} />
      </div>
    </section>
  );
}
