"use client";

import Link from "next/link";
import { CopyLinkButton } from "@/components/admin/qr/CopyLinkButton";
import { QR_CHANNEL_LABELS, QR_KIND_LABELS, QR_STATUS_LABELS } from "@/lib/admin/qrCampaigns";
import type { QrCampaignListItem } from "@/lib/qr/qrCampaignAdmin";

const STATUS_STYLES: Record<string, string> = {
  active: "bg-[#EAF3DE] text-[#3B6D11]",
  draft: "bg-[#F1EFE8] text-[#666]",
  paused: "bg-[#FAEEDA] text-[#854F0B]",
  archived: "bg-[#F1EFE8] text-[#999]",
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric" });
}

/**
 * Tableau des campagnes et liens. « Ouvertures » = ouvertures enregistrées de
 * l'URL depuis la création (hors robots, rafales et hors période), jamais des
 * visiteurs uniques. Le conteneur défile horizontalement sur mobile : la page
 * elle-même ne déborde pas.
 */
export function CampaignTable({ campaigns, loading }: { campaigns: QrCampaignListItem[]; loading: boolean }) {
  return (
    <div data-testid="campaign-table" className="rounded-[12px] border border-[#E8E8E4] bg-white" style={{ overflowX: "auto", maxWidth: "100%" }}>
      <table className="w-full min-w-[860px] text-[13px]">
        <thead>
          <tr className="border-b border-[#E8E8E4] text-left text-[11px] uppercase tracking-[0.06em] text-[#999]">
            <th className="px-4 py-3 font-medium">Campagne</th>
            <th className="px-4 py-3 font-medium">Type</th>
            <th className="px-4 py-3 font-medium">Canal</th>
            <th className="px-4 py-3 font-medium">URL publique</th>
            <th className="px-4 py-3 font-medium">Destination</th>
            <th className="px-4 py-3 font-medium">Statut</th>
            <th className="px-4 py-3 font-medium">Créée le</th>
            <th className="px-4 py-3 text-right font-medium" title="Ouvertures enregistrées depuis la création, pas des visiteurs uniques">Ouvertures</th>
          </tr>
        </thead>
        <tbody>
          {loading ? <tr><td colSpan={8} className="px-4 py-8 text-center text-[#666]">Chargement...</td></tr> : null}
          {!loading && !campaigns.length ? <tr><td colSpan={8} className="px-4 py-8 text-center text-[#999]">Aucune campagne pour le moment.</td></tr> : null}
          {!loading && campaigns.map((campaign) => (
            <tr key={campaign.id} data-testid="campaign-row" data-campaign-id={campaign.id} className="border-b border-[#F0F0EC] align-top last:border-b-0">
              <td className="px-4 py-3">
                <Link href={`/admin/qr-campaigns/${campaign.id}`} className="font-medium text-[#1a1a1a] underline">{campaign.name}</Link>
                <span className="block text-[11px] text-[#999]">{campaign.id}</span>
                {campaign.prospectionCampaign ? <span className="block text-[11px] text-[#666]">Prospection : {campaign.prospectionCampaign}</span> : null}
              </td>
              <td className="px-4 py-3" data-testid="campaign-kind">
                {QR_KIND_LABELS[campaign.kind]}
                {campaign.kind === "qr" ? (
                  <Link href={`/admin/qr-campaigns/${campaign.id}#qr-code`} className="block text-[11px] text-[#639922] underline">QR code (PNG)</Link>
                ) : null}
              </td>
              <td className="px-4 py-3">{QR_CHANNEL_LABELS[campaign.channel]}</td>
              <td className="px-4 py-3">
                <code className="block text-[12px]">{campaign.publicUrl}</code>
                <span className="mt-1 inline-block"><CopyLinkButton value={campaign.publicUrl} label="Copier" /></span>
              </td>
              <td className="max-w-[220px] truncate px-4 py-3 text-[#666]" title={campaign.destinationUrl}>{campaign.destinationUrl}</td>
              <td className="px-4 py-3">
                <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] ${STATUS_STYLES[campaign.status] ?? ""}`}>{QR_STATUS_LABELS[campaign.status]}</span>
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-[#666]">{formatDate(campaign.createdAt)}</td>
              <td className="px-4 py-3 text-right font-medium" data-testid="campaign-opens">
                {campaign.opensTotal === null ? <span title="Total momentanément illisible">—</span> : campaign.opensTotal.toLocaleString("fr-FR")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
