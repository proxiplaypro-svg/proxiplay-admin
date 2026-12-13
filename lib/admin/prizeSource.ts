type Ref = { id: string } | null;

export type PrizeSource = {
  prize_type?: string;
  type?: string;
  fulfillment_type?: string;
  game_id?: Ref;
  enseigne_id?: Ref;
  monthly_challenge_id?: string;
  referral_game_id?: string;
  animation_id?: string;
};

const clean = (value?: string | null) => value?.trim() || "";

/** Where a prize comes from and who hands it over. Challenge, referral and animation prizes have no game. */
export function prizeSourceNames(
  prize: PrizeSource,
  found: { game: { name?: string; enseigne_name?: string } | null; shopName: string | null; challengeTitle: string | null },
) {
  const type = clean(prize.prize_type) || clean(prize.type);
  const typeLabel = type || "Type inconnu";
  const shop = clean(found.shopName);

  if (type === "monthly_challenge") {
    const title = clean(found.challengeTitle);
    return {
      gameName: title ? `Défi : ${title}` : "Défi d'assiduité",
      merchantName: shop || (prize.enseigne_id ? "Enseigne inconnue" : "ProxiPlay"),
      typeLabel: "Défi d'assiduité",
    };
  }
  if (!prize.game_id && (type === "referral_game" || prize.referral_game_id)) {
    return { gameName: "Jeu du parrainage", merchantName: "ProxiPlay", typeLabel: "Jeu du parrainage" };
  }
  if (!prize.game_id && prize.animation_id) {
    return { gameName: "Animation", merchantName: "ProxiPlay", typeLabel };
  }
  return {
    gameName: clean(found.game?.name) || "Jeu introuvable",
    merchantName: clean(found.game?.enseigne_name) || shop || "Enseigne inconnue",
    typeLabel,
  };
}

export function prizeValueText(value: number) {
  const digits = Number.isInteger(value) ? 0 : 2;
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}
