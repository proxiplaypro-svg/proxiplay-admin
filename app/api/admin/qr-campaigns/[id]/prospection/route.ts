import { NextRequest, NextResponse } from "next/server";
import { getQrDb } from "@/lib/qr/qrDb";
import { assertIsAdminRequest, handleAdminAuthError } from "@/lib/firebase/adminAuth";
import { getProspectionCampaignStats, getQrCampaign, qrCampaignErrorResponse } from "@/lib/qr/qrCampaignAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

// Indicateurs du module Prospection pour la campagne de prospection rattachee
// (lecture seule). Distincts des ouvertures du lien : aucun clic n'est
// attribue a un commercant.
export async function GET(request: NextRequest, context: Context) {
  try {
    await assertIsAdminRequest(request);
    const { id } = await context.params;
    const db = getQrDb();
    const campaign = await getQrCampaign(db, id);
    if (!campaign.prospectionCampaign) return NextResponse.json({ prospection: null });
    return NextResponse.json({ prospection: await getProspectionCampaignStats(db, campaign.prospectionCampaign) });
  } catch (error) {
    return qrCampaignErrorResponse(error, handleAdminAuthError, "qr-campaigns/prospection");
  }
}
