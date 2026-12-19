export type WatchTargetType = "place" | "deal";
export type DigestCadence = "off" | "weekly" | "monthly" | "quarterly";

export const DIGEST_CADENCES: readonly { id: DigestCadence; label: string; summary: string }[] = [
  { id: "off", label: "Saved list only", summary: "Keep watches here without email digests." },
  { id: "weekly", label: "Weekly", summary: "Email when new evidence lands, at most once a week." },
  { id: "monthly", label: "Monthly", summary: "Calm monthly roundup when watched records change." },
  { id: "quarterly", label: "Quarterly", summary: "Seasonal summary aligned with municipal filings." },
];

export const DIGEST_CADENCE_DAYS: Record<Exclude<DigestCadence, "off">, number> = {
  weekly: 7,
  monthly: 30,
  quarterly: 90,
};

export interface WatchItem {
  id: string;
  targetType: WatchTargetType;
  targetId: string;
  label: string;
  placeId: string | null;
  lastFingerprint: string | null;
  createdAt: string;
}

export interface WatchPreferences {
  digestCadence: DigestCadence;
  lastDigestAt: string | null;
}

export interface WatchAccountState {
  signedIn: boolean;
  user: {
    email: string | null;
    emailVerified: boolean;
    since: number;
    passkeys: number;
  } | null;
  signIn: {
    on: boolean;
    email: boolean;
  };
  watches: WatchItem[];
  preferences: WatchPreferences | null;
}

export function isDigestCadence(value: unknown): value is DigestCadence {
  return value === "off" || value === "weekly" || value === "monthly" || value === "quarterly";
}

export function isWatchTargetType(value: unknown): value is WatchTargetType {
  return value === "place" || value === "deal";
}

export function watchUrl(watch: Pick<WatchItem, "targetType" | "targetId" | "placeId">): string {
  if (watch.targetType === "place") {
    return watch.targetId === "US" ? "/" : "/?impact=" + encodeURIComponent(watch.targetId);
  }
  const impact = watch.placeId || "US";
  return `/?impact=${encodeURIComponent(impact)}&view=delivery&deal=${encodeURIComponent(watch.targetId)}`;
}
