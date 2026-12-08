import { NextRequest, NextResponse } from "next/server";
import { getQrDb } from "@/lib/qr/qrDb";
import { assertIsAdminRequest, handleAdminAuthError } from "@/lib/firebase/adminAuth";
import {
  qrCampaignErrorResponse,
  createQrCampaign,
  listProspectionCampaignNames,
  listQrCampaignsWithTotals,
} from "@/lib/qr/qrCampaignAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function failure(error: unknown) {
  return qrCampaignErrorResponse(error, handleAdminAuthError, "qr-campaigns");
}

export async function GET(request: NextRequest) {
  try {
    await assertIsAdminRequest(request);
    const db = getQrDb();
    // Noms des campagnes de prospection : simple aide a la saisie ; leur
    // lecture ne doit jamais empecher l'affichage des campagnes.
    const [campaigns, prospectionCampaigns] = await Promise.all([
      listQrCampaignsWithTotals(db),
      listProspectionCampaignNames(db).catch((error: unknown) => {
        console.error("[qr-campaigns] noms de prospection illisibles", error instanceof Error ? error.message : error);
        return [] as string[];
      }),
    ]);
    return NextResponse.json({ campaigns, prospectionCampaigns });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await assertIsAdminRequest(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Données invalides." }, { status: 400 });
    const campaign = await createQrCampaign(getQrDb(), body, admin.email ?? admin.uid);
    return NextResponse.json({ campaign }, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}
