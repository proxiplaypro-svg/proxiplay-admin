export function getNewGamePostCreationRoute(merchantId: string) {
  return `/admin/games?merchantId=${encodeURIComponent(merchantId)}`;
}

export function shouldOfferInstantWinnerGeneration(secondaryPrizeCount: number) {
  return secondaryPrizeCount > 0;
}

export type InstantWinnerGenerationSummary = {
  createdCount: number;
  existingCount: number;
  message: string;
};

function formatLotCount(count: number) {
  return `${count} lot${count > 1 ? "s" : ""} secondaire${count > 1 ? "s" : ""}`;
}

/**
 * Reads the generateInstantWinnersForGame response with the same coherence
 * rule as the game edit modal. Throws when the response cannot be trusted, so
 * the caller shows an error instead of a false success.
 */
export function describeInstantWinnerGenerationResult(result: unknown): InstantWinnerGenerationSummary {
  const data = (result ?? {}) as {
    ok?: unknown;
    createdCount?: unknown;
    existingCount?: unknown;
    desiredCount?: unknown;
  };
  const createdCount = typeof data.createdCount === "number" ? data.createdCount : 0;
  const existingCount = typeof data.existingCount === "number" ? data.existingCount : 0;
  const desiredCount = typeof data.desiredCount === "number" ? data.desiredCount : null;
  if (
    data.ok !== true ||
    desiredCount === null ||
    createdCount < 0 ||
    existingCount < 0 ||
    createdCount + existingCount !== desiredCount
  ) {
    throw new Error("La réponse de génération des lots secondaires est incohérente.");
  }
  if (createdCount > 0) {
    return { createdCount, existingCount, message: `${formatLotCount(createdCount)} généré${createdCount > 1 ? "s" : ""}.` };
  }
  if (existingCount > 0) {
    return { createdCount, existingCount, message: `${formatLotCount(existingCount)} déjà présent${existingCount > 1 ? "s" : ""}, rien à générer.` };
  }
  return { createdCount, existingCount, message: "Aucun lot secondaire à générer pour ce jeu." };
}

/**
 * Generation stays available on the post-creation panel only while the game
 * is still a draft: regenerating instant winners on a running game is not
 * allowed from this page.
 */
export function canGenerateInstantWinnersAfterCreation(state: {
  hasSecondaryPrizes: boolean;
  activated: boolean;
  generationSucceeded: boolean;
}) {
  return state.hasSecondaryPrizes && !state.activated && !state.generationSucceeded;
}

/** Activating without a successful generation asks for an explicit confirmation. */
export function activationNeedsGenerationConfirmation(state: {
  hasSecondaryPrizes: boolean;
  generationSucceeded: boolean;
}) {
  return state.hasSecondaryPrizes && !state.generationSucceeded;
}

export type NewGameCreationAccessMode = "public" | "qr_only";

type NewGameCreationResult = {
  id: string;
  merchantId: string;
};

/**
 * Coordinates the real post-create sequence. The game is deliberately
 * created before issuing its QR capability: the secure callable validates the
 * persisted game and its owner. A QR failure is therefore recoverable and
 * must never run createGame a second time.
 */
export async function createGameThenPreparePostCreation(
  input: {
    accessMode: NewGameCreationAccessMode;
    createGame: () => Promise<NewGameCreationResult>;
    issueGameQr: (gameId: string) => Promise<unknown>;
  },
) {
  const game = await input.createGame();

  // Every game gets its shop QR capability: a verified scan never consumes a
  // daily chance, for public and QR-only games alike.

  try {
    await input.issueGameQr(game.id);
    return { game, qrIssueFailed: false as const };
  } catch {
    return { game, qrIssueFailed: true as const };
  }
}
