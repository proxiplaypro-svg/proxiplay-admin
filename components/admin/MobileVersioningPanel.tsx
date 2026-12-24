"use client";

import { useEffect, useMemo, useState } from "react";
import { deleteField, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebase/client-app";
import {
  DEFAULT_FORCE_MESSAGE,
  DEFAULT_FORCE_TITLE,
  DEFAULT_UPDATE_TITLE,
  describeMobileVersioning,
  formFromMobileVersioning,
  mobileVersioningPayload,
  raisesForcedVersion,
  validateMobileVersioning,
  type MobileVersioningForm,
} from "@/lib/admin/mobileVersioning";

const FIELD = "rounded-[8px] border border-[#E0E0DA] px-3 py-2 text-[14px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]";
const ref = () => doc(db, "app_config", "mobile_versioning");

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[12px] font-medium text-[#666]">{label}</span>
      {children}
      {hint ? <span className="text-[12px] text-[#888]">{hint}</span> : null}
    </label>
  );
}

export function MobileVersioningPanel() {
  const [saved, setSaved] = useState<MobileVersioningForm | null>(null);
  const [form, setForm] = useState<MobileVersioningForm | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [storesConfirmed, setStoresConfirmed] = useState(false);

  useEffect(() => onSnapshot(ref(), (snapshot) => {
    const next = formFromMobileVersioning(snapshot.data());
    setSaved(next);
    setForm((current) => current ?? next);
  }, () => setLoadError(true)), []);

  const forcing = useMemo(() => (saved && form ? raisesForcedVersion(saved, form) : false), [saved, form]);

  if (loadError) return <p className="feedback error">Lecture du réglage impossible.</p>;
  if (!form || !saved) return <p className="text-[14px] text-[#666]">Chargement…</p>;

  const change = (patch: Partial<MobileVersioningForm>) => {
    setFeedback(null);
    setForm({ ...form, ...patch });
  };

  const save = async () => {
    const found = validateMobileVersioning(form);
    if (forcing && !storesConfirmed) {
      found.push(`Cochez la confirmation : la version ${form.minSupportedVersion.trim()} est téléchargeable sur Google Play et sur l'App Store.`);
    }
    setErrors(found);
    if (found.length > 0) return;
    if (forcing && !window.confirm(`Les versions inférieures à ${form.minSupportedVersion.trim()} seront bloquées tout de suite, commerçants compris. Continuer ?`)) return;
    setBusy(true);
    try {
      await setDoc(ref(), { ...mobileVersioningPayload(form, deleteField()), updated_at: serverTimestamp() }, { merge: true });
      setFeedback("Réglage enregistré. Il s'applique à l'ouverture de l'app et à chaque retour dans l'app.");
      setStoresConfirmed(false);
    } catch {
      setErrors(["Enregistrement impossible."]);
    } finally {
      setBusy(false);
    }
  };

  const disableNow = async () => {
    if (!window.confirm("Désactiver toutes les fenêtres de mise à jour ?")) return;
    setBusy(true);
    try {
      await setDoc(ref(), { enabled: false, updated_at: serverTimestamp() }, { merge: true });
      setForm({ ...form, enabled: false });
      setFeedback("Désactivé : plus aucune fenêtre de mise à jour.");
    } catch {
      setErrors(["Désactivation impossible."]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6">
      <div className="rounded-[12px] border border-[#E8E8E4] bg-white p-5">
        <p className="text-sm text-[#666]">État actuel enregistré</p>
        <p className={`mt-1 font-medium ${saved.enabled ? "text-[#3B6D11]" : "text-[#666]"}`}>{describeMobileVersioning(saved)}</p>
        {saved.enabled ? (
          <button type="button" disabled={busy} onClick={() => void disableNow()}
            className="mt-3 rounded-[8px] border border-[#A32D2D] px-4 py-2 text-sm text-[#A32D2D] disabled:opacity-50">
            Désactiver tout de suite
          </button>
        ) : null}
      </div>

      <div className="rounded-[12px] border border-[#E8E8E4] bg-white p-5 grid gap-4 md:grid-cols-2">
        <label className="flex items-center gap-2 md:col-span-2">
          <input type="checkbox" checked={form.enabled} disabled={busy} onChange={(e) => change({ enabled: e.target.checked })} />
          <span className="text-[14px] text-[#1a1a1a]">Activer les fenêtres de mise à jour</span>
        </label>
        <Field label="Dernière version publiée" hint="En dessous : invitation à mettre à jour, fermable.">
          <input className={FIELD} value={form.latestVersion} placeholder="1.1.5" disabled={busy} onChange={(e) => change({ latestVersion: e.target.value })} />
        </Field>
        <Field label="Version minimale acceptée" hint="En dessous : l'app est bloquée jusqu'à la mise à jour.">
          <input className={FIELD} value={form.minSupportedVersion} placeholder="1.1.4" disabled={busy} onChange={(e) => change({ minSupportedVersion: e.target.value })} />
        </Field>
        <Field label="Lien Google Play">
          <input className={FIELD} value={form.androidStoreUrl} placeholder="https://play.google.com/store/apps/details?id=…" disabled={busy} onChange={(e) => change({ androidStoreUrl: e.target.value })} />
        </Field>
        <Field label="Lien App Store">
          <input className={FIELD} value={form.iosStoreUrl} placeholder="https://apps.apple.com/…" disabled={busy} onChange={(e) => change({ iosStoreUrl: e.target.value })} />
        </Field>
        <Field label="Titre de l'invitation" hint={`Vide : « ${DEFAULT_UPDATE_TITLE} ».`}>
          <input className={FIELD} value={form.updateTitle} disabled={busy} onChange={(e) => change({ updateTitle: e.target.value })} />
        </Field>
        <Field label="Rappel de l'invitation (heures)" hint="Vide : 24 h.">
          <input className={FIELD} value={form.remindLaterHours} inputMode="numeric" disabled={busy} onChange={(e) => change({ remindLaterHours: e.target.value })} />
        </Field>
        <Field label="Message de l'invitation" hint="Vide : texte par défaut de l'app.">
          <textarea className={FIELD} rows={3} value={form.updateMessage} disabled={busy} onChange={(e) => change({ updateMessage: e.target.value })} />
        </Field>
        <Field label="Titre de la mise à jour obligatoire" hint={`Vide : « ${DEFAULT_FORCE_TITLE} ».`}>
          <input className={FIELD} value={form.forceTitle} disabled={busy} onChange={(e) => change({ forceTitle: e.target.value })} />
        </Field>
        <Field label="Message de la mise à jour obligatoire" hint={`Vide : « ${DEFAULT_FORCE_MESSAGE} »`}>
          <textarea className={FIELD} rows={3} value={form.forceMessage} disabled={busy} onChange={(e) => change({ forceMessage: e.target.value })} />
        </Field>

        <p className="md:col-span-2 text-[13px] text-[#666]">Aperçu après enregistrement : {describeMobileVersioning(form)}</p>

        {forcing ? (
          <label className="md:col-span-2 flex items-start gap-2 rounded-[8px] border border-[#E8B9CB] bg-[#FFF7FA] p-3">
            <input type="checkbox" checked={storesConfirmed} disabled={busy} onChange={(e) => setStoresConfirmed(e.target.checked)} />
            <span className="text-[13px] text-[#A0134D]">
              Je confirme que la version {form.minSupportedVersion.trim()} est téléchargeable sur Google Play et sur l&apos;App Store.
              Sinon, les utilisateurs de l&apos;autre store seront bloqués sans mise à jour possible.
            </span>
          </label>
        ) : null}

        {errors.length > 0 ? (
          <ul className="md:col-span-2 feedback error">{errors.map((e) => <li key={e}>{e}</li>)}</ul>
        ) : null}
        {feedback ? <p className="md:col-span-2 text-[13px] text-[#3B6D11]">{feedback}</p> : null}

        <div className="md:col-span-2">
          <button type="button" disabled={busy} onClick={() => void save()}
            className="rounded-[8px] bg-[#639922] px-4 py-2 text-sm text-white disabled:opacity-50">
            Enregistrer
          </button>
        </div>
      </div>
    </div>
  );
}
