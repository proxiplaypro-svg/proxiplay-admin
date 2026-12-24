"use client";

import { MobileVersioningPanel } from "@/components/admin/MobileVersioningPanel";

export default function AdminMobileVersioningPage() {
  return (
    <section className="min-h-full bg-[#F7F7F5]">
      <div className="mx-auto grid max-w-[1100px] gap-6">
        <div>
          <h1 className="text-[22px] font-medium tracking-[-0.02em] text-[#1a1a1a]">Mises à jour de l&apos;app</h1>
          <p className="mt-1 text-[14px] text-[#666]">
            Un seul réglage pour Android et iOS. Procédure conseillée : publier la version sur les deux stores, vérifier
            qu&apos;elle est téléchargeable, renseigner d&apos;abord la dernière version (invitation), puis quelques jours
            plus tard la version minimale (mise à jour obligatoire).
          </p>
        </div>
        <MobileVersioningPanel />
      </div>
    </section>
  );
}
