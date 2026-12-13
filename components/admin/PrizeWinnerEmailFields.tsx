"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  insertPlaceholder,
  PRIZE_WINNER_EMAIL_BODY_MAX,
  PRIZE_WINNER_EMAIL_PLACEHOLDERS,
  PRIZE_WINNER_EMAIL_SUBJECT_MAX,
  renderPrizeWinnerEmail,
  validatePrizeWinnerEmailDraft,
  type PrizeWinnerEmailDraft,
} from "@/lib/admin/prizeWinnerEmail";

type Field = "subject" | "body";

const inputClass = "w-full rounded-[8px] border border-[#E0E0DA] bg-white px-3 py-2 text-[13px] text-[#1A1A1A] outline-none focus:border-[#639922]";

/** Objet, variables cliquables, corps et erreurs de validation. */
export function PrizeWinnerEmailTextFields({ draft, onChange, bodyRows = 12 }: {
  draft: PrizeWinnerEmailDraft;
  onChange: (patch: Partial<PrizeWinnerEmailDraft>) => void;
  bodyRows?: number;
}) {
  const [activeField, setActiveField] = useState<Field>("body");
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const errors = useMemo(() => validatePrizeWinnerEmailDraft(draft), [draft]);

  const insert = (name: string) => {
    const element = activeField === "subject" ? subjectRef.current : bodyRef.current;
    const text = draft[activeField];
    const start = element?.selectionStart ?? text.length;
    const end = element?.selectionEnd ?? text.length;
    const next = insertPlaceholder(text, name, start, end);
    onChange({ [activeField]: next.text });
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(next.cursor, next.cursor);
    });
  };

  return (
    <>
      <label className="grid gap-1 text-[12px] font-medium text-[#1A1A1A]">
        <span className="flex justify-between">Objet <span className="font-normal text-[#999999]">{draft.subject.length}/{PRIZE_WINNER_EMAIL_SUBJECT_MAX}</span></span>
        <input
          ref={subjectRef}
          value={draft.subject}
          maxLength={PRIZE_WINNER_EMAIL_SUBJECT_MAX}
          onFocus={() => setActiveField("subject")}
          onChange={(event) => onChange({ subject: event.target.value })}
          onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}
          className={inputClass}
        />
      </label>

      <div className="grid gap-2">
        <p className="text-[12px] text-[#666666]">
          Variables : cliquez pour insérer dans {activeField === "subject" ? "l'objet" : "le corps"}, à l&apos;emplacement du curseur.
        </p>
        <div className="flex flex-wrap gap-2">
          {PRIZE_WINNER_EMAIL_PLACEHOLDERS.map((placeholder) => (
            <button
              key={placeholder.name}
              type="button"
              title={placeholder.label}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insert(placeholder.name)}
              className="rounded-full border border-[#C0DD97] bg-[#EAF3DE] px-3 py-1 font-mono text-[11px] text-[#3B6D11] transition hover:bg-[#DDEBCB]"
            >
              {`{{${placeholder.name}}}`}
            </button>
          ))}
        </div>
        <ul className="grid gap-0.5 text-[11px] text-[#999999] sm:grid-cols-2">
          {PRIZE_WINNER_EMAIL_PLACEHOLDERS.map((placeholder) => (
            <li key={placeholder.name}><span className="font-mono">{`{{${placeholder.name}}}`}</span> : {placeholder.label}</li>
          ))}
        </ul>
      </div>

      <label className="grid gap-1 text-[12px] font-medium text-[#1A1A1A]">
        <span className="flex justify-between">Corps (texte brut) <span className="font-normal text-[#999999]">{draft.body.length}/{PRIZE_WINNER_EMAIL_BODY_MAX}</span></span>
        <textarea
          ref={bodyRef}
          value={draft.body}
          rows={bodyRows}
          maxLength={PRIZE_WINNER_EMAIL_BODY_MAX}
          onFocus={() => setActiveField("body")}
          onChange={(event) => onChange({ body: event.target.value })}
          className={`${inputClass} font-mono leading-[1.5]`}
        />
      </label>

      {errors.length > 0 ? (
        <ul role="alert" className="grid gap-1 rounded-[8px] border border-[#F0C2C2] bg-[#FCEBEB] px-3 py-2 text-[12px] text-[#A32D2D]">
          {errors.map((message) => <li key={message}>{message}</li>)}
        </ul>
      ) : null}
    </>
  );
}

/** Apercu avec les donnees d'exemple, tel que le joueur le recevra. */
export function PrizeWinnerEmailPreview({ draft, footer, values }: { draft: PrizeWinnerEmailDraft; footer?: ReactNode; values?: Partial<Record<string, string>> }) {
  const preview = useMemo(() => renderPrizeWinnerEmail(draft, values), [draft, values]);
  return (
    <div className="grid content-start gap-3">
      <div>
        <h2 className="text-[14px] font-medium text-[#1A1A1A]">Aperçu</h2>
        <p className="mt-1 text-[12px] text-[#666666]">Rendu avec des données d&apos;exemple, tel que le joueur le recevra.</p>
      </div>
      <div className="overflow-hidden rounded-[10px] border border-[#E8E8E4] bg-white">
        <div className="grid gap-1 border-b border-[#E8E8E4] bg-[#FAFAF8] px-4 py-3 text-[12px]">
          <div><span className="text-[#999999]">De :</span> ProxiPlay &lt;no-reply@proxiplay.fr&gt;</div>
          <div><span className="text-[#999999]">À :</span> camille@example.com</div>
          <div className="text-[13px] font-medium text-[#1A1A1A]">{preview.subject || <span className="text-[#999999]">(objet vide)</span>}</div>
        </div>
        <div className="whitespace-pre-wrap break-words px-4 py-4 text-[13px] leading-[1.6] text-[#1A1A1A]">
          {preview.body || <span className="text-[#999999]">(corps vide)</span>}
        </div>
      </div>
      {footer ? <p className="text-[11px] text-[#999999]">{footer}</p> : null}
    </div>
  );
}
