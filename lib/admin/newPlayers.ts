import type { Firestore } from "firebase-admin/firestore";
import { parisDayKey } from "./reliableDashboard";

// Daily player registrations, read from `users` so that the population is the
// one of « Joueurs inscrits ». analytics_daily.new_accounts_count is not used:
// it counts every Auth account, merchants and test accounts included.

// Same precedence as userRegistrationMillis in functions/src/dashboard_stats/consolidation.js.
const DATE_FIELDS = ["created_time", "created_at", "createdAt"] as const;

function toMillis(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function") return value.toMillis();
  return null;
}

export function countNewPlayersByDay(users: Array<Record<string, unknown>>, days: string[]): Record<string, number> {
  const counts: Record<string, number> = Object.fromEntries(days.map((day) => [day, 0]));
  for (const user of users) {
    // Same rule as isEligibleRegisteredPlayer in functions/src/dashboard_stats/gameContract.js.
    if (user.user_role !== "joueur" || user.is_test_account === true || user.is_deleted === true) continue;
    const registeredAt = DATE_FIELDS.map((field) => toMillis(user[field])).find((value) => value !== null);
    if (registeredAt === undefined || registeredAt === null) continue;
    const day = parisDayKey(registeredAt);
    if (day in counts) counts[day] += 1;
  }
  return counts;
}

/** `days`: Paris day keys, oldest first. Returns null rather than a partial count. */
export async function readNewPlayersByDay(db: Firestore, days: string[], maximum = 5000): Promise<Record<string, number> | null> {
  if (!days.length) return null;
  // Paris midnight is 1 or 2 hours before UTC midnight; days are filtered again when counting.
  const start = new Date(Date.parse(`${days[0]}T00:00:00Z`) - 2 * 60 * 60 * 1000);
  const snapshots = await Promise.all(DATE_FIELDS.map((field) =>
    db.collection("users").where(field, ">=", start).select("user_role", "is_test_account", "is_deleted", ...DATE_FIELDS).limit(maximum + 1).get()));
  if (snapshots.some((snapshot) => snapshot.size > maximum)) return null;
  const users = new Map(snapshots.flatMap((snapshot) => snapshot.docs.map((doc) => [doc.id, doc.data()] as const)));
  return countNewPlayersByDay([...users.values()], days);
}
