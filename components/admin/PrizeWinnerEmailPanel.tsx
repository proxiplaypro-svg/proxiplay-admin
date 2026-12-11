"use client";

import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_PRIZE_WINNER_EMAILS,
  normalizePrizeWinnerEmailDraft,
  PRIZE_WINNER_EMAIL_KIND_LABELS,
  PRIZE_WINNER_EMAIL_KINDS,
  validatePrizeWinnerEmailDraft,
  type PrizeWinnerEmailKind,
  type PrizeWinnerEmailTemplate,
} from "@/lib/admin/prizeWinnerEmail";
import {
  loadPrizeWinnerEmailTemplates,
  savePrizeWinnerEmailTemplate,
  sendPrizeWinnerEmailTest,
} from "@/lib/admin/prizeWinnerEmailClient";
import { PrizeWinnerEmailPreview, PrizeWinnerEmailTextFields } from "@/components/admin/PrizeWinnerEmailFields";

type Form = { subject: string; body: string; enabled: boolean };

function defaultForm(kind: PrizeWinnerEmailKind): Form {
  return { ...DEFAULT_PRIZE_WINNER_EMAILS[kind], enabled: false };
}

const secondaryButton = "rounded-[8px] border border-[#E0E0DA] bg-white px-4 py-[10px] text-[12px] text-[#1A1A1A] transition hover:bg-[#FAFAF8] disabled:opacity-50";

function formFromTemplate(kind: PrizeWinnerEmailKind, template: PrizeWinnerEmailTemplate | null): Form {
  if (!template) return defaultForm(kind);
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

type Templates = Record<PrizeWinnerEmailKind, PrizeWinnerEmailTemplate | null>;

/** Page « Email gagnant » : un onglet par modele, editeurs gardes montes. */
export function PrizeWinnerEmailPanel() {
  const [templates, setTemplates] = useState<Templates | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeKind, setActiveKind] = useState<PrizeWinnerEmailKind>("merchant");

  useEffect(() => {
    let active = true;
    loadPrizeWinnerEmailTemplates()
      .then((loaded) => { if (active) setTemplates(loaded); })
      .catch((err: unknown) => { if (active) setLoadError(err instanceof Error ? err.message : "Modèles illisibles."); });
    return () => {
      active = false;
    };
  }, []);

  if (loadError) {
    return <p role="alert" className="rounded-[12px] border border-[#F0C2C2] bg-[#FCEBEB] p-5 text-[13px] text-[#A32D2D]">{loadError}</p>;
  }
  if (!templates) {
    return <div className="rounded-[12px] border border-[#E8E8E4] bg-white p-5 text-[13px] text-[#666666]">Chargement des modèles…</div>;
  }

  return (
    <div className="grid gap-4">
      <div role="tablist" aria-label="Qui remet le lot" className="flex flex-wrap gap-2">
        {PRIZE_WINNER_EMAIL_KINDS.map((kind) => {
          const selected = kind === activeKind;
          return (
            <button
              key={kind}
              type="button"
              role="tab"
              id={`prize-email-tab-${kind}`}
              aria-selected={selected}
              aria-controls={`prize-email-panel-${kind}`}
              onClick={() => setActiveKind(kind)}
              className={`flex items-center gap-2 rounded-[8px] border px-4 py-[10px] text-[12px] transition ${selected ? "border-[#C0DD97] bg-[#EAF3DE] font-medium text-[#3B6D11]" : "border-[#E0E0DA] bg-white text-[#666666] hover:bg-[#FAFAF8]"}`}
            >
              {PRIZE_WINNER_EMAIL_KIND_LABELS[kind].title}
              <span className={`h-[6px] w-[6px] rounded-full ${templates[kind]?.enabled ? "bg-[#639922]" : "bg-[#CCCCC6]"}`} aria-label={templates[kind]?.enabled ? "modèle actif" : "texte par défaut"} />
            </button>
          );
        })}
      </div>
      {PRIZE_WINNER_EMAIL_KINDS.map((kind) => (
        <div key={kind} role="tabpanel" id={`prize-email-panel-${kind}`} aria-labelledby={`prize-email-tab-${kind}`} hidden={kind !== activeKind}>
          <PrizeWinnerEmailEditor
            kind={kind}
            saved={templates[kind]}
            onSaved={(template) => setTemplates((current) => (current ? { ...current, [kind]: template } : current))}
          />
        </div>
      ))}
    </div>
  );
}

function PrizeWinnerEmailEditor({ kind, saved, onSaved }: {
  kind: PrizeWinnerEmailKind;
  saved: PrizeWinnerEmailTemplate | null;
  onSaved: (template: PrizeWinnerEmailTemplate | null) => void;
}) {
  const [form, setForm] = useState<Form>(() => formFromTemplate(kind, saved));
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const labels = PRIZE_WINNER_EMAIL_KIND_LABELS[kind];

  const errors = useMemo(() => validatePrizeWinnerEmailDraft(form), [form]);
  const dirty = !sameForm(form, formFromTemplate(kind, saved));
  const isDefaultText = sameForm({ ...form, enabled: false }, defaultForm(kind));

  const update = (patch: Partial<Form>) => {
    setForm((current) => ({ ...current, ...patch }));
    setNotice(null);
  };

  const restoreDefault = () => {
    if (!isDefaultText && !window.confirm("Remplacer l'objet et le corps par le texte par défaut ? Rien n'est enregistré tant que vous ne cliquez pas sur « Enregistrer ».")) return;
    update({ ...DEFAULT_PRIZE_WINNER_EMAILS[kind] });
  };

  const save = async () => {
    if (errors.length > 0) return;
    setBusy("save");
    setError(null);
    try {
      const template = await savePrizeWinnerEmailTemplate(kind, form);
      onSaved(template);
      setForm(formFromTemplate(kind, template));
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

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-[#E8E8E4] bg-white px-5 py-4 text-[12px] text-[#666666]">
        <span className="w-full text-[13px] text-[#1A1A1A]"><span className="font-medium">{labels.title}</span> · {labels.description}</span>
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

          <PrizeWinnerEmailTextFields draft={form} onChange={update} />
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

        <div className="rounded-[12px] border border-[#E8E8E4] bg-white p-5">
          <PrizeWinnerEmailPreview
            draft={form}
            footer={<>
              Le modèle est choisi selon le réglage « Qui remet le lot » du jeu. Un jeu qui a son propre email (fiche du jeu) l&apos;envoie à la place.
              Le jeu du parrainage garde son texte actuel. Si le modèle est absent, inactif ou illisible, le texte par défaut est envoyé.
            </>}
          />
        </div>
      </div>
    </div>
  );
}
