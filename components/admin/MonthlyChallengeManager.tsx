"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { collection, getDocs } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { db, storage } from "@/lib/firebase/client-app";
import { canonicalFunctionsClient } from "@/lib/firebase/functions";
import { sendPrizeWinnerEmailTest } from "@/lib/admin/prizeWinnerEmailClient";
import { GameWinnerEmailFields } from "@/components/admin/GameWinnerEmailFields";
import {
  campaignsFromDocs,
  challengeStatus,
  defaultDescription,
  editableScope,
  emptyForm,
  formatPeriod,
  formFromConfig,
  hasErrors,
  payloadFromForm,
  periodDays,
  stateFromConfig,
  STATUS_LABEL,
  validateForm,
  winnerEmailKind,
  winnerEmailPreviewValues,
  type Campaign,
  type FormErrors,
  type MonthlyChallengeForm,
  type MonthlyChallengeState,
  type MonthlyChallengeType,
} from "@/lib/admin/monthlyChallenge";

type Shop = { id: string; name: string; image: string };
type Stats = { startedCount?: number; qualifiedCount?: number; averageActiveDays?: number; drawStatus?: string };

const getConfig = httpsCallable<{ challenge_id: string }, Record<string, unknown>>(canonicalFunctionsClient, "adminGetMonthlyChallengeConfig");
const upsertConfig = httpsCallable<Record<string, unknown>, { ok: boolean; config: { challenge_id: string } }>(canonicalFunctionsClient, "adminUpsertMonthlyChallenge");
const getStats = httpsCallable<{ challenge_id: string }, { stats: Stats }>(canonicalFunctionsClient, "adminGetMonthlyChallengeStats");

const FIELD = "rounded border px-3 py-2 disabled:bg-[#F3F3F0] disabled:text-[#666]";

function errorMessage(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : "";
  return message && !message.toLowerCase().startsWith("internal") ? message : fallback;
}

function Field({ label, error, wide, children }: { label: string; error?: string; wide?: boolean; children: ReactNode }) {
  return <label className={`grid content-start gap-1 text-sm ${wide ? "md:col-span-2" : ""}`}>
    {label}
    {children}
    {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
  </label>;
}

/** Single screen behind both "Défi d'assiduité" entries of the Admin. */
export default function MonthlyChallengeManager() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<MonthlyChallengeForm>(emptyForm);
  const [state, setState] = useState<MonthlyChallengeState | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [shops, setShops] = useState<Shop[]>([]);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<FormErrors>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const open = useCallback(async (id: string | null) => {
    setLoading(true); setError(null); setErrors({}); setImageFile(null);
    setSelectedId(id); setStats(null); setState(null); setForm(emptyForm());
    try {
      if (id) {
        const config = (await getConfig({ challenge_id: id })).data;
        setForm(formFromConfig({ ...config, challenge_id: id }));
        setState(stateFromConfig(config));
        setStats((await getStats({ challenge_id: id })).data.stats);
      }
    } catch (loadError) {
      setError(errorMessage(loadError, "Impossible de charger cette campagne. Vérifiez votre connexion admin."));
    } finally { setLoading(false); }
  }, []);

  const refreshCampaigns = useCallback(async () => {
    const snapshot = await getDocs(collection(db, "monthly_challenges"));
    const list = campaignsFromDocs(snapshot.docs.map((document) => ({ id: document.id, data: document.data() })));
    setCampaigns(list);
    return list;
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const list = await refreshCampaigns();
        await open(list[0]?.id ?? null);
      } catch {
        setError("Impossible de charger la liste des campagnes.");
        setLoading(false);
      }
    })();
    void getDocs(collection(db, "enseignes")).then((snapshot) => setShops(snapshot.docs.map((document) => {
      const data = document.data();
      return {
        id: document.id,
        name: String(data.name ?? data.nom ?? data.title ?? "").trim() || document.id,
        image: String(data.image_url ?? data.logo ?? data.photo ?? ""),
      };
    }).sort((left, right) => left.name.localeCompare(right.name, "fr")))).catch(() => setError("Impossible de charger les enseignes."));
  }, [open, refreshCampaigns]);

  const status = state ? challengeStatus(state) : null;
  const scope = editableScope(state);
  const running = status === "running" || status === "awaiting_draw";
  const periodLocked = scope !== "all";
  const readOnly = scope === "none";
  const days = periodDays(form.startDate, form.endDate);

  function change(patch: Partial<MonthlyChallengeForm>) {
    setFeedback(null);
    setErrors((previous) => Object.fromEntries(Object.entries(previous).filter(([key]) => !(key in patch))));
    setForm((previous) => {
      // The default rules follow the target until they are customised.
      const automatic = patch.targetDays !== undefined && previous.description === defaultDescription(previous.targetDays);
      return { ...previous, ...patch, ...(automatic ? { description: defaultDescription(patch.targetDays ?? "") } : {}) };
    });
  }

  function chooseImage(file: File | null) {
    const invalid = !file ? null
      : !file.type.startsWith("image/") ? "Le fichier sélectionné doit être une image."
        : file.size > 5 * 1024 * 1024 ? "L'image dépasse 5 Mo. Choisissez un fichier plus léger." : null;
    setErrors((previous) => ({ ...previous, imageUrl: invalid ?? undefined }));
    setImageFile(invalid ? null : file);
  }

  async function send(next: MonthlyChallengeForm, extra: Record<string, unknown>, done: string) {
    setSaving(true); setError(null); setFeedback(null);
    try {
      let imageUrl = next.imageUrl;
      if (imageFile && !extra.cancel) {
        const target = ref(storage, `monthly_challenge/${next.startDate}/${Date.now()}-${imageFile.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`);
        await uploadBytes(target, imageFile, { contentType: imageFile.type });
        imageUrl = await getDownloadURL(target);
      }
      const partner = shops.find((shop) => shop.id === next.partnerShopId) ?? null;
      const { config } = (await upsertConfig({ ...payloadFromForm({ ...next, imageUrl }, partner), ...extra })).data;
      await refreshCampaigns();
      await open(config.challenge_id);
      setFeedback(done);
    } catch (saveError) {
      setError(errorMessage(saveError, "Enregistrement impossible."));
    } finally { setSaving(false); }
  }

  async function save() {
    const invalid = validateForm(form);
    setErrors(invalid);
    if (hasErrors(invalid)) { setFeedback(null); setError("Corrigez les champs signalés."); return; }
    await send(form, {}, "Campagne enregistrée.");
  }

  // Example data, sent to the signed-in admin only (same callable as the games).
  async function sendTestEmail() {
    setSaving(true); setError(null); setFeedback(null);
    try {
      const { to } = await sendPrizeWinnerEmailTest({ subject: form.winnerEmail.subject, body: form.winnerEmail.body });
      setFeedback(`Email de test envoyé à ${to}, avec des données fictives.`);
    } catch (testError) {
      setError(errorMessage(testError, "Envoi impossible."));
    } finally { setSaving(false); }
  }

  async function cancelCampaign() {
    if (!window.confirm("Annuler cette campagne ? La progression s'arrête et AUCUN tirage n'aura lieu, même pour les joueurs déjà qualifiés. Cette action est définitive.")) return;
    await send({ ...form, enabled: false }, { cancel: true }, "Campagne annulée.");
  }

  return <main className="space-y-6 p-6 text-[#1a1a1a]">
    <div>
      <h1 className="text-[22px] font-medium tracking-[-0.02em] text-[#1a1a1a]">Défi d&apos;assiduité</h1>
      <p className="mt-1 max-w-3xl text-sm text-[#666]">
        Les joueurs qui jouent le nombre de jours demandé entre la date de début et la date de fin participent
        automatiquement au tirage au sort. Les jours n&apos;ont pas besoin de se suivre et toutes les parties comptent,
        sur tous les jeux. Une seule campagne peut être active à la fois. Avec un commerçant partenaire, le lot est à
        retirer chez lui ; sinon, il est remis par ProxiPlay.
      </p>
    </div>

    <section className="flex flex-wrap items-end gap-4 rounded-xl border border-[#dfe4d8] bg-white p-5">
      <label className="grid gap-1 text-sm">Campagne
        <select value={selectedId ?? ""} disabled={loading || saving} onChange={(event) => { setFeedback(null); void open(event.target.value || null); }} className={FIELD}>
          <option value="">Nouvelle campagne</option>
          {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.label}</option>)}
        </select>
      </label>
      {selectedId && <button type="button" disabled={loading || saving} onClick={() => { setFeedback(null); void open(null); }} className="rounded border px-4 py-2 text-sm">Nouvelle campagne</button>}
      <p className="text-sm">Statut : <strong>{loading ? "…" : status ? STATUS_LABEL[status] : selectedId ? "Inconnu" : "À créer"}</strong></p>
    </section>

    {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {feedback && <p role="status" className="rounded border border-[#C0DD97] bg-[#F4F9EC] p-3 text-sm text-[#2E5A0C]">{feedback}</p>}

    {!loading && (!selectedId || state) && <section className="rounded-xl border border-[#dfe4d8] bg-white p-6">
      <h2 className="text-lg font-semibold">{selectedId ? form.title || "Sans titre" : "Nouvelle campagne"}</h2>
      {running && <p className="mt-2 text-sm text-amber-800">Cette campagne a commencé : la période, l&apos;objectif et l&apos;activation sont figés jusqu&apos;au tirage. Pour l&apos;arrêter sans tirage, utilisez « Annuler la campagne ».</p>}
      {readOnly && <p className="mt-2 text-sm text-[#666]">Cette campagne fait partie de l&apos;historique et ne peut plus être modifiée. Créez une nouvelle campagne pour relancer un défi.</p>}
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <Field label="Date de début" error={errors.startDate}><input type="date" value={form.startDate} disabled={periodLocked} onChange={(event) => change({ startDate: event.target.value })} className={FIELD} /></Field>
        <Field label="Date de fin (incluse)" error={errors.endDate}><input type="date" min={form.startDate || undefined} value={form.endDate} disabled={periodLocked} onChange={(event) => change({ endDate: event.target.value })} className={FIELD} /></Field>
        {days > 0 && <p className="text-sm text-[#666] md:col-span-2">Période {formatPeriod(form.startDate, form.endDate)}, soit {days} jour{days > 1 ? "s" : ""}. Tirage la nuit suivant le dernier jour.</p>}
        <Field label="Objectif (jours de jeu différents)" error={errors.targetDays}><input type="number" min="1" step="1" value={form.targetDays} disabled={periodLocked} onChange={(event) => change({ targetDays: event.target.value })} className={FIELD} /></Field>
        <Field label="Type">
          <select value={form.type} disabled={periodLocked || Boolean(selectedId)} onChange={(event) => change({ type: event.target.value as MonthlyChallengeType, partnerShopId: form.partnerShopId })} className={FIELD}>
            <option value="attendance">Défi ProxiPlay</option>
            <option value="merchant">Commerçant partenaire</option>
          </select>
        </Field>
        <Field label={form.type === "merchant" ? "Commerçant partenaire" : "Commerçant partenaire (facultatif)"} error={errors.partnerShopId} wide>
          <select value={form.partnerShopId} disabled={readOnly} onChange={(event) => change({ partnerShopId: event.target.value })} className={FIELD}>
            <option value="">{form.type === "merchant" ? "Choisir un commerçant" : "Aucun — lot remis par ProxiPlay"}</option>
            {shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
          </select>
        </Field>
        <Field label="Titre affiché au joueur" error={errors.title} wide><input value={form.title} disabled={readOnly} onChange={(event) => change({ title: event.target.value })} className={FIELD} /></Field>
        <Field label="Règlement / explication du jeu" wide><textarea value={form.description} disabled={readOnly} onChange={(event) => change({ description: event.target.value })} className={FIELD} rows={4} /></Field>
        <Field label="Lot à gagner" error={errors.prizeTitle}><input value={form.prizeTitle} disabled={readOnly} onChange={(event) => change({ prizeTitle: event.target.value })} className={FIELD} /></Field>
        <Field label="Valeur du lot (€)" error={errors.prizeValue}><input type="text" inputMode="decimal" placeholder="11,90" value={form.prizeValue} disabled={readOnly} onChange={(event) => change({ prizeValue: event.target.value })} className={FIELD} /></Field>
        <Field label="Détail du lot" wide><input value={form.prizeDescription} disabled={readOnly} onChange={(event) => change({ prizeDescription: event.target.value })} className={FIELD} /></Field>
        <Field label="Image affichée au joueur (5 Mo maximum)" error={errors.imageUrl} wide>
          <span className="relative flex flex-wrap items-center gap-3">
            <input key={selectedId ?? "new"} type="file" accept="image/*" disabled={readOnly} onChange={(event) => chooseImage(event.target.files?.[0] ?? null)} className="peer sr-only" />
            {!readOnly && <span className="cursor-pointer rounded border border-[#639922] px-4 py-2 text-sm font-medium text-[#3F6414] hover:bg-[#F4F9EC] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#639922]">{imageFile || form.imageUrl ? <>Changer l&apos;image</> : "Ajouter une image"}</span>}
            <span className="break-all text-sm text-[#666]">{imageFile ? imageFile.name : form.imageUrl ? "Image enregistrée" : "Aucune image"}</span>
          </span>
        </Field>
        {form.imageUrl && !imageFile && <div className="flex items-center gap-3 md:col-span-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={form.imageUrl} alt="Image actuelle de la campagne" className="h-16 w-16 rounded object-cover" />
          {!readOnly && <button type="button" onClick={() => change({ imageUrl: "" })} className="text-sm underline">Retirer l&apos;image</button>}
        </div>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.enabled} disabled={periodLocked} onChange={(event) => change({ enabled: event.target.checked })} />Campagne active</label>
      </div>
      <fieldset disabled={readOnly} className="mt-6 rounded-[10px] border border-[#E8E8E4] bg-[#FAFAF8] p-4">
        <p className="mb-3 text-sm font-medium">Email au gagnant (facultatif, modifiable jusqu&apos;au tirage)</p>
        <GameWinnerEmailFields
          target="défi"
          value={form.winnerEmail}
          onChange={(winnerEmail) => change({ winnerEmail })}
          kind={winnerEmailKind(form)}
          disabled={saving || readOnly}
          previewValues={winnerEmailPreviewValues(form, shops.find((shop) => shop.id === form.partnerShopId)?.name ?? null)}
        />
        {form.winnerEmail.enabled && !readOnly && <button type="button" disabled={saving || Boolean(validateForm(form).winnerEmail)} onClick={() => void sendTestEmail()} className="mt-4 rounded border bg-white px-4 py-2 text-sm disabled:opacity-60">M&apos;envoyer un test</button>}
      </fieldset>
      {!readOnly && <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" disabled={saving} onClick={() => void save()} className="rounded bg-[#639922] px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{saving ? "Enregistrement…" : "Enregistrer"}</button>
        {running && <button type="button" disabled={saving} onClick={() => void cancelCampaign()} className="rounded border border-red-300 px-4 py-2 text-sm text-red-700">Annuler la campagne</button>}
      </div>}
    </section>}

    {!loading && stats && <section className="rounded-xl border border-[#dfe4d8] bg-white p-6">
      <h2 className="text-lg font-semibold">Suivi</h2>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-[#666]">Joueurs ayant commencé</dt><dd className="text-xl">{stats.startedCount ?? 0}</dd></div>
        <div><dt className="text-[#666]">Qualifiés</dt><dd className="text-xl">{stats.qualifiedCount ?? 0}</dd></div>
        <div><dt className="text-[#666]">Moyenne de jours</dt><dd className="text-xl">{stats.averageActiveDays ?? 0}</dd></div>
        <div><dt className="text-[#666]">Tirage</dt><dd className="text-xl">{stats.drawStatus === "completed" ? "Effectué" : stats.drawStatus === "no_eligible_users" ? "Sans qualifié" : "Non effectué"}</dd></div>
      </dl>
    </section>}
  </main>;
}
