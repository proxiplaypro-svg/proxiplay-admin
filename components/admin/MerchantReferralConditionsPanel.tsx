"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { db } from "@/lib/firebase/client-app";
import { canonicalFunctionsClient } from "@/lib/firebase/functions";
import {
  type ConditionsBlock,
  type ConditionsHistoryEntry,
  type PublishConditionsPayload,
  type PublishConditionsResult,
  type PublishedConditions,
  DEFAULT_CONDITIONS_TITLE,
  REASON_MAX_LENGTH,
  TEXT_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  conditionsVersionLabel,
  currentConditionsVersion,
  formatParisDateTime,
  getPublishConditionsErrorMessage,
  hasDraftChanges,
  hasPublicationConflict,
  parseConditionsText,
  readHistoryEntry,
  readPublishedConditions,
  validateConditionsDraft,
} from "@/lib/admin/merchantReferralConditions";

// Seule voie d'ecriture : la callable du backend mobile. Ce composant
// n'ecrit jamais dans Firestore (ni `conditions`, ni `enabled`).
const publishConditions = httpsCallable<PublishConditionsPayload, PublishConditionsResult>(
  canonicalFunctionsClient,
  "adminPublishMerchantReferralConditions",
);

const inputClass = "rounded-[8px] border border-[#E8E8E4] bg-[#F7F7F5] px-3 py-2 text-[12.5px] text-[#1A1A1A] outline-none";
const secondaryButton = "rounded-[8px] border border-[#E8E8E4] bg-white px-4 py-[8px] text-[12px] text-[#666666] transition hover:bg-[#FAFAF8] disabled:opacity-50";
const primaryButton = "rounded-[8px] bg-[#639922] px-4 py-[10px] text-[12px] font-medium text-white transition hover:bg-[#57881D] disabled:opacity-50";

/** Rendu identique a la fenetre « Conditions du programme » de l'app. */
export function ConditionsPreview({ title, versionLabel, blocks }: { title: string; versionLabel: string; blocks: ConditionsBlock[] }) {
  return (
    <div data-testid="conditions-preview" className="rounded-[20px] border border-[#E8E8E4] bg-white p-5 shadow-sm">
      <p className="text-[18px] font-medium text-[#1A1A1A]">{title || "—"}</p>
      {versionLabel ? <p className="mt-2 text-[12px] text-[#6B6B8B]">{versionLabel}</p> : null}
      <div className="mt-3 grid gap-[10px] text-[14px] leading-[1.45] text-[#1A1A1A]">
        {blocks.map((block, index) => block.type === "paragraph" ? (
          <p key={index}>{block.text}</p>
        ) : (
          <ul key={index} className="grid gap-1">
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex} className="flex gap-2"><span aria-hidden>•</span><span>{item}</span></li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  );
}

export function MerchantReferralConditionsPanel() {
  const [published, setPublished] = useState<PublishedConditions | null>(null);
  const [liveVersion, setLiveVersion] = useState(0);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [history, setHistory] = useState<ConditionsHistoryEntry[]>([]);
  const [authors, setAuthors] = useState<Record<string, string>>({});
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [loadedVersion, setLoadedVersion] = useState(0);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftText, setDraftText] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmVersion, setConfirmVersion] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => onSnapshot(doc(db, "app_config", "merchant_referral"),
    (snapshot) => {
      const data = snapshot.data() as Record<string, unknown> | undefined;
      setPublished(readPublishedConditions(data));
      setLiveVersion(currentConditionsVersion(data));
      setConfigLoaded(true);
      setConfigError(null);
    },
    () => setConfigError("Impossible de charger les conditions publiées.")), []);

  const loadHistory = useCallback(async () => {
    try {
      const snapshot = await getDocs(query(
        collection(db, "app_config", "merchant_referral", "conditions_versions"),
        orderBy("version", "desc"),
        limit(50),
      ));
      const entries = snapshot.docs
        .map((entry) => readHistoryEntry(entry.data() as Record<string, unknown>))
        .filter((entry): entry is ConditionsHistoryEntry => entry !== null);
      setHistory(entries);
      setHistoryError(null);
      const names: Record<string, string> = {};
      for (const path of new Set(entries.map((entry) => entry.publishedBy).filter((value) => value.startsWith("users/")))) {
        try {
          const user = (await getDoc(doc(db, path))).data() ?? {};
          const name = [user.first_name, user.last_name].filter((part) => typeof part === "string" && part.trim()).join(" ");
          names[path] = (typeof user.email === "string" && user.email) || name || path.slice(6);
        } catch {
          names[path] = path.slice(6);
        }
      }
      setAuthors(names);
    } catch {
      setHistoryError("Impossible de charger l'historique des versions.");
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, liveVersion]);

  const blocks = useMemo(() => parseConditionsText(draftText), [draftText]);
  const conflict = editing && hasPublicationConflict(loadedVersion, liveVersion);
  const changed = hasDraftChanges(published, { title: draftTitle, text: draftText });

  const startEditing = () => {
    setDraftTitle(published?.title ?? DEFAULT_CONDITIONS_TITLE);
    setDraftText(published?.text ?? "");
    setLoadedVersion(liveVersion);
    setReason("");
    setErrors([]);
    setMessage(null);
    setEditing(true);
  };

  const requestPublication = async () => {
    const validation = validateConditionsDraft({ title: draftTitle, text: draftText, reason });
    if (!changed) validation.push("Aucune modification par rapport à la version publiée.");
    if (conflict) validation.push("Une nouvelle version a été publiée entre-temps : rechargez avant de publier.");
    setErrors(validation);
    if (validation.length) return;
    setBusy(true);
    try {
      // Verification serveur sans ecriture : memes regles, meme version attendue.
      const preview = await publishConditions({ title: draftTitle, text: draftText, reason, expectedVersion: loadedVersion, dryRun: true });
      if (preview.data.status === "preview") setConfirmVersion(preview.data.version);
    } catch (error) {
      setErrors([getPublishConditionsErrorMessage(error)]);
    } finally {
      setBusy(false);
    }
  };

  const confirmPublication = async () => {
    setBusy(true);
    setErrors([]);
    try {
      const result = await publishConditions({ title: draftTitle, text: draftText, reason, expectedVersion: loadedVersion });
      setConfirmVersion(null);
      setEditing(false);
      setMessage(`Version ${result.data.version} publiée : elle s'affiche désormais dans l'application.`);
      await loadHistory();
    } catch (error) {
      setConfirmVersion(null);
      setErrors([getPublishConditionsErrorMessage(error)]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[12px] border border-[#E8E8E4] bg-white p-5" data-testid="merchant-referral-conditions">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-medium text-[#1A1A1A]">Conditions et règlement</h2>
          <p className="mt-1 text-[12px] text-[#999999]">
            Texte affiché dans l&apos;app (« Voir les conditions du programme »). Chaque publication crée une nouvelle
            version, conservée dans l&apos;historique. L&apos;état du programme (activé ou désactivé) n&apos;est jamais modifié ici.
          </p>
        </div>
        {!editing ? (
          <button type="button" disabled={!configLoaded || !!configError} onClick={startEditing} className={secondaryButton}>
            Modifier les conditions
          </button>
        ) : null}
      </div>

      {configError ? <p role="alert" className="text-[12px] text-[#C0392B]">{configError}</p> : null}
      {!configLoaded && !configError ? <p className="text-[13px] text-[#666666]">Chargement...</p> : null}

      {configLoaded && !editing ? (
        published ? (
          <div className="grid gap-2">
            <p className="text-[12px] text-[#666666]" data-testid="published-meta">
              Version {published.version} · en vigueur depuis le {formatParisDateTime(published.effectiveAt)}
              {published.updatedAt ? ` · dernière modification le ${formatParisDateTime(published.updatedAt)}` : ""}
            </p>
            <ConditionsPreview title={published.title}
              versionLabel={conditionsVersionLabel(published.version, published.effectiveAt)}
              blocks={parseConditionsText(published.text)} />
          </div>
        ) : (
          <p className="rounded-[8px] bg-[#FDF3D9] px-3 py-2 text-[12.5px] text-[#8A6D1A]" data-testid="no-published-conditions">
            Aucune version publiée : l&apos;app affiche le texte intégré à l&apos;application, avec un avertissement.
            Publiez la version 1 avec le texte validé.
          </p>
        )
      ) : null}

      {editing ? (
        <div className="grid gap-4">
          {conflict ? (
            <div role="alert" data-testid="conditions-conflict" className="rounded-[8px] border border-[#E24B4A] bg-[#FCEBEB] px-3 py-2 text-[12.5px] text-[#A32D2D]">
              Un autre administrateur a publié la version {liveVersion} pendant votre modification. Copiez votre texte si
              besoin, puis rechargez la version publiée avant de publier.
              <button type="button" onClick={startEditing} className="ml-2 underline">Recharger la version publiée</button>
            </div>
          ) : null}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="grid content-start gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#666666]">Titre</span>
                <input value={draftTitle} maxLength={TITLE_MAX_LENGTH} onChange={(event) => setDraftTitle(event.target.value)} className={`h-[40px] ${inputClass}`} />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#666666]">Texte</span>
                <textarea rows={18} maxLength={TEXT_MAX_LENGTH} value={draftText} onChange={(event) => setDraftText(event.target.value)} className={`font-mono ${inputClass}`} />
                <span className="text-[11px] text-[#999999]">
                  Une ligne vide sépare deux paragraphes. Une ligne qui commence par « - » devient un élément de liste.
                  Texte simple uniquement.
                </span>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-[#666666]">Motif de la modification (obligatoire)</span>
                <textarea rows={2} maxLength={REASON_MAX_LENGTH} value={reason} onChange={(event) => setReason(event.target.value)}
                  placeholder="Ex : précision validée par le service juridique." className={`resize-none ${inputClass}`} />
              </label>
            </div>
            <div className="grid content-start gap-2">
              <span className="text-[11px] font-medium text-[#666666]">Aperçu dans l&apos;app</span>
              <ConditionsPreview title={draftTitle.trim()}
                versionLabel={`Version ${loadedVersion + 1} · en vigueur dès la publication`} blocks={blocks} />
            </div>
          </div>
          {errors.length ? (
            <ul role="alert" data-testid="conditions-errors" className="grid gap-1 text-[12px] text-[#C0392B]">
              {errors.map((error) => <li key={error}>{error}</li>)}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy || conflict} onClick={() => void requestPublication()} className={primaryButton}>
              {busy ? "Vérification..." : "Publier une nouvelle version"}
            </button>
            <button type="button" disabled={busy} onClick={() => { setEditing(false); setErrors([]); }} className={secondaryButton}>
              Annuler
            </button>
          </div>
        </div>
      ) : null}

      {message ? <p className="mt-3 text-[12px] text-[#639922]" data-testid="conditions-message">{message}</p> : null}

      <div className="mt-5">
        <h3 className="mb-2 text-[12px] font-medium text-[#666666]">Historique des versions</h3>
        {historyError ? <p role="alert" className="text-[12px] text-[#C0392B]">{historyError}</p> : null}
        {!historyError && history.length === 0 ? <p className="text-[12px] text-[#999999]">Aucune version publiée.</p> : null}
        <ul className="grid gap-2" data-testid="conditions-history">
          {history.map((entry) => (
            <li key={entry.version} className="rounded-[8px] border border-[#E8E8E4] bg-[#F7F7F5] px-3 py-2 text-[12px] text-[#1A1A1A]">
              <details>
                <summary className="cursor-pointer">
                  <span className="font-medium">Version {entry.version}</span>
                  <span className="text-[#999999]"> · en vigueur le {formatParisDateTime(entry.effectiveAt)}
                    {" · "}{authors[entry.publishedBy] || entry.publishedBy || "—"}</span>
                  <span className="block text-[#666666]">{entry.reason || "—"}</span>
                </summary>
                <div className="mt-2">
                  <ConditionsPreview title={entry.title} versionLabel={conditionsVersionLabel(entry.version, entry.effectiveAt)}
                    blocks={parseConditionsText(entry.text)} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      </div>

      {confirmVersion !== null ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-[12px] border border-[#E8E8E4] bg-white p-6 shadow-lg">
            <h3 className="text-[16px] font-medium text-[#1a1a1a]">Publier la version {confirmVersion} ?</h3>
            <p className="mt-2 text-[13px] text-[#666]">
              La modification sera immédiatement applicable : l&apos;app affichera ces conditions dès la prochaine
              ouverture de la fenêtre « Conditions du programme ». Les parrainages déjà enregistrés restent soumis aux
              conditions applicables lors de leur enregistrement.
            </p>
            <p className="mt-2 text-[12px] text-[#999]">Motif : {reason.trim()}</p>
            <div className="mt-5 flex gap-3">
              <button type="button" disabled={busy} onClick={() => setConfirmVersion(null)}
                className="flex-1 rounded-[8px] border border-[#E8E8E4] bg-white px-4 py-2 text-[13px] text-[#666]">
                Annuler
              </button>
              <button type="button" disabled={busy || conflict} onClick={() => void confirmPublication()}
                className="flex-1 rounded-[8px] bg-[#639922] px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50">
                {busy ? "Publication..." : "Confirmer la publication"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
