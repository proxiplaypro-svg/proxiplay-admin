"use client";

import { FirebaseError } from "firebase/app";
import { deleteField, doc, getDoc, serverTimestamp, updateDoc } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";
import { db } from "@/lib/firebase/client-app";
import {
  buildGameWinnerEmailField,
  GAME_WINNER_EMAIL_FIELD,
  normalizePrizeWinnerEmailDraft,
  prizeWinnerEmailKindForFulfillment,
  readGameWinnerEmail,
  validatePrizeWinnerEmailDraft,
  type PrizeWinnerEmailKind,
} from "@/lib/admin/prizeWinnerEmail";
import { sendPrizeWinnerEmailTest } from "@/lib/admin/prizeWinnerEmailClient";
import {
  emptyGameWinnerEmail,
  GameWinnerEmailFields,
  type GameWinnerEmailValue,
} from "@/components/admin/GameWinnerEmailFields";

function getErrorMessage(error: unknown) {
  if (error instanceof FirebaseError) {
    if (error.code === "permission-denied") return "Accès admin requis pour modifier l'email au gagnant.";
    if (error.code === "unavailable") return "Firestore est temporairement indisponible.";
  }
  return error instanceof Error ? error.message : "Impossible d'enregistrer l'email au gagnant.";
}

function sameValue(a: GameWinnerEmailValue, b: GameWinnerEmailValue) {
  if (a.enabled !== b.enabled) return false;
  if (!a.enabled) return true;
  const left = normalizePrizeWinnerEmailDraft(a);
  const right = normalizePrizeWinnerEmailDraft(b);
  return left.subject === right.subject && left.body === right.body;
}

/** Fiche du jeu : email propre a ce jeu (champ winner_email), facultatif. */
export default function GameWinnerEmailEditor({ gameId }: { gameId: string }) {
  const [saved, setSaved] = useState<GameWinnerEmailValue>(emptyGameWinnerEmail);
  const [value, setValue] = useState<GameWinnerEmailValue>(emptyGameWinnerEmail);
  const [kind, setKind] = useState<PrizeWinnerEmailKind>("merchant");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const snapshot = await getDoc(doc(db, "games", gameId));
        if (cancelled) return;
        if (!snapshot.exists()) {
          setError("Jeu introuvable.");
          return;
        }
        const data = snapshot.data();
        const own = readGameWinnerEmail(data);
        const loaded = own ? { ...own, enabled: true } : emptyGameWinnerEmail;
        setKind(prizeWinnerEmailKindForFulfillment(data.fulfillment_type));
        setSaved(loaded);
        setValue(loaded);
      } catch (loadError) {
        if (!cancelled) setError(getErrorMessage(loadError));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  const errors = useMemo(() => (value.enabled ? validatePrizeWinnerEmailDraft(value) : []), [value]);
  const dirty = !sameValue(value, saved);

  const change = (next: GameWinnerEmailValue) => {
    setValue(next);
    setMessage(null);
  };

  const save = async () => {
    if (busy || errors.length > 0) return;
    setBusy("save");
    setError(null);
    setMessage(null);
    try {
      if (value.enabled) {
        const field = buildGameWinnerEmailField(value);
        await updateDoc(doc(db, "games", gameId), {
          [GAME_WINNER_EMAIL_FIELD]: { ...field, updated_at: serverTimestamp() },
        });
        const stored = { ...field, enabled: true };
        setSaved(stored);
        setValue(stored);
        setMessage("Email enregistré : il sera envoyé aux prochains gagnants de ce jeu.");
      } else {
        await updateDoc(doc(db, "games", gameId), { [GAME_WINNER_EMAIL_FIELD]: deleteField() });
        setSaved(emptyGameWinnerEmail);
        setValue(emptyGameWinnerEmail);
        setMessage("Email propre au jeu retiré : ce jeu envoie de nouveau le modèle.");
      }
    } catch (saveError) {
      setError(getErrorMessage(saveError));
    } finally {
      setBusy(null);
    }
  };

  const sendTest = async () => {
    if (busy || errors.length > 0 || !value.enabled) return;
    setBusy("test");
    setError(null);
    try {
      const result = await sendPrizeWinnerEmailTest({ subject: value.subject, body: value.body });
      setMessage(`Email de test envoyé à ${result.to}, avec des données fictives.`);
    } catch (testError) {
      setError(testError instanceof Error ? testError.message : "Envoi impossible.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mt-6 rounded-[12px] border border-[#E8E8E4] bg-white p-5">
      <div className="mb-4">
        <h2 className="text-[16px] font-medium text-[#1A1A1A]">Email au gagnant</h2>
        <p className="mt-1 text-[13px] text-[#777]">
          Facultatif : un texte propre à ce jeu, à la place du modèle de la page Email gagnant.
          {saved.enabled ? " Ce jeu a actuellement son propre email." : ""}
        </p>
      </div>

      {loading ? (
        <p className="text-[13px] text-[#777]">Chargement…</p>
      ) : (
        <GameWinnerEmailFields value={value} onChange={change} kind={kind} disabled={busy !== null} />
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={loading || busy !== null || !dirty || errors.length > 0}
          className="inline-flex h-[42px] items-center justify-center rounded-[9px] bg-[#639922] px-5 text-[14px] font-medium text-white hover:bg-[#5A8B1F] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy === "save" ? "Enregistrement…" : "Enregistrer"}
        </button>
        {value.enabled ? (
          <button
            type="button"
            onClick={() => void sendTest()}
            disabled={loading || busy !== null || errors.length > 0}
            className="inline-flex h-[42px] items-center justify-center rounded-[9px] border border-[#E0E0DA] bg-white px-5 text-[14px] text-[#1A1A1A] hover:bg-[#FAFAF8] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === "test" ? "Envoi…" : "M'envoyer un test"}
          </button>
        ) : null}
        {dirty ? <span className="text-[12px] font-medium text-[#8A6D1A]">Modifications non enregistrées</span> : null}
      </div>

      {error ? <p role="alert" className="mt-3 text-[13px] text-[#E24B4A]">{error}</p> : null}
      {message ? <p role="status" className="mt-3 text-[13px] text-[#3B6D11]">{message}</p> : null}
    </section>
  );
}
