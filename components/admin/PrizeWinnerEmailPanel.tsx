"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_PRIZE_WINNER_EMAIL_BODY,
  DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT,
  insertPlaceholder,
  normalizePrizeWinnerEmailDraft,
  PRIZE_WINNER_EMAIL_BODY_MAX,
  PRIZE_WINNER_EMAIL_PLACEHOLDERS,
  PRIZE_WINNER_EMAIL_SUBJECT_MAX,
  renderPrizeWinnerEmail,
  validatePrizeWinnerEmailDraft,
  type PrizeWinnerEmailTemplate,
} from "@/lib/admin/prizeWinnerEmail";
import {
  loadPrizeWinnerEmailTemplate,
  savePrizeWinnerEmailTemplate,
  sendPrizeWinnerEmailTest,
} from "@/lib/admin/prizeWinnerEmailClient";

type Field = "subject" | "body";
type Form = { subject: string; body: string; enabled: boolean };

const defaultForm: Form = {
  subject: DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT,
  body: DEFAULT_PRIZE_WINNER_EMAIL_BODY,
  enabled: false,
};

const inputClass = "w-full rounded-[8px] border border-[#E0E0DA] bg-white px-3 py-2 text-[13px] text-[#1A1A1A] outline-none focus:border-[#639922]";
const secondaryButton = "rounded-[8px] border border-[#E0E0DA] bg-white px-4 py-[10px] text-[12px] text-[#1A1A1A] transition hover:bg-[#FAFAF8] disabled:opacity-50";

function formFromTemplate(template: PrizeWinnerEmailTemplate | null): Form {
  if (!template) return defaultForm;
  return { subject: template.subject, body: template.body, enabled: template.enabled };
}

function sameForm(a: Form, b: Form) {
  const left = normalizePrizeWinnerEmailDraft(a);
  const right = normalizePrizeWinnerEmailDraft(b);
  return left.subject === right.subject && left.body === right.body && a.enabled === b.enabled;
}

function formatDate(iso: string | null) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" }).format(new Date(iso));
}

export function PrizeWinnerEmailPanel() {
  const [saved, setSaved] = useState<PrizeWinnerEmailTemplate | null>(null);
  const [form, setForm] = useState<Form>(defaultForm);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeField, setActiveField] = useState<Field>("body");
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let active = true;
    loadPrizeWinnerEmailTemplate()
      .then((template) => {
        if (!active) return;
        setSaved(template);
        setForm(formFromTemplate(template));
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Modèle illisible.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const errors = useMemo(() => validatePrizeWinnerEmailDraft(form), [form]);
  const preview = useMemo(() => renderPrizeWinnerEmail(form), [form]);
  const dirty = !sameForm(form, formFromTemplate(saved));
  const isDefaultText = sameForm({ ...form, enabled: false }, { ...defaultForm, enabled: false });

  const update = (patch: Partial<Form>) => {
    setForm((current) => ({ ...current, ...patch }));
    setNotice(null);
  };

  const insert = (name: string) => {
    const element = activeField === "subject" ? subjectRef.current : bodyRef.current;
    const text = form[activeField];
    const start = element?.selectionStart ?? text.length;
    const end = element?.selectionEnd ?? text.length;
    const next = insertPlaceholder(text, name, start, end);
    update({ [activeField]: next.text });
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(next.cursor, next.cursor);
    });
  };

  const restoreDefault = () => {
    if (!isDefaultText && !window.confirm("Remplacer l'objet et le corps par le texte par défaut ? Rien n'est enregistré tant que vous ne cliquez pas sur « Enregistrer ».")) return;
    update({ subject: DEFAULT_PRIZE_WINNER_EMAIL_SUBJECT, body: DEFAULT_PRIZE_WINNER_EMAIL_BODY });
  };

  const save = async () => {
    if (errors.length > 0) return;
    setBusy("save");
    setError(null);
    try {
      const template = await savePrizeWinnerEmailTemplate(form);
      setSaved(template);
      setForm(formFromTemplate(template));
      setNotice(form.enabled ? "Modèle enregistré : il sera utilisé pour les prochains gagnants." : "Modèle enregistré mais inactif : le texte par défaut reste envoyé.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enregistrement impossible.");
    } finally {
      setBusy(null);
    }
  };

  const sendTest = async () => {
    if (errors.length > 0) return;
    setBusy("test");
    setError(null);
    try {
      const result = await sendPrizeWinnerEmailTest({ subject: form.subject, body: form.body });
      setNotice(`Email de test envoyé à ${result.to}, avec des données fictives.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Envoi impossible.");
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return <div className="rounded-[12px] border border-[#E8E8E4] bg-white p-5 text-[13px] text-[#666666]">Chargement du modèle…</div>;
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-[#E8E8E4] bg-white px-5 py-4 text-[12px] text-[#666666]">
        <span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${saved?.enabled ? "bg-[#EAF3DE] text-[#3B6D11]" : "bg-[#F0F0EC] text-[#666666]"}`}>
          {saved?.enabled ? "Modèle personnalisé actif" : "Texte par défaut envoyé"}
        </span>
        {saved?.updatedAt ? <span>Dernière modification le {formatDate(saved.updatedAt)}{saved.updatedBy ? ` par ${saved.updatedBy}` : ""}</span> : <span>Aucun modèle enregistré.</span>}
        {dirty ? <span className="font-medium text-[#8A6D1A]">· Modifications non enregistrées</span> : null}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-4 rounded-[12px] border border-[#E8E8E4] bg-white p-5">
          <label className="flex items-start gap-2 text-[13px] text-[#1A1A1A]">
            <input type="checkbox" className="mt-[3px]" checked={form.enabled} onChange={(event) => update({ enabled: event.target.checked })} />
            <span>
              Utiliser ce modèle
              <span className="block text-[12px] text-[#666666]">Décoché : le texte par défaut est envoyé, comme aujourd&apos;hui.</span>
            </span>
          </label>

          <label className="grid gap-1 text-[12px] font-medium text-[#1A1A1A]">
            <span className="flex justify-between">Objet <span className="font-normal text-[#999999]">{form.subject.length}/{PRIZE_WINNER_EMAIL_SUBJECT_MAX}</span></span>
            <input
              ref={subjectRef}
              value={form.subject}
              maxLength={PRIZE_WINNER_EMAIL_SUBJECT_MAX}
              onFocus={() => setActiveField("subject")}
              onChange={(event) => update({ subject: event.target.value })}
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
            <span className="flex justify-between">Corps (texte brut) <span className="font-normal text-[#999999]">{form.body.length}/{PRIZE_WINNER_EMAIL_BODY_MAX}</span></span>
            <textarea
              ref={bodyRef}
              value={form.body}
              rows={12}
              maxLength={PRIZE_WINNER_EMAIL_BODY_MAX}
              onFocus={() => setActiveField("body")}
              onChange={(event) => update({ body: event.target.value })}
              className={`${inputClass} font-mono leading-[1.5]`}
            />
          </label>

          {errors.length > 0 ? (
            <ul role="alert" className="grid gap-1 rounded-[8px] border border-[#F0C2C2] bg-[#FCEBEB] px-3 py-2 text-[12px] text-[#A32D2D]">
              {errors.map((message) => <li key={message}>{message}</li>)}
            </ul>
          ) : null}
          {error ? <p role="alert" className="text-[12px] font-medium text-[#A32D2D]">{error}</p> : null}
          {notice ? <p role="status" className="rounded-[8px] border border-[#C0DD97] bg-[#EAF3DE] px-3 py-2 text-[12px] text-[#3B6D11]">{notice}</p> : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy !== null || errors.length > 0 || !dirty}
              onClick={() => void save()}
              className="rounded-[8px] bg-[#1A1A1A] px-4 py-[10px] text-[12px] font-medium text-white disabled:opacity-50"
            >
              {busy === "save" ? "Enregistrement…" : "Enregistrer"}
            </button>
            <button type="button" disabled={busy !== null || errors.length > 0} onClick={() => void sendTest()} className={secondaryButton}>
              {busy === "test" ? "Envoi…" : "M'envoyer un test"}
            </button>
            <button type="button" disabled={busy !== null || isDefaultText} onClick={restoreDefault} className={secondaryButton}>
              Restaurer le texte par défaut
            </button>
          </div>
        </div>

        <div className="grid content-start gap-3 rounded-[12px] border border-[#E8E8E4] bg-white p-5">
          <div>
            <h2 className="text-[14px] font-medium text-[#1A1A1A]">Aperçu</h2>
            <p className="mt-1 text-[12px] text-[#666666]">Rendu avec des données d&apos;exemple, tel que le joueur le recevra.</p>
          </div>
          <div className="overflow-hidden rounded-[10px] border border-[#E8E8E4]">
            <div className="grid gap-1 border-b border-[#E8E8E4] bg-[#FAFAF8] px-4 py-3 text-[12px]">
              <div><span className="text-[#999999]">De :</span> ProxiPlay &lt;no-reply@proxiplay.fr&gt;</div>
              <div><span className="text-[#999999]">À :</span> camille@example.com</div>
              <div className="text-[13px] font-medium text-[#1A1A1A]">{preview.subject || <span className="text-[#999999]">(objet vide)</span>}</div>
            </div>
            <div className="whitespace-pre-wrap break-words px-4 py-4 text-[13px] leading-[1.6] text-[#1A1A1A]">
              {preview.body || <span className="text-[#999999]">(corps vide)</span>}
            </div>
          </div>
          <p className="text-[11px] text-[#999999]">
            Seuls les lots offerts par une enseigne utilisent ce modèle. Les lots du jeu du parrainage et les lots remis par
            ProxiPlay gardent leur texte actuel. Si le modèle est absent, inactif ou illisible, le texte par défaut est envoyé.
          </p>
        </div>
      </div>
    </div>
  );
}
