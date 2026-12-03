"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { doc, Timestamp, updateDoc } from "firebase/firestore";
import {
  createGame,
  getGameMerchantOptions,
  getGamesQueryErrorMessage,
  updateGameStatus,
  type CreateGameAccessMode,
} from "@/lib/firebase/gamesQueries";
import { db } from "@/lib/firebase/client-app";
import type { GameMerchantOption } from "@/types/dashboard";
import { validateGamePrizes } from "@/lib/firebase/gamePrizeValidation";
import { generateInstantWinnersForGame } from "@/lib/firebase/instantWinners";
import { issueGameQr } from "@/lib/admin/gameQrClient";
import {
  activationNeedsGenerationConfirmation,
  canGenerateInstantWinnersAfterCreation,
  createGameThenPreparePostCreation,
  describeInstantWinnerGenerationResult,
  getNewGamePostCreationRoute,
  shouldOfferInstantWinnerGeneration,
} from "@/lib/admin/newGamePostCreation";
import type { PrizeDeliverer } from "@/lib/admin/gameFulfillment";

type GameCollectionName = "games" | "jeux";
type MerchantCollectionName = "enseignes" | "merchants";

type NewGameFormProps = {
  accessMode: CreateGameAccessMode;
  heading: string;
  intro: string;
  titlePlaceholder: string;
};

type FormState = {
  merchantId: string;
  title: string;
  gameDescription: string;
  description: string;
  prizeValue: string;
  hasMainPrize: boolean;
  startDate: string;
  endDate: string;
  restrictedToAdults: boolean;
  qrConsumesParticipation: boolean;
  prizeUsageDeadlineEnabled: boolean;
  prizeUsageDeadline: string;
  prizeDeliverer: PrizeDeliverer;
  partnerEmail: string;
};

const emptyForm: FormState = {
  merchantId: "",
  title: "",
  gameDescription: "",
  description: "",
  prizeValue: "",
  hasMainPrize: true,
  startDate: "",
  endDate: "",
  restrictedToAdults: false,
  qrConsumesParticipation: false,
  prizeUsageDeadlineEnabled: false,
  prizeUsageDeadline: "",
  prizeDeliverer: "commercant",
  partnerEmail: "",
};

type SecondaryPrizeFormItem = {
  id: string;
  name: string;
  description: string;
  count: string;
};

function createSecondaryPrizeId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `secondary-prize-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function createEmptySecondaryPrize(): SecondaryPrizeFormItem {
  return { id: createSecondaryPrizeId(), name: "", description: "", count: "" };
}

function isSecondaryPrizeEmpty(prize: SecondaryPrizeFormItem) {
  return !prize.name.trim() && !prize.description.trim() && !prize.count.trim();
}

function validateImageFile(file: File): string | null {
  if (!file.type.startsWith("image/")) {
    return "Le fichier sélectionné doit être une image valide.";
  }
  if (file.size > 2 * 1024 * 1024) {
    return "L'image dépasse 2 Mo. Choisis un fichier plus léger.";
  }
  return null;
}

function dateAtEndOfDay(value: string) {
  return new Date(`${value}T23:59:59`);
}

export default function NewGameForm({
  accessMode,
  heading,
  intro,
  titlePlaceholder,
}: NewGameFormProps) {
  const [form, setForm] = useState<FormState>(emptyForm);
  const [merchants, setMerchants] = useState<GameMerchantOption[]>([]);
  const [gameCollection, setGameCollection] = useState<GameCollectionName>("games");
  const [merchantCollection, setMerchantCollection] = useState<MerchantCollectionName>("enseignes");
  const [loadingMerchants, setLoadingMerchants] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdGame, setCreatedGame] = useState<{ id: string; merchantId: string; hasSecondaryPrizes: boolean } | null>(null);
  const [qrIssueFailed, setQrIssueFailed] = useState(false);
  const [retryingQr, setRetryingQr] = useState(false);
  const [qrRetryError, setQrRetryError] = useState<string | null>(null);
  const [activating, setActivating] = useState(false);
  const [activated, setActivated] = useState(false);
  const [activateError, setActivateError] = useState<string | null>(null);
  const [generatingInstantWinners, setGeneratingInstantWinners] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generationResult, setGenerationResult] = useState<string | null>(null);
  const [confirmingActivation, setConfirmingActivation] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [secondaryPrizes, setSecondaryPrizes] = useState<SecondaryPrizeFormItem[]>([]);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const router = useRouter();

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const result = await getGameMerchantOptions();
        if (!active) return;
        setMerchants(result.merchants);
        setGameCollection(result.gameCollection);
        setMerchantCollection(result.merchantCollection);
      } catch (loadError) {
        if (active) setError(getGamesQueryErrorMessage(loadError));
      } finally {
        if (active) setLoadingMerchants(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!imageFile) {
      setImagePreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(imageFile);
    setImagePreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [imageFile]);

  const updateSecondaryPrize = (
    prizeId: string,
    updater: (current: SecondaryPrizeFormItem) => SecondaryPrizeFormItem,
  ) => {
    setSecondaryPrizes((current) =>
      current.map((prize) => (prize.id === prizeId ? updater(prize) : prize)),
    );
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);

    try {
      const merchant = merchants.find((item) => item.id === form.merchantId);
      if (!merchant) throw new Error("Choisis un commerçant.");
      if (merchant.ownerInvalid) {
        throw new Error("Le propriétaire de ce commerce est incohérent : corrigez la fiche commerçant avant de créer un jeu.");
      }
      if (!merchant.hasMerchantOwner && form.prizeDeliverer === "commercant" && !merchant.email && !form.partnerEmail.trim()) {
        throw new Error("Indiquez l'adresse e-mail à laquelle envoyer la liste des gagnants au commerçant.");
      }

      for (const prize of secondaryPrizes) {
        if (isSecondaryPrizeEmpty(prize)) continue;
        if (!prize.name.trim()) {
          throw new Error("Chaque lot secondaire renseigné doit avoir un nom.");
        }
        const parsedCount = prize.count.trim() ? Number.parseInt(prize.count, 10) : 0;
        if (Number.isNaN(parsedCount) || parsedCount < 0) {
          throw new Error("Chaque lot secondaire doit avoir une quantité valide.");
        }
      }

      const prizeValidationError = validateGamePrizes({
        hasMainPrize: form.hasMainPrize,
        mainPrizeDescription: form.description,
        secondaryPrizes,
      });
      if (prizeValidationError) throw new Error(prizeValidationError);

      if (form.prizeUsageDeadlineEnabled) {
        if (!form.prizeUsageDeadline) {
          throw new Error("Choisis la date limite d'utilisation du lot.");
        }
        const gameEnd = dateAtEndOfDay(form.endDate);
        const usageDeadline = dateAtEndOfDay(form.prizeUsageDeadline);
        if (Number.isNaN(gameEnd.getTime()) || usageDeadline.getTime() < gameEnd.getTime()) {
          throw new Error("La date limite d'utilisation doit être postérieure ou égale à la fin du jeu.");
        }
      }

      const configuredSecondaryPrizes = secondaryPrizes.filter((prize) => !isSecondaryPrizeEmpty(prize));
      const preparation = await createGameThenPreparePostCreation({
        accessMode,
        createGame: async () => {
          const result = await createGame({
        accessMode,
        qrConsumesParticipation: form.qrConsumesParticipation,
        collectionName: gameCollection,
        merchantCollectionName: merchantCollection,
        merchantId: merchant.id,
        merchantName: merchant.name,
        title: form.title,
        gameDescription: form.gameDescription,
        mainPrizeDescription: form.description,
        hasMainPrize: form.hasMainPrize,
        startDate: form.startDate,
        endDate: form.endDate,
        prizeValue: form.prizeValue,
        imageFile,
        restrictedToAdults: form.restrictedToAdults,
        prizeDeliverer: form.prizeDeliverer,
        partnerEmail: merchant.email ? "" : form.partnerEmail,
        secondaryPrizes: configuredSecondaryPrizes
          .map((prize) => ({
            name: prize.name.trim(),
            description: prize.description.trim(),
            count: prize.count.trim(),
          })),
          });
          return { id: result.game.id, merchantId: merchant.id };
        },
        issueGameQr,
      });
      const result = { game: preparation.game };

      if (form.prizeUsageDeadlineEnabled && form.prizeUsageDeadline) {
        await updateDoc(doc(db, gameCollection, result.game.id), {
          prize_usage_deadline: Timestamp.fromDate(dateAtEndOfDay(form.prizeUsageDeadline)),
        });
      }

      const postCreationRoute = getNewGamePostCreationRoute(merchant.id);
      const hasSecondaryPrizes = shouldOfferInstantWinnerGeneration(configuredSecondaryPrizes.length);
      if (!preparation.qrIssueFailed && !hasSecondaryPrizes) {
        router.replace(postCreationRoute);
        return;
      }

      setCreatedGame({ id: result.game.id, merchantId: merchant.id, hasSecondaryPrizes });
      setQrIssueFailed(preparation.qrIssueFailed);
      setActivated(false);
      setActivateError(null);
    } catch (saveError) {
      setError(getGamesQueryErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  };

  const resetPostCreationState = () => {
    setCreatedGame(null);
    setQrIssueFailed(false);
    setQrRetryError(null);
    setActivated(false);
    setActivateError(null);
    setConfirmingActivation(false);
    setGenerationError(null);
    setGenerationResult(null);
  };

  const handleGenerateInstantWinners = async () => {
    if (!createdGame || activated || activating) return;
    setGeneratingInstantWinners(true);
    setGenerationError(null);
    setConfirmingActivation(false);
    try {
      const result = await generateInstantWinnersForGame(createdGame.id);
      // The panel stays on screen: the admin can still activate the game.
      setGenerationResult(describeInstantWinnerGenerationResult(result).message);
    } catch {
      setGenerationError("Impossible de générer les lots secondaires. Tu peux réessayer.");
    } finally {
      setGeneratingInstantWinners(false);
    }
  };

  const handleRetryQr = async () => {
    if (!createdGame) return;
    setRetryingQr(true);
    setQrRetryError(null);
    try {
      await issueGameQr(createdGame.id);
      setQrIssueFailed(false);
      if (!createdGame.hasSecondaryPrizes) router.replace(getNewGamePostCreationRoute(createdGame.merchantId));
    } catch {
      setQrRetryError("Le QR code n'a pas pu etre genere. Reessaie dans quelques instants.");
    } finally {
      setRetryingQr(false);
    }
  };

  const handleActivate = async ({ confirmed = false }: { confirmed?: boolean } = {}) => {
    if (!createdGame || generatingInstantWinners) return;
    if (
      !confirmed &&
      activationNeedsGenerationConfirmation({
        hasSecondaryPrizes: createdGame.hasSecondaryPrizes,
        generationSucceeded: generationResult !== null,
      })
    ) {
      setConfirmingActivation(true);
      return;
    }
    setConfirmingActivation(false);
    setActivating(true);
    setActivateError(null);
    try {
      await updateGameStatus({ gameId: createdGame.id, collectionName: gameCollection, status: "actif" });
      setActivated(true);
    } catch (activateGameError) {
      setActivateError(getGamesQueryErrorMessage(activateGameError));
    } finally {
      setActivating(false);
    }
  };

  return (
    <section className="min-h-full bg-[#F7F7F5]">
      <div className="mx-auto grid max-w-[900px] gap-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[22px] font-medium tracking-[-0.02em] text-[#1a1a1a]">{heading}</h1>
            <p className="mt-1 text-[14px] text-[#666]">{intro}</p>
          </div>
          <Link href="/admin/games" className="inline-flex items-center justify-center rounded-[10px] border border-[#E8E8E4] bg-white px-5 py-3 text-[14px] font-medium text-[#666] hover:bg-[#F7F7F5]">
            ← Retour aux jeux
          </Link>
        </div>

        {createdGame ? (
          <div className="rounded-[12px] border border-[#D8E8C4] bg-[#EAF3DE] p-5">
            <p className="text-[14px] font-medium text-[#3B6D11]">{activated ? "Jeu créé et activé." : "Jeu créé en brouillon."}</p>
            <p className="mt-1 text-[13px] text-[#3B6D11]">{activated ? "Il est maintenant visible dans l'app." : "Active-le pour le rendre visible dans l'app, ou fais-le depuis la liste des jeux."}</p>
            {qrIssueFailed ? <div className="mt-3 rounded-[8px] border border-[#F2CA7E] bg-[#FFF8E8] p-3 text-[13px] text-[#7A4A00]">
              <p>Le jeu a bien ete cree, mais son QR code securise n&apos;a pas pu etre genere.</p>
              <button type="button" onClick={() => void handleRetryQr()} disabled={retryingQr} className="mt-2 inline-flex rounded-[8px] bg-[#639922] px-3 py-2 font-medium text-white disabled:opacity-50">{retryingQr ? "Generation..." : "Generer le QR code"}</button>
              {qrRetryError ? <p className="mt-2 text-[#A32D2D]">{qrRetryError}</p> : null}
            </div> : null}
            {activateError ? <p className="mt-2 text-[13px] text-[#E24B4A]">{activateError}</p> : null}
            <div className="mt-3 flex flex-wrap gap-3">
              {canGenerateInstantWinnersAfterCreation({ hasSecondaryPrizes: createdGame.hasSecondaryPrizes, activated, generationSucceeded: generationResult !== null }) ? <button type="button" onClick={() => void handleGenerateInstantWinners()} disabled={generatingInstantWinners || activating} className="inline-flex items-center justify-center rounded-[10px] bg-[#639922] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#5a8b1f] disabled:opacity-50">
                {generatingInstantWinners ? "Génération…" : "Générer les lots secondaires"}
              </button> : null}
              <button type="button" onClick={() => router.replace(getNewGamePostCreationRoute(createdGame.merchantId))} disabled={generatingInstantWinners} className="inline-flex items-center justify-center rounded-[10px] border border-[#E0E0DA] bg-white px-4 py-2 text-[13px] font-medium text-[#1A1A1A] hover:bg-[#FAFAF8]">Retourner aux jeux</button>
              {generationResult ? <p role="status" className="basis-full text-[13px] text-[#3B6D11]">{generationResult}</p> : null}
              {generationError ? <p role="alert" className="basis-full text-[13px] text-[#E24B4A]">{generationError}</p> : null}
              {createdGame.hasSecondaryPrizes && activated ? <p className="basis-full text-[13px] text-[#7A4A00]">Jeu activé : la génération des lots secondaires n&apos;est plus possible depuis cette page.</p> : null}
              {!activated && confirmingActivation ? (
                <div role="alertdialog" aria-label="Confirmer l'activation" className="basis-full rounded-[8px] border border-[#F2CA7E] bg-[#FFF8E8] p-3 text-[13px] text-[#7A4A00]">
                  <p>Les lots secondaires n&apos;ont pas été générés. Activer quand même ?</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" onClick={() => void handleActivate({ confirmed: true })} disabled={activating || generatingInstantWinners} className="inline-flex rounded-[8px] bg-[#639922] px-3 py-2 font-medium text-white disabled:opacity-50">Activer quand même</button>
                    <button type="button" onClick={() => setConfirmingActivation(false)} disabled={activating} className="inline-flex rounded-[8px] border border-[#E0E0DA] bg-white px-3 py-2 font-medium text-[#1A1A1A] disabled:opacity-50">Annuler</button>
                  </div>
                </div>
              ) : null}
              {!activated && !confirmingActivation ? (
                <button type="button" onClick={() => void handleActivate()} disabled={activating || generatingInstantWinners} className="inline-flex items-center justify-center rounded-[10px] bg-[#639922] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#5a8b1f] disabled:opacity-50">
                  {activating ? "Activation…" : "Activer maintenant"}
                </button>
              ) : null}
              <Link href={`/admin/games?merchantId=${createdGame.merchantId}`} className="inline-flex items-center justify-center rounded-[10px] border border-[#E0E0DA] bg-white px-4 py-2 text-[13px] font-medium text-[#1A1A1A] hover:bg-[#FAFAF8]">Voir dans Jeux & campagnes</Link>
              <button type="button" onClick={resetPostCreationState} disabled={generatingInstantWinners || activating} className="inline-flex items-center justify-center rounded-[10px] border border-[#E8E8E4] bg-white px-4 py-2 text-[13px] font-medium text-[#666] hover:bg-[#F7F7F5] disabled:opacity-50">Créer un autre jeu</button>
            </div>
          </div>
        ) : null}

        {!createdGame ? (
        <form className="rounded-[12px] border border-[#E8E8E4] bg-white p-5" onSubmit={(event) => { event.preventDefault(); void handleSave(); }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="text-[12px] font-medium text-[#666]">Commerçant</span>
              <select className="rounded-[8px] border border-[#E0E0DA] px-3 py-2 text-[14px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]" value={form.merchantId} onChange={(event) => setForm((prev) => ({ ...prev, merchantId: event.target.value, partnerEmail: "" }))} disabled={loadingMerchants} required>
                <option value="">{loadingMerchants ? "Chargement..." : "Choisir un commerçant"}</option>
                {merchants.map((merchant) => <option key={merchant.id} value={merchant.id}>{merchant.name}</option>)}
              </select>
            </label>

            {(() => {
              const merchant = merchants.find((item) => item.id === form.merchantId);
              if (!merchant) return null;
              if (merchant.ownerInvalid) {
                return <p className="sm:col-span-2 rounded-[10px] border border-[#E8B4B4] bg-[#FDF0F0] p-4 text-[13px] text-[#8A1F1F]">Le propriétaire de ce commerce est incohérent. Corrigez la fiche commerçant avant de créer un jeu.</p>;
              }
              const setDeliverer = (prizeDeliverer: PrizeDeliverer) => setForm((prev) => ({ ...prev, prizeDeliverer }));
              return <fieldset className="sm:col-span-2 rounded-[10px] border border-[#E0E0DA] bg-[#FAFAF7] p-4">
                <legend className="px-1 text-[13px] font-medium text-[#1A1A1A]">Qui remet le lot ?</legend>
                <label className="flex items-start gap-2 text-[13px]"><input className="mt-0.5" type="radio" name="prizeDeliverer" checked={form.prizeDeliverer === "commercant"} onChange={() => setDeliverer("commercant")} /><span>Le commerçant<span className="block text-[12px] text-[#666]">{merchant.hasMerchantOwner ? "Il valide les codes gagnants depuis son compte ProxiPlay." : "La liste des gagnants lui est envoyée par e-mail."}</span></span></label>
                <label className="mt-2 flex items-start gap-2 text-[13px]"><input className="mt-0.5" type="radio" name="prizeDeliverer" checked={form.prizeDeliverer === "proxiplay"} onChange={() => setDeliverer("proxiplay")} /><span>ProxiPlay<span className="block text-[12px] text-[#666]">ProxiPlay organise la remise et valide les codes gagnants.</span></span></label>
                {!merchant.hasMerchantOwner && form.prizeDeliverer === "commercant" ? (merchant.email
                  ? <p className="mt-3 text-[12px] text-[#444]">Liste des gagnants envoyée à <strong>{merchant.email}</strong> (e-mail de la fiche commerçant).</p>
                  : <label className="mt-3 flex flex-col gap-1.5"><span className="text-[12px] font-medium text-[#666]">E-mail du commerçant pour la liste des gagnants</span><input className="rounded-[8px] border border-[#E0E0DA] bg-white px-3 py-2 text-[14px]" type="email" value={form.partnerEmail} onChange={(event) => setForm((prev) => ({ ...prev, partnerEmail: event.target.value }))} required /><span className="text-[12px] text-[#666]">Cette adresse sera enregistrée sur la fiche du commerce.</span></label>) : null}
              </fieldset>;
            })()}

            <label className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="text-[12px] font-medium text-[#666]">Titre du jeu</span>
              <input className="rounded-[8px] border border-[#E0E0DA] px-3 py-2 text-[14px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]" type="text" value={form.title} onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))} placeholder={titlePlaceholder} required />
            </label>

            {accessMode === "qr_only" ? (
              <label className="flex flex-col gap-1.5 sm:col-span-2">
                <span className="text-[12px] font-medium text-[#666]">Description</span>
                <textarea className="resize-y rounded-[8px] border border-[#E0E0DA] px-3 py-2 text-[14px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]" value={form.gameDescription} onChange={(event) => setForm((prev) => ({ ...prev, gameDescription: event.target.value }))} rows={4} placeholder="Présentez le jeu ou l'événement aux joueurs." />
              </label>
            ) : null}

            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[#666]">Date de début</span>
              <input className="rounded-[8px] border border-[#E0E0DA] px-3 py-2 text-[14px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]" type="date" value={form.startDate} onChange={(event) => setForm((prev) => ({ ...prev, startDate: event.target.value }))} required />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-[#666]">Date de fin</span>
              <input className="rounded-[8px] border border-[#E0E0DA] px-3 py-2 text-[14px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]" type="date" value={form.endDate} onChange={(event) => setForm((prev) => ({ ...prev, endDate: event.target.value, prizeUsageDeadline: prev.prizeUsageDeadline && prev.prizeUsageDeadline < event.target.value ? event.target.value : prev.prizeUsageDeadline }))} required />
            </label>

            <div className="sm:col-span-2 rounded-[10px] border border-[#E8E8E4] bg-[#FAFAF8] p-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-[13px] font-medium text-[#1A1A1A]">Date limite d’utilisation du lot</p>
                  <p className="mt-1 text-[12px] text-[#777]">Optionnel : informe le gagnant de la date avant laquelle retirer ou utiliser son lot.</p>
                </div>
                <input type="checkbox" checked={form.prizeUsageDeadlineEnabled} onChange={(event) => setForm((prev) => ({ ...prev, prizeUsageDeadlineEnabled: event.target.checked, prizeUsageDeadline: event.target.checked ? (prev.prizeUsageDeadline || prev.endDate) : "" }))} className="h-4 w-4 rounded border-[#D7D7D2]" />
              </div>
              {form.prizeUsageDeadlineEnabled ? (
                <label className="mt-3 flex flex-col gap-1.5">
                  <span className="text-[12px] font-medium text-[#666]">Date limite d’utilisation</span>
                  <input className="rounded-[8px] border border-[#E0E0DA] bg-white px-3 py-2 text-[14px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]" type="date" min={form.endDate || undefined} value={form.prizeUsageDeadline} onChange={(event) => setForm((prev) => ({ ...prev, prizeUsageDeadline: event.target.value }))} required />
                </label>
              ) : null}
            </div>


            <div className="sm:col-span-2 rounded-[10px] border border-[#E8E8E4] bg-[#FAFAF8] p-4">
              <label className="flex items-center gap-2 text-[13px] font-medium text-[#1A1A1A]">
                <input type="checkbox" checked={form.hasMainPrize} onChange={(event) => setForm((prev) => ({ ...prev, hasMainPrize: event.target.checked, description: event.target.checked ? prev.description : "", prizeValue: event.target.checked ? prev.prizeValue : "" }))} className="h-4 w-4 rounded border-[#D7D7D2]" />
                Lot principal / tirage final
              </label>
              {form.hasMainPrize ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1.5 sm:col-span-2">
                    <span className="text-[12px] font-medium text-[#666]">Lot à gagner</span>
                    <textarea className="resize-y rounded-[8px] border border-[#E0E0DA] px-3 py-2 text-[14px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]" value={form.description} onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))} rows={3} placeholder="Un café offert, une réduction de 10%..." required />
                  </label>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[12px] font-medium text-[#666]">Valeur du lot (€, facultatif)</span>
                    <input className="rounded-[8px] border border-[#E0E0DA] px-3 py-2 text-[14px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]" type="number" min="0" step="0.01" inputMode="decimal" value={form.prizeValue} onChange={(event) => setForm((prev) => ({ ...prev, prizeValue: event.target.value }))} placeholder="5" />
                  </label>
                </div>
              ) : null}
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="mt-6 flex items-center gap-2 text-[13px] font-medium text-[#666]"><input type="checkbox" checked={form.restrictedToAdults} onChange={(event) => setForm((prev) => ({ ...prev, restrictedToAdults: event.target.checked }))} className="h-4 w-4 rounded border-[#E0E0DA]" />Interdit aux mineurs</span>
            </label>

            <label className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="text-[12px] font-medium text-[#666]">Image (affichée au joueur)</span>
              <div className="flex items-center gap-3">
                {imagePreviewUrl ? <img src={imagePreviewUrl} alt="" className="h-12 w-12 flex-none rounded-[8px] object-cover" /> : null}
                <input ref={imageInputRef} type="file" accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; if (!file) { setImageFile(null); return; } const validationError = validateImageFile(file); if (validationError) { setError(validationError); event.target.value = ""; setImageFile(null); return; } setError(null); setImageFile(file); }} className="text-[13px] text-[#666] file:mr-3 file:rounded-[8px] file:border file:border-[#E0E0DA] file:bg-white file:px-3 file:py-1.5 file:text-[12px] file:font-medium file:text-[#666] hover:file:bg-[#F7F7F5]" />
              </div>
            </label>
          </div>

          <div className="mt-5 rounded-[10px] border border-[#E8E8E4] bg-[#FAFAF8] p-4">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-[#666]">Lots secondaires (facultatif)</span>
              <button type="button" onClick={() => setSecondaryPrizes((current) => [...current, createEmptySecondaryPrize()])} className="rounded-[8px] border border-[#E0E0DA] bg-white px-3 py-1.5 text-[12px] font-medium text-[#1A1A1A] hover:bg-[#F7F7F5]">+ Ajouter un lot secondaire</button>
            </div>
            {secondaryPrizes.length > 0 ? (
              <div className="mt-3 flex flex-col gap-3">
                {secondaryPrizes.map((prize, index) => (
                  <div key={prize.id} className="rounded-[8px] border border-[#E8E8E4] bg-white p-3">
                    <div className="flex items-center justify-between"><span className="text-[11px] font-medium text-[#999]">Lot {index + 1}</span><button type="button" onClick={() => setSecondaryPrizes((current) => current.filter((item) => item.id !== prize.id))} className="text-[11px] font-medium text-[#E24B4A] hover:underline">Retirer</button></div>
                    <div className="mt-2 grid gap-2 sm:grid-cols-[2fr_1fr]">
                      <input className="rounded-[8px] border border-[#E0E0DA] px-3 py-2 text-[13px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]" type="text" placeholder="Nom du lot" value={prize.name} onChange={(event) => updateSecondaryPrize(prize.id, (current) => ({ ...current, name: event.target.value }))} />
                      <input className="rounded-[8px] border border-[#E0E0DA] px-3 py-2 text-[13px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]" type="number" min="0" step="1" placeholder="Quantité" value={prize.count} onChange={(event) => updateSecondaryPrize(prize.id, (current) => ({ ...current, count: event.target.value }))} />
                    </div>
                    <textarea className="mt-2 w-full resize-y rounded-[8px] border border-[#E0E0DA] px-3 py-2 text-[13px] text-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-[#639922]" rows={2} placeholder="Description (facultatif)" value={prize.description} onChange={(event) => updateSecondaryPrize(prize.id, (current) => ({ ...current, description: event.target.value }))} />
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {error ? <p className="mt-4 text-[13px] text-[#E24B4A]">{error}</p> : null}
          <div className="mt-5 flex items-center gap-3"><button type="submit" disabled={saving || loadingMerchants} className="inline-flex items-center justify-center rounded-[10px] bg-[#639922] px-5 py-3 text-[14px] font-medium text-white hover:bg-[#5a8b1f] disabled:opacity-50">{saving ? "Création…" : "Créer le jeu"}</button></div>
        </form>
        ) : null}
      </div>
    </section>
  );
}
