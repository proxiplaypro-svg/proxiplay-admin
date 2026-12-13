"use client";

import { useState } from "react";
import {
  DEFAULT_PRIZE_WINNER_EMAILS,
  PRIZE_WINNER_EMAIL_KIND_LABELS,
  type PrizeWinnerEmailDraft,
  type PrizeWinnerEmailKind,
} from "@/lib/admin/prizeWinnerEmail";
import { loadPrizeWinnerEmailTemplates } from "@/lib/admin/prizeWinnerEmailClient";
import { PrizeWinnerEmailPreview, PrizeWinnerEmailTextFields } from "@/components/admin/PrizeWinnerEmailFields";

export type GameWinnerEmailValue = PrizeWinnerEmailDraft & { enabled: boolean };

export const emptyGameWinnerEmail: GameWinnerEmailValue = { enabled: false, subject: "", body: "" };

/** Texte de depart : le modele actif du type de lot, sinon le texte par defaut. */
async function startingText(kind: PrizeWinnerEmailKind): Promise<PrizeWinnerEmailDraft> {
  try {
    const templates = await loadPrizeWinnerEmailTemplates();
    const template = templates[kind];
    if (template?.enabled) return { subject: template.subject, body: template.body };
  } catch {
    // Modeles illisibles : on part du texte par defaut.
  }
  return { ...DEFAULT_PRIZE_WINNER_EMAILS[kind] };
}

/**
 * Email propre a un jeu ou a un defi (champ winner_email). Decoche : il envoie
 * le modele de son type de lot (page « Email gagnant »).
 */
export function GameWinnerEmailFields({ value, onChange, kind, disabled = false, target = "jeu", previewValues }: {
  value: GameWinnerEmailValue;
  onChange: (value: GameWinnerEmailValue) => void;
  kind: PrizeWinnerEmailKind;
  disabled?: boolean;
  target?: "jeu" | "défi";
  previewValues?: Partial<Record<string, string>>;
}) {
  const [loading, setLoading] = useState(false);
  const modelTitle = PRIZE_WINNER_EMAIL_KIND_LABELS[kind].title;

  const toggle = async (enabled: boolean) => {
    if (!enabled || value.subject.trim() || value.body.trim()) {
      onChange({ ...value, enabled });
      return;
    }
    setLoading(true);
    try {
      onChange({ ...(await startingText(kind)), enabled: true });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid gap-4">
      <label className="flex items-start gap-2 text-[13px] text-[#1A1A1A]">
        <input
          type="checkbox"
          className="mt-[3px] h-4 w-4 rounded border-[#D7D7D2]"
          checked={value.enabled}
          disabled={disabled || loading}
          onChange={(event) => void toggle(event.target.checked)}
        />
        <span>
          Personnaliser l&apos;email envoyé au gagnant de ce {target}
          <span className="block text-[12px] text-[#666666]">
            {loading
              ? "Chargement du texte de départ…"
              : `Décoché : ce ${target} envoie le modèle « ${modelTitle} » de la page Email gagnant.`}
          </span>
        </span>
      </label>

      {value.enabled ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="grid content-start gap-4">
            <PrizeWinnerEmailTextFields
              draft={value}
              bodyRows={10}
              onChange={(patch) => onChange({ ...value, ...patch })}
            />
          </div>
          <PrizeWinnerEmailPreview
            draft={value}
            values={previewValues}
            footer={`Ce texte remplace le modèle pour ${target === "jeu" ? "les gagnants de ce jeu" : "le gagnant de ce défi"} uniquement. S'il devient invalide, le modèle est envoyé.`}
          />
        </div>
      ) : null}
    </div>
  );
}
