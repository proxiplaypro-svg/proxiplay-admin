"use client";

import {
  collection,
  deleteField,
  doc,
  getDoc,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type DocumentData,
  type DocumentReference,
} from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import type { Game, GameSecondaryPrize, GameStatus } from "@/types/dashboard";
import { db, storage } from "./client-app";
import {
  buildCreateGameDescriptionPayload,
  ensureGamesAuthenticated,
  uploadGameCover,
  validateGameCoverFile,
  type CreateGameInput,
  type CreateGameResult,
  type DuplicateGameInput,
  type DuplicateGameResult,
  type UpdateGameInput,
} from "./gamesQueries";
import {
  resolveDuplicatedMainPrizeFields,
  resolveHasMainPrize,
  validateGamePrizes,
} from "./gamePrizeValidation";
import { planGameFulfillment, resolveShopOwner } from "@/lib/admin/gameFulfillment";
import { buildGameWinnerEmailField, GAME_WINNER_EMAIL_FIELD } from "@/lib/admin/prizeWinnerEmail";

export * from "./gamesQueries";

type MerchantCollectionName = "enseignes" | "merchants";

type MerchantOwnerDocument = {
  owner?: DocumentReference | string | { id?: string; path?: string } | null;
  owner_id?: DocumentReference | null;
};

function readNumber(value: unknown, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number.parseFloat(value.replace(",", "."));
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function readString(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function readBoolean(value: unknown, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}

function normalizePrizeValue(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) return null;
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function buildStatusPatch(status: GameStatus) {
  return {
    status,
    visible_public: status === "actif" || status === "prive",
    isPrivate: status === "prive",
  };
}

function extractUserIdFromOwner(owner?: MerchantOwnerDocument["owner"]) {
  if (!owner) return null;
  if (typeof owner === "string") {
    const match = owner.match(/(?:^|\/)users\/([^/]+)$/);
    return match?.[1] ?? null;
  }
  if ("id" in owner && typeof owner.id === "string" && owner.id) return owner.id;
  if ("path" in owner && typeof owner.path === "string") {
    const match = owner.path.match(/(?:^|\/)users\/([^/]+)$/);
    return match?.[1] ?? null;
  }
  return null;
}

function getMerchantOwnerReference(merchant?: MerchantOwnerDocument): DocumentReference | null {
  if (!merchant) return null;
  if (merchant.owner_id) return merchant.owner_id;
  const ownerId = extractUserIdFromOwner(merchant.owner);
  return ownerId ? doc(db, "users", ownerId) : null;
}

async function resolveMerchantOwnerReference(
  merchantCollectionName: MerchantCollectionName,
  merchantId: string | null,
) {
  if (!merchantId) return null;
  const merchantSnapshot = await getDoc(doc(db, merchantCollectionName, merchantId));
  return getMerchantOwnerReference(
    merchantSnapshot.data() as MerchantOwnerDocument | undefined,
  );
}

async function uploadPrizeImage(gameId: string, folderName: string, file: File) {
  await validateGameCoverFile(file);
  const extension =
    file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const storageRef = ref(storage, `games/${gameId}/${folderName}.${extension}`);
  await uploadBytes(storageRef, file, { contentType: file.type });
  return getDownloadURL(storageRef);
}

function mapSecondaryPrizesForWrite(prizes: GameSecondaryPrize[]) {
  return prizes
    .map((prize) => ({
      presentation: prize.description.trim(),
      name: prize.name.trim(),
      description: prize.description.trim(),
      count: Math.max(0, Math.trunc(readNumber(prize.count, 0))),
      image: prize.image?.trim() || "",
    }))
    .filter((prize) => prize.name || prize.description || prize.count > 0 || prize.image);
}

/**
 * Edits an existing game without ever resetting historical state.
 * In particular, created_time and hasWinner are deliberately untouched.
 */
export async function updateGame(input: UpdateGameInput) {
  const user = await ensureGamesAuthenticated();
  const ownerRef = await resolveMerchantOwnerReference(
    input.merchantCollectionName,
    input.merchantId,
  );

  let finalImageUrl = input.imageUrl;
  let finalMainPrizeImage = input.mainPrizeImage;
  const finalSecondaryPrizes = [...input.secondaryPrizes];

  if (input.imageFile) {
    finalImageUrl = await uploadGameCover(input.gameId, input.imageFile);
  }
  if (input.mainPrizeImageFile) {
    finalMainPrizeImage = await uploadPrizeImage(input.gameId, "main-prize", input.mainPrizeImageFile);
  }
  if (input.secondaryPrizeImageFiles?.length) {
    await Promise.all(
      input.secondaryPrizeImageFiles.map(async (file, index) => {
        if (!file || !finalSecondaryPrizes[index]) return;
        finalSecondaryPrizes[index] = {
          ...finalSecondaryPrizes[index],
          image: await uploadPrizeImage(input.gameId, `secondary-prize-${index + 1}`, file),
        };
      }),
    );
  }

  const startDate = input.startDate ? Timestamp.fromDate(new Date(input.startDate)) : null;
  const endDate = input.endDate ? Timestamp.fromDate(new Date(input.endDate)) : null;
  const merchantRef = input.merchantId
    ? doc(db, input.merchantCollectionName, input.merchantId)
    : null;
  const mainPrizeValue = input.hasMainPrize
    ? normalizePrizeValue(input.mainPrizeValue)
    : null;

  const prizeValidationError = validateGamePrizes({
    hasMainPrize: input.hasMainPrize,
    mainPrizeDescription: input.mainPrizeTitle.trim() || input.mainPrizeDescription,
    secondaryPrizes: input.secondaryPrizes,
  });
  if (prizeValidationError) throw new Error(prizeValidationError);

  const patch = {
    title: input.title.trim(),
    name: input.title.trim(),
    create_by: ownerRef ?? doc(db, "users", user.uid),
    description: input.description.trim(),
    conditions: input.description.trim(),
    merchantId: input.merchantId,
    merchant_id: input.merchantId,
    merchantName: input.merchantName.trim(),
    enseigne_name: input.merchantName.trim(),
    enseigne_id: merchantRef,
    merchantRef,
    ...(input.animationId
      ? { animation_id: input.animationId }
      : { animation_id: deleteField() }),
    startDate,
    start_date: startDate,
    endDate,
    end_date: endDate,
    game_type: "scratcher",
    imageUrl: finalImageUrl,
    photo: finalImageUrl,
    hasMainPrize: input.hasMainPrize,
    ...(input.hasMainPrize
      ? {
          main_prize_title: input.mainPrizeTitle.trim(),
          main_prize_description: input.mainPrizeDescription.trim(),
          main_prize_image: finalMainPrizeImage?.trim() || "",
        }
      : {
          main_prize_title: deleteField(),
          main_prize_description: deleteField(),
          main_prize_image: deleteField(),
        }),
    ...(input.hasMainPrize
      ? { prize_value: mainPrizeValue }
      : { prize_value: deleteField() }),
    secondary_prizes: mapSecondaryPrizesForWrite(finalSecondaryPrizes),
    prohibited_for_minors: input.restrictedToAdults,
    restrictedToAdults: input.restrictedToAdults,
    ...(input.qrConsumesParticipation === undefined
      ? {}
      : { qr_consumes_participation: input.qrConsumesParticipation }),
    updated_at: Timestamp.now(),
    ...buildStatusPatch(input.status),
  };

  await updateDoc(doc(db, input.collectionName, input.gameId), patch);

  return {
    imageUrl: finalImageUrl,
    mainPrizeImage: finalMainPrizeImage,
    secondaryPrizes: finalSecondaryPrizes,
  };
}

/** Creates a game for the selected merchant and attributes create_by to its owner account. */
export async function createGame(input: CreateGameInput): Promise<CreateGameResult> {
  const user = await ensureGamesAuthenticated();

  if (!input.merchantId) throw new Error("Choisis un commerçant.");
  if (!input.title.trim()) throw new Error("Le titre est obligatoire.");

  const startDate = new Date(`${input.startDate}T00:00:00`);
  const endDate = new Date(`${input.endDate}T23:59:59`);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    throw new Error("Les dates de début et de fin sont obligatoires.");
  }
  if (startDate.getTime() >= endDate.getTime()) {
    throw new Error("La date de début doit être avant la date de fin.");
  }

  const prizeValue = input.prizeValue.trim() ? normalizePrizeValue(input.prizeValue) : null;
  if (input.prizeValue.trim() && prizeValue === null) {
    throw new Error("La valeur du lot doit être un nombre positif.");
  }

  const prizeValidationError = validateGamePrizes({
    hasMainPrize: input.hasMainPrize,
    mainPrizeDescription: input.mainPrizeDescription,
    secondaryPrizes: input.secondaryPrizes,
  });
  if (prizeValidationError) throw new Error(prizeValidationError);
  const winnerEmail = input.winnerEmail ? buildGameWinnerEmailField(input.winnerEmail) : null;

  const merchantRef = doc(db, input.merchantCollectionName, input.merchantId);
  const merchantSnapshot = await getDoc(merchantRef);
  if (!merchantSnapshot.exists()) {
    throw new Error("Le commerce sélectionné n'existe plus. Rechargez la page.");
  }
  const merchantData = merchantSnapshot.data() as MerchantOwnerDocument & {
    email?: unknown;
    managed_by_admin?: unknown;
  };
  // Same ownership rules as the Cloud Functions, so no game is created that
  // the server would refuse at the first participation or draw.
  const shopOwner = resolveShopOwner(merchantData);
  const fulfillment = planGameFulfillment({
    owner: shopOwner,
    deliverer: input.prizeDeliverer,
    shop: merchantData,
    partnerEmail: input.partnerEmail,
  });
  const ownerRef = shopOwner.kind === "owner" ? doc(db, shopOwner.ownerPath) : null;
  const gameRef = doc(collection(db, input.collectionName));
  const now = new Date();

  let imageUrl: string | null = null;
  if (input.imageFile) imageUrl = await uploadGameCover(gameRef.id, input.imageFile);

  const descriptionPayload = buildCreateGameDescriptionPayload({
    accessMode: input.accessMode,
    gameDescription: input.gameDescription,
    mainPrizeDescription: input.mainPrizeDescription,
    hasMainPrize: input.hasMainPrize,
    prizeValue,
  });
  const qrLink = `https://play.proxiplay.fr/j/${gameRef.id}`;
  const secondaryPrizes = input.secondaryPrizes
    .map((prize) => ({
      presentation: prize.description.trim(),
      name: prize.name.trim(),
      description: prize.description.trim(),
      count: Math.max(0, Math.trunc(readNumber(prize.count, 0))),
      image: "",
    }))
    .filter((prize) => prize.name || prize.description || prize.count > 0);

  const payload = {
    title: input.title.trim(),
    name: input.title.trim(),
    create_by: ownerRef ?? doc(db, "users", user.uid),
    ...descriptionPayload,
    merchantId: input.merchantId,
    merchant_id: input.merchantId,
    merchantName: input.merchantName,
    enseigne_name: input.merchantName,
    enseigne_id: merchantRef,
    merchantRef,
    startDate: Timestamp.fromDate(startDate),
    start_date: Timestamp.fromDate(startDate),
    endDate: Timestamp.fromDate(endDate),
    end_date: Timestamp.fromDate(endDate),
    game_type: "scratcher",
    type: "standard",
    access_mode: input.accessMode,
    fulfillment_type: fulfillment.fulfillmentType,
    ...(fulfillment.fulfillmentType === "partner" ? { partner_delivery_enabled: true } : {}),
    ...(winnerEmail ? { [GAME_WINNER_EMAIL_FIELD]: { ...winnerEmail, updated_at: Timestamp.fromDate(now) } } : {}),
    ...(input.accessMode === "qr_only"
      ? { qr_consumes_participation: input.qrConsumesParticipation }
      : {}),
    created_time: Timestamp.fromDate(now),
    hasWinner: false,
    imageUrl: imageUrl ?? "",
    photo: imageUrl ?? "",
    sessionCount: 0,
    partiesCount: 0,
    hasMainPrize: input.hasMainPrize,
    secondary_prizes: secondaryPrizes,
    prohibited_for_minors: input.restrictedToAdults,
    restrictedToAdults: input.restrictedToAdults,
    qr_link: qrLink,
    qr_target: "game_detail",
    qr_version: 2,
    qr_created_at: Timestamp.fromDate(now),
    views: 0,
    favorites: 0,
    participations: 0,
    ...buildStatusPatch("brouillon"),
  };

  // Only a shop without an account is touched: the management flag and, when
  // it has none, the delivery e-mail. status / commercial_status are never
  // written and an existing e-mail is never replaced (planGameFulfillment).
  const batch = writeBatch(db);
  if (Object.keys(fulfillment.shopPatch).length > 0) batch.update(merchantRef, fulfillment.shopPatch);
  batch.set(gameRef, payload);
  await batch.commit();

  return {
    game: {
      id: gameRef.id,
      title: input.title.trim(),
      description: descriptionPayload.description,
      merchantId: input.merchantId,
      merchantName: input.merchantName,
      animationId: null,
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      startDateValue: startDate.getTime(),
      endDateValue: endDate.getTime(),
      status: "brouillon",
      imageUrl,
      isPrivate: false,
      sessionCount: 0,
      collectionName: input.collectionName,
      imageMissing: !imageUrl,
      hasMainPrize: input.hasMainPrize,
      mainPrizeTitle: input.hasMainPrize ? input.mainPrizeDescription.trim() : "",
      mainPrizeDescription: input.hasMainPrize ? input.mainPrizeDescription.trim() : "",
      mainPrizeValue: input.hasMainPrize && prizeValue !== null ? String(prizeValue) : "",
      mainPrizeImage: null,
      secondaryPrizes: secondaryPrizes.map((prize, index) => ({
        id: `secondary-${index}`,
        name: prize.name,
        description: prize.description,
        count: String(prize.count),
        image: null,
      })),
      accessMode: input.accessMode,
      restrictedToAdults: input.restrictedToAdults,
      qrConsumesParticipation:
        input.accessMode === "qr_only" ? input.qrConsumesParticipation : true,
      isFinalized: false,
      isRelaunchWorkflow: false,
      instantWinnersReady: false,
      hasWinner: false,
      mainPrizeWinnerId: null,
      drawStatus: null,
      drawnAt: null,
    },
  };
}

function timestampFromSource(data: DocumentData, snake: string, camel: string) {
  const snakeValue = data[snake];
  if (snakeValue instanceof Timestamp) return snakeValue;
  const camelValue = data[camel];
  return camelValue instanceof Timestamp ? camelValue : null;
}

function mapSecondaryPrizesFromSource(value: unknown): GameSecondaryPrize[] {
  if (!Array.isArray(value)) return [];
  return value.map((raw, index) => {
    const prize = (raw ?? {}) as Record<string, unknown>;
    const description = readString(prize.presentation) || readString(prize.description);
    return {
      id: `secondary-prize-${index + 1}`,
      name: readString(prize.name),
      description,
      presentation: description,
      count: String(Math.max(0, Math.trunc(readNumber(prize.count, 0)))),
      image: readString(prize.image) || null,
    };
  });
}

/**
 * Duplicates configuration only. The duplicate is a brand-new draft with a
 * new id, creation date, QR link and zero history/counters/winners.
 */
export async function duplicateGameDocument(
  input: DuplicateGameInput,
  merchantCollectionName: MerchantCollectionName = "enseignes",
): Promise<DuplicateGameResult> {
  const user = await ensureGamesAuthenticated();
  const sourceRef = doc(db, input.collectionName, input.gameId);
  const sourceSnapshot = await getDoc(sourceRef);
  if (!sourceSnapshot.exists()) throw new Error("Le jeu a dupliquer est introuvable.");

  const source = sourceSnapshot.data();
  const merchantId =
    readString(source.merchantId) ||
    readString(source.merchant_id) ||
    (source.enseigne_id instanceof Object && "id" in source.enseigne_id
      ? readString((source.enseigne_id as { id?: string }).id)
      : "");
  const merchantName = readString(source.merchantName) || readString(source.enseigne_name);
  const merchantRef = merchantId ? doc(db, merchantCollectionName, merchantId) : null;
  const ownerRef = await resolveMerchantOwnerReference(
    merchantCollectionName,
    merchantId || null,
  );

  const createdRef = doc(collection(db, input.collectionName));
  const now = Timestamp.now();
  const hasMainPrize = resolveHasMainPrize(source.hasMainPrize, source.prize_value);
  const duplicatedMainPrizeFields = resolveDuplicatedMainPrizeFields(source);
  const secondaryPrizes = Array.isArray(source.secondary_prizes)
    ? source.secondary_prizes.map((prize) => ({ ...(prize ?? {}) }))
    : [];
  const qrLink = `https://play.proxiplay.fr/j/${createdRef.id}`;

  const payload: Record<string, unknown> = {
    title: readString(source.title) || readString(source.name),
    name: readString(source.name) || readString(source.title),
    create_by: ownerRef ?? doc(db, "users", user.uid),
    description: readString(source.description),
    conditions: readString(source.conditions) || readString(source.description),
    merchantId: merchantId || null,
    merchant_id: merchantId || null,
    merchantName,
    enseigne_name: merchantName,
    enseigne_id: merchantRef,
    merchantRef,
    ...(source.animation_id ? { animation_id: source.animation_id } : {}),
    ...(source.campaign_id ? { campaign_id: source.campaign_id } : {}),
    game_type: readString(source.game_type, "scratcher"),
    type: readString(source.type, "standard"),
    access_mode: readString(source.access_mode, "public"),
    // Without these, a relaunch of an ownerless game would be refused by the
    // Functions ("Remise du lot non configuree"). The duplicate has no
    // historic prize, so keeping the per-game partner activation is safe.
    ...(["merchant", "partner", "platform"].includes(readString(source.fulfillment_type))
      ? { fulfillment_type: source.fulfillment_type }
      : {}),
    ...(source.partner_delivery_enabled === true ? { partner_delivery_enabled: true } : {}),
    // L'email propre au jeu suit le jeu dans sa nouvelle edition.
    ...(source[GAME_WINNER_EMAIL_FIELD] && typeof source[GAME_WINNER_EMAIL_FIELD] === "object"
      ? { [GAME_WINNER_EMAIL_FIELD]: { ...source[GAME_WINNER_EMAIL_FIELD] } }
      : {}),
    ...(readString(source.access_mode) === "qr_only"
      ? { qr_consumes_participation: source.qr_consumes_participation !== false }
      : {}),
    created_time: now,
    hasWinner: false,
    imageUrl: readString(source.imageUrl) || readString(source.photo) || readString(source.coverUrl),
    photo: readString(source.photo) || readString(source.imageUrl) || readString(source.coverUrl),
    hasMainPrize,
    ...(hasMainPrize
      ? {
          main_prize_title: duplicatedMainPrizeFields.mainPrizeTitle,
          main_prize_description: duplicatedMainPrizeFields.mainPrizeDescription,
          main_prize_image: readString(source.main_prize_image),
        }
      : {}),
    secondary_prizes: secondaryPrizes,
    prohibited_for_minors: readBoolean(
      source.prohibited_for_minors,
      readBoolean(source.restrictedToAdults, false),
    ),
    restrictedToAdults: readBoolean(
      source.restrictedToAdults,
      readBoolean(source.prohibited_for_minors, false),
    ),
    qr_link: qrLink,
    qr_target: readString(source.qr_target, "game_detail"),
    qr_version: readNumber(source.qr_version, 2),
    qr_created_at: now,
    sessionCount: 0,
    partiesCount: 0,
    participations: 0,
    participations_count: 0,
    views: 0,
    favorites: 0,
    ...buildStatusPatch("brouillon"),
    relaunch_workflow: true,
    instant_winners_ready: false,
  };

  if (hasMainPrize && source.prize_value !== undefined && source.prize_value !== null) {
    payload.prize_value = source.prize_value;
  }

  await setDoc(createdRef, payload);

  const imageUrl = readString(payload.imageUrl) || null;
  const mainPrizeValue = source.prize_value == null ? "" : String(source.prize_value);
  const mappedSecondaryPrizes = mapSecondaryPrizesFromSource(source.secondary_prizes);

  const game: Game = {
    id: createdRef.id,
    title: readString(payload.title),
    description: readString(payload.description),
    merchantId: merchantId || null,
    merchantName,
    animationId: readString(source.animation_id) || readString(source.campaign_id) || null,
    startDate: null,
    endDate: null,
    startDateValue: null,
    endDateValue: null,
    status: "brouillon",
    imageUrl,
    isPrivate: false,
    sessionCount: 0,
    collectionName: input.collectionName,
    imageMissing: !imageUrl,
    hasMainPrize,
    ...duplicatedMainPrizeFields,
    mainPrizeValue,
    mainPrizeImage: readString(source.main_prize_image) || null,
    secondaryPrizes: mappedSecondaryPrizes,
    accessMode: source.access_mode === "qr_only" ? "qr_only" : "public",
    restrictedToAdults: readBoolean(
      source.restrictedToAdults,
      readBoolean(source.prohibited_for_minors, false),
    ),
    qrConsumesParticipation: source.qr_consumes_participation !== false,
    isFinalized: false,
    isRelaunchWorkflow: true,
    instantWinnersReady: false,
    hasWinner: false,
    mainPrizeWinnerId: null,
    drawStatus: null,
    drawnAt: null,
  };

  return { game };
}
