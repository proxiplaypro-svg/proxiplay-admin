"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type DocumentReference,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { GameCard } from "@/components/admin/jeux/GameCard";
import {
  GameFilters,
  type GamesFilterValue,
  type GamesSortValue,
} from "@/components/admin/jeux/GameFilters";
import { GameEditModal } from "@/components/admin/jeux/GameEditModal";
import { duplicateGame } from "@/lib/firebase/adminActions";
import { db } from "@/lib/firebase/client-app";
import { adminGameState } from "@/lib/admin/gamePublication";
import { createExactCountCache, loadExactCounts } from "@/lib/admin/exactCounts";
import { merchantDeliveryInfo } from "@/lib/admin/gameFulfillment";
import { resolveHasMainPrize, resolveMainPrizeFields } from "@/lib/firebase/gamePrizeValidation";
import {
  deriveGameFinalization,
  ensureGamesAuthenticated,
  getGamesQueryErrorMessage,
  updateGame,
  updateGameStatus,
} from "@/lib/firebase/gamesQueries";
import type {
  AnimationOption,
  Game,
  GameMerchantOption,
  GameSecondaryPrize,
} from "@/types/dashboard";

type GameCollectionName = "games" | "jeux";
type MerchantCollectionName = "enseignes" | "merchants";

type FirestoreGameDocument = {
  access_mode?: "public" | "qr_only";
  title?: string;
  name?: string;
  description?: string;
  conditions?: string;
  animation_id?: string | null;
  campaign_id?: string | null;
  merchantId?: string;
  merchant_id?: string;
  enseigne_name?: string;
  merchantName?: string;
  enseigne_id?: DocumentReference | string | null;
  start_date?: Timestamp;
  startDate?: Timestamp;
  end_date?: Timestamp;
  endDate?: Timestamp;
  status?: string;
  imageUrl?: string;
  photo?: string;
  coverUrl?: string;
  visible_public?: boolean;
  visible_public_auto_published?: boolean;
  unique_players_count?: number;
  deleted?: boolean;
  relaunch_workflow?: boolean;
  instant_winners_ready?: boolean;
  isPrivate?: boolean;
  private?: boolean;
  sessionCount?: number | string;
  partiesCount?: number | string;
  participations?: number | string;
  participations_count?: number | string;
  hasMainPrize?: boolean;
  main_prize_title?: string;
  main_prize_description?: string;
  prize_value?: number | string | null;
  main_prize_image?: string;
  secondary_prizes?: Array<{
    name?: string;
    presentation?: string;
    description?: string;
    count?: number | string;
    image?: string;
  }> | null;
  restrictedToAdults?: boolean;
  qr_consumes_participation?: boolean;
  // Marqueurs de finalisation : voir isGameFinalized() dans
  // firestore.rules (le vrai point d'application) et la meme note dans
  // lib/firebase/gamesQueries.ts.
  hasWinner?: boolean;
  main_prize_winner?: DocumentReference | string | null;
  draw_status?: string | null;
  drawn_at?: Timestamp | null;
};

type FirestoreMerchantDocument = {
  name?: string;
  title?: string;
  merchantName?: string;
  owner?: DocumentReference | string | null;
  owner_id?: DocumentReference | null;
  email?: string;
};

type FirestoreAnimationDocument = {
  name?: string;
  status?: string;
};

function readText(...values: Array<string | null | undefined>) {
  for (const value of values) {
    const normalized = value?.trim();

    if (normalized) {
      return normalized;
    }
  }

  return "";
}

function readNullableText(...values: Array<string | null | undefined>) {
  const value = readText(...values);
  return value.length > 0 ? value : null;
}

function readNumber(...values: Array<number | string | null | undefined>) {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) {
      return Math.trunc(value);
    }

    if (typeof value === "string" && value.trim().length > 0) {
      const parsed = Number.parseInt(value, 10);

      if (!Number.isNaN(parsed)) {
        return parsed;
      }
    }
  }

  return 0;
}

function readLargestNumber(...values: Array<number | string | null | undefined>) {
  return values.reduce<number>((largest, value) => Math.max(largest, readNumber(value)), 0);
}

function readOptionalNumber(...values: Array<number | string | null | undefined>) {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }

    if (typeof value === "string" && value.trim().length > 0) {
      const parsed = Number.parseFloat(value);

      if (!Number.isNaN(parsed) && Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return null;
}

function readTimestamp(...values: Array<Timestamp | null | undefined>) {
  return values.find((value) => value instanceof Timestamp) ?? null;
}

function buildSecondaryPrizeId(index: number) {
  return `secondary-prize-${index + 1}`;
}

function mapSecondaryPrize(
  prize: NonNullable<FirestoreGameDocument["secondary_prizes"]>[number],
  index: number,
): GameSecondaryPrize {
  const presentation = readText(prize?.presentation, prize?.description);

  return {
    id: buildSecondaryPrizeId(index),
    name: readText(prize?.name),
    description: presentation,
    presentation,
    count:
      prize?.count === undefined || prize.count === null
        ? ""
        : typeof prize.count === "number"
          ? String(Math.trunc(prize.count))
          : prize.count.trim(),
    image: readNullableText(prize?.image),
  };
}

function readMerchantId(value: FirestoreGameDocument["enseigne_id"], fallback?: string | null) {
  if (typeof fallback === "string" && fallback.trim().length > 0) {
    return fallback.trim();
  }

  if (!value) {
    return null;
  }

  if (typeof value === "string") {
    return value.trim() || null;
  }

  return value.id ?? null;
}

function normalizeStatus(value: string | null | undefined) {
  const normalized = value?.trim().toLowerCase();

  switch (normalized) {
    case "active":
    case "actif":
    case "public":
      return "actif" as const;
    case "expired":
    case "expire":
    case "expiré":
    case "termine":
    case "terminé":
      return "expire" as const;
    case "draft":
    case "brouillon":
    case "inactive":
    case "inactif":
      return "brouillon" as const;
    case "private":
    case "prive":
    case "privé":
      return "prive" as const;
    default:
      return null;
  }
}

// Same rule as the app and participateInGameTransaction (gamePublication.ts):
// a draft is no longer shown as active just because it has activity; a
// launched game with stale draft flags is active with an alert instead.
function derivePublication(game: FirestoreGameDocument, now = Date.now()) {
  const explicitExpired = normalizeStatus(game.status) === "expire";
  const participations = readLargestNumber(game.participations, game.participations_count);
  return adminGameState({
    status: game.status,
    deleted: game.deleted,
    visible_public: game.visible_public,
    visible_public_auto_published: game.visible_public_auto_published,
    unique_players_count: game.unique_players_count,
    participations,
    isPrivate: game.isPrivate === true || game.private === true,
    endMs: explicitExpired ? 0 : readTimestamp(game.end_date, game.endDate)?.toMillis() ?? null,
    startMs: readTimestamp(game.start_date, game.startDate)?.toMillis() ?? null,
  }, now);
}


function mapMerchantOption(
  snapshot: QueryDocumentSnapshot<DocumentData>,
  collectionName: MerchantCollectionName,
): GameMerchantOption {
  const merchant = snapshot.data() as FirestoreMerchantDocument;

  return {
    id: snapshot.id,
    name: readText(merchant.name, merchant.title, merchant.merchantName, "Marchand sans nom"),
    collectionName,
    // Same ownership rules as createGame and the Cloud Functions (shopOwnerPath).
    ...merchantDeliveryInfo(merchant),
  };
}

function mapAnimationOption(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): AnimationOption {
  const animation = snapshot.data() as FirestoreAnimationDocument;

  return {
    id: snapshot.id,
    name: readText(animation.name, "Animation sans nom"),
  };
}

async function tryReadMerchantCollection(collectionName: MerchantCollectionName) {
  const snapshot = await getDocs(query(collection(db, collectionName), limit(100)));

  return snapshot.docs
    .map((entry) => mapMerchantOption(entry, collectionName))
    .sort((left, right) => left.name.localeCompare(right.name, "fr"));
}

async function loadMerchantOptions() {
  const candidates: MerchantCollectionName[] = ["enseignes", "merchants"];

  for (const candidate of candidates) {
    try {
      const merchantOptions = await tryReadMerchantCollection(candidate);
      return {
        merchantCollectionName: candidate,
        merchantOptions,
      };
    } catch {
      continue;
    }
  }

  return {
    merchantCollectionName: "enseignes" as MerchantCollectionName,
    merchantOptions: [] as GameMerchantOption[],
  };
}

async function loadGamesForMerchant(
  gameCollection: GameCollectionName,
  merchantCollectionName: MerchantCollectionName,
  merchantId: string,
) {
  const merchantRef = doc(db, merchantCollectionName, merchantId);
  const attempts = [
    query(collection(db, gameCollection), where("enseigne_id", "==", merchantRef)),
    query(collection(db, gameCollection), where("merchantId", "==", merchantId)),
    query(collection(db, gameCollection), where("merchant_id", "==", merchantId)),
  ];
  const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();

  for (const attempt of attempts) {
    try {
      const snapshot = await getDocs(attempt);

      snapshot.docs.forEach((entry) => {
        docsById.set(entry.id, entry);
      });
    } catch (error) {
      console.warn("Unable to query games for merchant with one strategy", {
        merchantId,
        gameCollection,
        error,
      });
    }
  }

  return [...docsById.values()];
}

function mapGameDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
  collectionName: GameCollectionName,
  merchantsById: Map<string, GameMerchantOption>,
  sessionCountOverride?: number,
): Game {
  const game = snapshot.data() as FirestoreGameDocument;
  const title = readText(game.title, game.name, "Jeu sans titre");
  const description = readText(game.description, game.conditions);
  const merchantId = readMerchantId(game.enseigne_id, game.merchantId ?? game.merchant_id ?? null);
  const merchantName =
    readNullableText(
      game.merchantName,
      game.enseigne_name,
      merchantId ? merchantsById.get(merchantId)?.name : null,
    ) ?? "Marchand inconnu";
  const startTimestamp = readTimestamp(game.start_date, game.startDate);
  const endTimestamp = readTimestamp(game.end_date, game.endDate);
  const imageUrl = readNullableText(game.imageUrl, game.photo, game.coverUrl);
  const publication = derivePublication(game);
  const status = publication.status;
  const mainPrizeValue = readOptionalNumber(game.prize_value);
  const secondaryPrizes = Array.isArray(game.secondary_prizes)
    ? game.secondary_prizes.map((prize, index) => mapSecondaryPrize(prize, index))
    : [];

  return {
    id: snapshot.id,
    title,
    description,
    merchantId,
    merchantName,
    animationId: readNullableText(game.animation_id, game.campaign_id),
    startDate: startTimestamp ? startTimestamp.toDate().toISOString() : null,
    endDate: endTimestamp ? endTimestamp.toDate().toISOString() : null,
    startDateValue: startTimestamp?.toMillis() ?? null,
    endDateValue: endTimestamp?.toMillis() ?? null,
    status,
    publicationAlert: publication.publicationAlert,
    imageUrl,
    isPrivate: status === "prive",
    sessionCount:
      typeof sessionCountOverride === "number"
        ? sessionCountOverride
        : readLargestNumber(
            game.sessionCount,
            game.partiesCount,
            game.participations,
            game.participations_count,
          ),
    collectionName,
    imageMissing: !imageUrl,
    hasMainPrize: resolveHasMainPrize(game.hasMainPrize, mainPrizeValue),
    ...resolveMainPrizeFields(game),
    mainPrizeValue: mainPrizeValue === null ? "" : String(mainPrizeValue),
    mainPrizeImage: readNullableText(game.main_prize_image),
    secondaryPrizes,
    restrictedToAdults: game.restrictedToAdults === true,
    accessMode: game.access_mode === "qr_only" ? "qr_only" : "public",
    qrConsumesParticipation: game.qr_consumes_participation !== false,
    isRelaunchWorkflow: game.relaunch_workflow === true,
    instantWinnersReady: game.instant_winners_ready === true,
    ...deriveGameFinalization(game),
  };
}

// Games already counted are not recounted when the page is reopened, the
// merchant filter changes or "Charger plus" runs, for a few minutes.
const playedCountCache = createExactCountCache(5 * 60 * 1000);

// "Parties jouées" is the exact number of participation documents, from a
// count() aggregation (about one read per 1,000 participations) instead of
// downloading them. The stored games.participations counter is not used: it
// is never decremented and overstates some games.
async function buildGamesWithRealParticipantCounts(
  snapshots: QueryDocumentSnapshot<DocumentData>[],
  collectionName: GameCollectionName,
  merchantsById: Map<string, GameMerchantOption>,
) {
  const refsByPath = new Map(snapshots.map((snapshot) => [snapshot.ref.path, snapshot.ref]));
  const playedCounts = await loadExactCounts(
    [...refsByPath.keys()],
    async (path) =>
      (await getCountFromServer(collection(refsByPath.get(path)!, "participants"))).data().count,
    { cache: playedCountCache, concurrency: 6 },
  );

  return snapshots.map((snapshot) => {
    const playedCount = playedCounts.get(snapshot.ref.path) ?? null;
    return {
      ...mapGameDocument(snapshot, collectionName, merchantsById, playedCount ?? 0),
      sessionCountUnavailable: playedCount === null,
    };
  });
}

function formatCount(value: number) {
  return new Intl.NumberFormat("fr-FR").format(value);
}

function buildCsv(games: Game[]) {
  const lines = [
    ["Titre", "Marchand", "Statut", "Date début", "Date fin", "Parties"].join(";"),
    ...games.map((game) =>
      [
        `"${game.title.replaceAll('"', '""')}"`,
        `"${game.merchantName.replaceAll('"', '""')}"`,
        game.status,
        game.startDate ?? "",
        game.endDate ?? "",
        game.sessionCountUnavailable ? "" : String(game.sessionCount),
      ].join(";"),
    ),
  ];

  return lines.join("\n");
}

function AdminGamesPageInner() {
  const searchParams = useSearchParams();
  const [games, setGames] = useState<Game[]>([]);
  const [merchants, setMerchants] = useState<GameMerchantOption[]>([]);
  const [animations, setAnimations] = useState<AnimationOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<GamesFilterValue>("tous");
  const [merchantFilter, setMerchantFilter] = useState(() => searchParams.get("merchantId") ?? "tous");
  const [merchantSearch, setMerchantSearch] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<GamesSortValue>("created_desc");
  const [selectedGame, setSelectedGame] = useState<Game | null>(null);
  const [modalMode, setModalMode] = useState<"edit" | "duplicate">("edit");
  const [merchantCollectionName, setMerchantCollectionName] = useState<"enseignes" | "merchants">(
    "enseignes",
  );
  const [togglePendingId, setTogglePendingId] = useState<string | null>(null);
  const [duplicatePendingId, setDuplicatePendingId] = useState<string | null>(null);
  const [modalSaving, setModalSaving] = useState(false);
  const [modalFeedback, setModalFeedback] = useState<string | null>(null);
  const [modalFeedbackTone, setModalFeedbackTone] = useState<"success" | "error" | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const lastDocRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const gameCollectionRef = useRef<GameCollectionName>("games");

  useEffect(() => {
    setMerchantFilter(searchParams.get("merchantId") ?? "tous");
  }, [searchParams]);

  useEffect(() => {
    let active = true;

    const load = async () => {
      setLoading(true);
      setError(null);

      try {
        await ensureGamesAuthenticated();

        const fetchGames = async () => {
          const gamesSnapshot = await getDocs(
            query(collection(db, "games"), orderBy("end_date", "desc"), limit(30)),
          );
          const gameCollection: GameCollectionName = gamesSnapshot.empty ? "jeux" : "games";
          const finalSnapshot = gamesSnapshot.empty
            ? await getDocs(query(collection(db, "jeux"), orderBy("end_date", "desc"), limit(30)))
            : gamesSnapshot;

          return { gameCollection, finalSnapshot };
        };

        const [
          { gameCollection, finalSnapshot },
          { merchantCollectionName: resolvedMerchantCollectionName, merchantOptions },
          activeAnimationsSnapshot,
        ] = await Promise.all([
          fetchGames(),
          loadMerchantOptions(),
          getDocs(query(collection(db, "animations"), where("status", "==", "active"))),
        ]);
        const merchantsById = new Map(merchantOptions.map((merchant) => [merchant.id, merchant]));
        const activeAnimations = activeAnimationsSnapshot.docs
          .map((snapshot) => mapAnimationOption(snapshot))
          .sort((left, right) => left.name.localeCompare(right.name, "fr"));
        const selectedMerchantId = merchantFilter !== "tous" ? merchantFilter.trim() : "";
        const merchantSpecificDocs =
          selectedMerchantId.length > 0
            ? await loadGamesForMerchant(
                gameCollection,
                resolvedMerchantCollectionName,
                selectedMerchantId,
              )
            : finalSnapshot.docs;
        const gameItems = (await buildGamesWithRealParticipantCounts(
          merchantSpecificDocs,
          gameCollection,
          merchantsById,
        ))
          .sort((left, right) => (right.startDateValue ?? 0) - (left.startDateValue ?? 0));

        if (!active) {
          return;
        }

        gameCollectionRef.current = gameCollection;
        lastDocRef.current =
          selectedMerchantId.length > 0
            ? null
            : finalSnapshot.docs[finalSnapshot.docs.length - 1] ?? null;
        setHasMore(selectedMerchantId.length === 0 && finalSnapshot.docs.length === 30);
        setGames(gameItems);
        setMerchants(merchantOptions);
        setAnimations(activeAnimations);
        setMerchantCollectionName(resolvedMerchantCollectionName);
      } catch (loadError) {
        console.error(loadError);

        if (active) {
          setHasMore(false);
          setError(getGamesQueryErrorMessage(loadError));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void load();

    return () => {
      active = false;
    };
  }, [merchantFilter]);

  const filteredGames = useMemo(() => {
      const normalizedSearch = search.trim().toLowerCase();
      const normalizedMerchantSearch = merchantSearch.trim().toLowerCase();
      const result = games.filter((game) => {
        const matchesStatus = statusFilter === "tous" || game.status === statusFilter;
        const matchesMerchant = merchantFilter === "tous" || game.merchantId === merchantFilter;
        const matchesMerchantSearch =
          normalizedMerchantSearch.length === 0 ||
          game.merchantName.toLowerCase().includes(normalizedMerchantSearch);
        const matchesSearch =
          normalizedSearch.length === 0 || game.title.toLowerCase().includes(normalizedSearch);

      return matchesStatus && matchesMerchant && matchesMerchantSearch && matchesSearch;
    });

    return result.sort((left, right) => {
      if (sort === "sessions_desc") {
        // An unavailable count sorts last, not as a played-0 game.
        const sessions = (game: Game) => (game.sessionCountUnavailable ? -1 : game.sessionCount);
        return sessions(right) - sessions(left);
      }

      if (sort === "created_desc") {
        return (right.startDateValue ?? 0) - (left.startDateValue ?? 0);
      }

      const leftEnd = left.endDateValue ?? 0;
      const rightEnd = right.endDateValue ?? 0;

      return sort === "end_desc" ? rightEnd - leftEnd : leftEnd - rightEnd;
    });
  }, [games, merchantFilter, merchantSearch, search, sort, statusFilter]);

  const summary = useMemo(() => {
    const total = games.length;
    const active = games.filter((game) => game.status === "actif").length;
    const expiringSoon = games.filter((game) => {
      if (game.status !== "actif" || !game.endDateValue) {
        return false;
      }

      const remaining = game.endDateValue - Date.now();
      return remaining > 0 && remaining <= 7 * 24 * 60 * 60 * 1000;
    }).length;
    const toFix = games.filter((game) => game.imageMissing).length;

    return `${formatCount(total)} jeux au total · ${formatCount(active)} actifs · ${formatCount(
      expiringSoon,
    )} expirent bientôt · ${formatCount(toFix)} à corriger`;
  }, [games]);

  const handleExportCsv = () => {
    const blob = new Blob([buildCsv(filteredGames)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "proxiplay-jeux.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleToggle = async (game: Game) => {
    if (game.isRelaunchWorkflow && !game.instantWinnersReady) {
      setError("Generez les lots instantanes avant de publier ce brouillon.");
      return;
    }
    const previousStatus = game.status;
    // Switching a published game off is an explicit deactivation, which the
    // app and the backend always honour; "brouillon" would be ambiguous for a
    // game that players already use (see gamePublication.ts).
    const nextStatus = game.status === "actif" || game.status === "prive" ? "desactive" : "actif";

    setTogglePendingId(game.id);
    setGames((current) =>
      current.map((item) =>
        item.id === game.id ? { ...item, status: nextStatus, publicationAlert: null } : item,
      ),
    );

    try {
      await updateGameStatus({
        gameId: game.id,
        collectionName: game.collectionName,
        status: nextStatus,
      });
    } catch (toggleError) {
      console.error(toggleError);
      setGames((current) =>
        current.map((item) => (item.id === game.id ? { ...item, status: previousStatus } : item)),
      );
      setError(getGamesQueryErrorMessage(toggleError));
    } finally {
      setTogglePendingId(null);
    }
  };

  const handleDuplicate = async (game: Game) => {
    setDuplicatePendingId(game.id);
    setError(null);
    setSuccessMessage(null);

    try {
      const result = await duplicateGame({
        gameId: game.id,
        collectionName: game.collectionName,
        merchantCollectionName,
      });

      setGames((current) => [result.game, ...current]);
      setSelectedGame(result.game);
      setModalMode("duplicate");
      setModalFeedback("Copie créée. Tu peux ajuster les champs avant publication.");
      if (modalMode === "duplicate") {
        setSuccessMessage("Jeu relancÃ© avec succÃ¨s.");
        setModalFeedback("Jeu relancÃ© avec succÃ¨s.");
      }
      setModalFeedbackTone("success");
    } catch (duplicateError) {
      console.error(duplicateError);
      setError(getGamesQueryErrorMessage(duplicateError));
    } finally {
      setDuplicatePendingId(null);
    }
  };

  const handleSave = async (payload: {
    title: string;
    description: string;
    merchantId: string | null;
    merchantName: string;
    animationId: string | null;
    startDate: string | null;
    endDate: string | null;
    status: Game["status"];
    imageUrl: string | null;
    imageFile: File | null;
    hasMainPrize: boolean;
    mainPrizeTitle: string;
    mainPrizeDescription: string;
    mainPrizeValue: string;
    mainPrizeImage: string | null;
    mainPrizeImageFile: File | null;
    secondaryPrizes: GameSecondaryPrize[];
    restrictedToAdults: boolean;
    qrConsumesParticipation?: boolean;
  }) => {
    if (!selectedGame) {
      return;
    }

    setModalSaving(true);
    setModalFeedback(null);
    setModalFeedbackTone(null);

    // Une relance (admin "Dupliquer"/"Relancer le jeu") ne doit jamais
    // publier un jeu dont les lots secondaires configures n'ont pas de
    // calendrier d'instants garanti : elle reste en brouillon (non visible
    // des joueurs) tant que generateInstantWinnersForGame n'a pas reussi.
    const isRelaunch = selectedGame.isRelaunchWorkflow;
    const hasInstantWinners = payload.secondaryPrizes.some(
      (prize) => (Number.parseInt(prize.count, 10) || 0) > 0,
    );

    try {
      const result = await updateGame({
        gameId: selectedGame.id,
        collectionName: selectedGame.collectionName,
        merchantCollectionName,
        ...payload,
        status: isRelaunch && hasInstantWinners && !selectedGame.instantWinnersReady ? "brouillon" : payload.status,
        restrictedToAdults: payload.restrictedToAdults,
        relaunchWorkflow: isRelaunch,
        instantWinnersReady: isRelaunch
          ? selectedGame.instantWinnersReady && payload.status === "actif"
          : undefined,
      });

      const effectiveStatus: Game["status"] =
        isRelaunch && hasInstantWinners && !selectedGame.instantWinnersReady ? "brouillon" : payload.status;

      const updatedGame: Game = {
        ...selectedGame,
        title: payload.title,
        description: payload.description,
        merchantId: payload.merchantId,
        merchantName: payload.merchantName,
        animationId: payload.animationId,
        startDate: payload.startDate,
        endDate: payload.endDate,
        startDateValue: payload.startDate ? new Date(payload.startDate).getTime() : null,
        endDateValue: payload.endDate ? new Date(payload.endDate).getTime() : null,
        status: effectiveStatus,
        imageUrl: result.imageUrl,
        isPrivate: effectiveStatus === "prive",
        imageMissing: !result.imageUrl,
        hasMainPrize: payload.hasMainPrize,
        mainPrizeTitle: payload.mainPrizeTitle,
        mainPrizeDescription: payload.mainPrizeDescription,
        mainPrizeValue: payload.mainPrizeValue,
        mainPrizeImage: result.mainPrizeImage,
        secondaryPrizes: result.secondaryPrizes,
        restrictedToAdults: payload.restrictedToAdults,
        qrConsumesParticipation:
          payload.qrConsumesParticipation ?? selectedGame.qrConsumesParticipation,
        isRelaunchWorkflow: isRelaunch,
        instantWinnersReady: isRelaunch
          ? selectedGame.instantWinnersReady && payload.status === "actif"
          : selectedGame.instantWinnersReady,
      };

      setGames((current) =>
        current.map((game) => (game.id === updatedGame.id ? updatedGame : game)),
      );
      setSelectedGame(null);
      setModalMode("edit");
      setSuccessMessage("Jeu enregistrÃ© avec succÃ¨s.");
      setModalFeedback("Jeu enregistré avec succès.");
      setModalFeedbackTone("success");
    } catch (saveError) {
      console.error(saveError);
      setModalFeedback(getGamesQueryErrorMessage(saveError));
      setModalFeedbackTone("error");
    } finally {
      setModalSaving(false);
    }
  };

  const handleDelete = async (game: Game) => {
    try {
      await deleteDoc(doc(db, game.collectionName, game.id));
      setGames((current) => current.filter((item) => item.id !== game.id));
      setSelectedGame(null);
    } catch (deleteError) {
      console.error(deleteError);
      setError(getGamesQueryErrorMessage(deleteError));
    }
  };

  const handleLoadMore = async () => {
    if (!lastDocRef.current || loadingMore) return;

    setLoadingMore(true);

    try {
      const moreQuery = query(
        collection(db, gameCollectionRef.current),
        orderBy("end_date", "desc"),
        startAfter(lastDocRef.current),
        limit(30),
      );
      const moreSnapshot = await getDocs(moreQuery);
      lastDocRef.current = moreSnapshot.docs[moreSnapshot.docs.length - 1] ?? null;
      setHasMore(moreSnapshot.docs.length === 30);
      const merchantsById = new Map(merchants.map((merchant) => [merchant.id, merchant]));
      const moreGames = await buildGamesWithRealParticipantCounts(
        moreSnapshot.docs,
        gameCollectionRef.current,
        merchantsById,
      );
      setGames((current) => [...current, ...moreGames]);
    } catch (loadMoreError) {
      console.error(loadMoreError);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <section className="flex flex-col gap-4 bg-[#F7F7F5] text-[#1A1A1A]">
      <header className="flex flex-col gap-3 bg-[#F7F7F5] lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-[-0.03em] text-[#1A1A1A]">Jeux &amp; campagnes</h1>
          <p className="mt-1 text-[13px] text-[#666666]">{summary}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link className="rounded-[8px] border border-[#E0E0DA] bg-white px-4 py-[10px] text-[12px] font-medium text-[#1A1A1A] transition hover:bg-[#FAFAF8]" href="/admin/parrainage/jeu">Jeu parrainage</Link>
          <Link
            className="rounded-[8px] border border-[#E0E0DA] bg-white px-4 py-[10px] text-[12px] font-medium text-[#1A1A1A] transition hover:bg-[#FAFAF8]"
            href="/admin/games/assiduite"
          >
            Défi d&apos;assiduité
          </Link>
          <Link
            className="rounded-[8px] border border-[#E0E0DA] bg-white px-4 py-[10px] text-[12px] font-medium text-[#1A1A1A] transition hover:bg-[#FAFAF8]"
            href="/admin/games/new"
          >
            Jeux à scanner
          </Link>
          <Link
            className="rounded-[8px] border border-[#E0E0DA] bg-white px-4 py-[10px] text-[12px] font-medium text-[#1A1A1A] transition hover:bg-[#FAFAF8]"
            href="/admin/games/new-scratch"
          >
            + Nouveau jeu
          </Link>
        </div>
      </header>

      <GameFilters
        status={statusFilter}
        merchantId={merchantFilter}
        merchantSearch={merchantSearch}
        search={search}
        sort={sort}
        merchants={merchants}
        onStatusChange={setStatusFilter}
        onMerchantChange={setMerchantFilter}
        onMerchantSearchChange={setMerchantSearch}
        onSearchChange={setSearch}
        onSortChange={setSort}
      />
      <div className="flex justify-end"><button type="button" className="rounded-[8px] border border-[#E0E0DA] bg-white px-4 py-2 text-[12px] font-medium text-[#1A1A1A]" onClick={handleExportCsv}>Exporter CSV</button></div>

      {error ? (
        <div className="rounded-[12px] border border-[#F09595] bg-[#FCEBEB] px-4 py-3 text-[12px] text-[#A32D2D]">
          {error}
        </div>
      ) : null}

      {successMessage ? (
        <div className="rounded-[12px] border border-[#B9D98E] bg-[#F2F8E8] px-4 py-3 text-[12px] text-[#3B6D11]">
          {successMessage}
        </div>
      ) : null}

      {loading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={index}
              className="h-[86px] animate-pulse rounded-[12px] border border-[#E8E8E4] bg-white"
            />
          ))}
        </div>
      ) : filteredGames.length === 0 ? (
        <div className="rounded-[12px] border border-[#E8E8E4] bg-white px-4 py-5 text-[13px] text-[#666666]">
          Aucun jeu à afficher avec les filtres actuels.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {filteredGames.map((game) => (
            <div
              key={game.id}
              className="cursor-pointer"
              role="button"
              tabIndex={0}
              onClick={() => {
                setSelectedGame(game);
                setModalMode("edit");
                setModalFeedback(null);
                setModalFeedbackTone(null);
                setSuccessMessage(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setSelectedGame(game);
                  setModalMode("edit");
                  setModalFeedback(null);
                  setModalFeedbackTone(null);
                  setSuccessMessage(null);
                }
              }}
            >
              <GameCard
                game={game}
                isTogglePending={togglePendingId === game.id}
                isDuplicatePending={duplicatePendingId === game.id}
                onToggle={handleToggle}
                onEdit={(item) => {
                  setSelectedGame(item);
                  setModalMode("edit");
                  setModalFeedback(null);
                  setModalFeedbackTone(null);
                  setSuccessMessage(null);
                }}
                onDuplicate={handleDuplicate}
              />
            </div>
          ))}
          {hasMore && (
            <button
              type="button"
              onClick={() => void handleLoadMore()}
              disabled={loadingMore}
              className="w-full rounded-[10px] border border-[#E8E8E4] bg-white px-4 py-3 text-[12px] text-[#666666] transition hover:bg-[#F7F7F5] disabled:opacity-50"
            >
              {loadingMore ? "Chargement..." : "Charger plus de jeux"}
            </button>
          )}
        </div>
      )}

      <GameEditModal
        game={selectedGame}
        merchants={merchants}
        animations={animations}
        open={selectedGame !== null}
        saving={modalSaving}
        submitLabel={selectedGame?.isRelaunchWorkflow
          ? selectedGame.instantWinnersReady ? "Publier le jeu" : "Enregistrer le brouillon"
          : "Enregistrer"}
        relaunchWorkflow={selectedGame?.isRelaunchWorkflow}
        instantWinnersReady={selectedGame?.instantWinnersReady}
        feedback={modalFeedback}
        feedbackTone={modalFeedbackTone}
        onClose={() => {
          if (!modalSaving) {
            setSelectedGame(null);
            setModalMode("edit");
            setModalFeedback(null);
            setModalFeedbackTone(null);
          }
        }}
        onSave={handleSave}
        onInstantWinnersGenerated={async () => {
          if (!selectedGame) return;
          await updateDoc(doc(db, selectedGame.collectionName, selectedGame.id), {
            instant_winners_ready: true,
          });
          const updated = { ...selectedGame, instantWinnersReady: true };
          setSelectedGame(updated);
          setGames((current) => current.map((game) => game.id === updated.id ? updated : game));
          setModalFeedback("Lots instantanes generes. Controlez le brouillon puis publiez explicitement le jeu.");
          setModalFeedbackTone("success");
        }}
        onDelete={handleDelete}
      />
    </section>
  );
}

export default function AdminGamesPage() {
  return (
    <Suspense fallback={<div className="p-8 text-[13px] text-[#666]">Chargement...</div>}>
      <AdminGamesPageInner />
    </Suspense>
  );
}
