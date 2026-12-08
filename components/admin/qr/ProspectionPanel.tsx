"use client";

import type { ProspectionCampaignStats } from "@/lib/qr/qrCampaignAdmin";

function Metric({ label, value, help }: { label: string; value: number; help: string }) {
  return (
    <div className="rounded-[10px] bg-[#F7F7F5] px-3 py-2">
      <p className="text-[11px] text-[#666]">{label}</p>
      <p className="text-[20px] font-medium">{value.toLocaleString("fr-FR")}</p>
      <p className="text-[10.5px] text-[#999]">{help}</p>
    </div>
  );
}

/**
 * Indicateurs du module Prospection, affichés À PART des ouvertures du lien.
 * Ils portent sur les prospects contactés par les envois groupés portant ce
 * nom de campagne ; aucune ouverture n'est rattachée à un prospect.
 */
export function ProspectionPanel({ name, stats, error }: { name: string | null; stats: ProspectionCampaignStats | null; error?: string | null }) {
  return (
    <div data-testid="prospection-panel" className="grid gap-3 rounded-[12px] border border-[#E8E8E4] bg-white p-5">
      <div>
        <h2 className="text-[15px] font-medium">Prospection</h2>
        <p className="text-[12px] text-[#666]">
          Données du module Prospection, distinctes des ouvertures du lien : un clic n’est jamais attribué à un
          commerçant ni à un prospect.
        </p>
      </div>
      {!name ? (
        <p className="text-[12px] text-[#999]" data-testid="prospection-none">Aucune campagne de prospection rattachée.</p>
      ) : error ? (
        <p role="alert" className="text-[12px] text-[#C0392B]">{error}</p>
      ) : !stats ? (
        <p className="text-[12px] text-[#666]">Chargement...</p>
      ) : (
        <>
          <p className="text-[12px]">Campagne de prospection : <strong>{stats.name}</strong> · {stats.batches} lot{stats.batches > 1 ? "s" : ""} d’envoi</p>
          {stats.batches === 0 ? (
            <p className="text-[12px] text-[#999]" data-testid="prospection-empty">
              Aucun envoi groupé ne porte encore ce nom. Saisissez-le dans « Nom de campagne » lors de l’envoi groupé.
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="prospection-metrics">
            <Metric label="E-mails envoyés" value={stats.emailsSent} help="Envois groupés marqués « envoyé »" />
            <Metric label="Prospects contactés" value={stats.prospectsContacted} help="Prospects distincts" />
            <Metric label="Réponses" value={stats.replies} help="Statut actuel Répondu, RDV ou Client" />
            <Metric label="Conversions" value={stats.conversions} help="Statut actuel Client ou enseigne rattachée" />
          </div>
          {stats.truncated ? <p className="text-[11px] text-[#854F0B]">Volume élevé : chiffres minimaux (plafonds de lecture atteints).</p> : null}
        </>
      )}
    </div>
  );
}
