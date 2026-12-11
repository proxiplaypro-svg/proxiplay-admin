"use client";

import { PrizeWinnerEmailPanel } from "@/components/admin/PrizeWinnerEmailPanel";

export default function AdminPrizeWinnerEmailPage() {
  return (
    <section className="min-h-full bg-[#F7F7F5]">
      <div className="mx-auto grid max-w-[1440px] gap-6">
        <div>
          <h1 className="text-[22px] font-medium tracking-[-0.02em] text-[#1a1a1a]">Email gagnant</h1>
          <p className="mt-1 text-[14px] text-[#666]">
            Email envoyé automatiquement au joueur qui gagne un lot. Deux modèles, choisis selon le réglage « Qui remet le
            lot » du jeu : lot remis par le commerçant, ou lot remis par ProxiPlay. Texte brut, sauts de ligne conservés.
            Les variables entre accolades sont remplacées à l&apos;envoi ; le code {"{{code}}"} est obligatoire.
          </p>
        </div>
        <PrizeWinnerEmailPanel />
      </div>
    </section>
  );
}
