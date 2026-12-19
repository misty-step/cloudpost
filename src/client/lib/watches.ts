import { createAuthClient } from "better-auth/client";
import { magicLinkClient } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";
import type {
  DigestCadence,
  WatchAccountState,
  WatchItem,
  WatchPreferences,
  WatchTargetType,
} from "@shared/watches";

export interface WatchTarget {
  targetType: WatchTargetType;
  targetId: string;
  label: string;
  placeId?: string | null;
  fingerprint?: string | null;
}

export const PENDING_WATCH_KEY = "cloudpost:pending-watch:v1";

export const authClient = createAuthClient({
  plugins: [magicLinkClient(), passkeyClient()],
});

function settle<T>(
  result: { data: T | null; error: { message?: string; status?: number } | null },
  fallback: string,
): T | null {
  if (result.error) {
    throw new Error(
      result.error.status === 429
        ? "Too many sign-in attempts. Please wait a minute and try again."
        : fallback,
    );
  }
  return result.data;
}

export async function fetchWatchState(signal?: AbortSignal): Promise<WatchAccountState> {
  const response = await fetch("/api/watches", {
    credentials: "same-origin",
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    throw new Error("Could not load watch status.");
  }
  return (await response.json()) as WatchAccountState;
}

export async function saveWatchApi(target: WatchTarget): Promise<{
  watch: WatchItem | null;
  watches: WatchItem[];
  preferences: WatchPreferences;
}> {
  const response = await fetch("/api/watches", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(target),
  });
  const data = (await response.json().catch(() => null)) as {
    error?: string;
    message?: string;
    watch?: WatchItem | null;
    watches?: WatchItem[];
    preferences?: WatchPreferences;
  } | null;
  if (!response.ok || !data?.watches || !data.preferences) {
    throw new Error(data?.message ?? "Could not save this watch. Please try again.");
  }
  return {
    watch: data.watch ?? null,
    watches: data.watches,
    preferences: data.preferences,
  };
}

export async function deleteWatchApi(
  selector: { watchId: string } | { targetType: WatchTargetType; targetId: string },
): Promise<WatchItem[]> {
  const params = new URLSearchParams();
  if ("watchId" in selector) {
    params.set("watchId", selector.watchId);
  } else {
    params.set("type", selector.targetType);
    params.set("id", selector.targetId);
  }
  const response = await fetch("/api/watches?" + params.toString(), {
    method: "DELETE",
    credentials: "same-origin",
  });
  const data = (await response.json().catch(() => null)) as {
    message?: string;
    watches?: WatchItem[];
  } | null;
  if (!response.ok || !data?.watches) {
    throw new Error(data?.message ?? "Could not remove this watch.");
  }
  return data.watches;
}

export async function updatePreferencesApi(
  digestCadence: DigestCadence,
): Promise<WatchPreferences> {
  const response = await fetch("/api/watches/preferences", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ digestCadence }),
  });
  const data = (await response.json().catch(() => null)) as {
    message?: string;
    preferences?: WatchPreferences;
  } | null;
  if (!response.ok || !data?.preferences) {
    throw new Error(data?.message ?? "Could not update digest preferences.");
  }
  return data.preferences;
}

export async function requestEmailLinkVerification(email: string): Promise<void> {
  const response = await fetch("/api/watches/email", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const data = (await response.json().catch(() => null)) as {
    message?: string;
  } | null;
  if (!response.ok) {
    throw new Error(data?.message ?? "Could not send a verification link. Check the address and try again.");
  }
}

export async function signOutApi(): Promise<void> {
  const response = await fetch("/api/watches/sign-out", {
    method: "POST",
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new Error("Could not sign out right now.");
  }
}

export function buildReturnUrl(marker: "saved" | "error"): string {
  if (typeof window === "undefined") return "/?follow=" + marker;
  const params = new URLSearchParams(window.location.search);
  params.set("follow", marker);
  return "/?" + params.toString();
}

export async function requestMagicLink(email: string): Promise<void> {
  settle(
    await authClient.signIn.magicLink({
      email,
      callbackURL: buildReturnUrl("saved"),
      errorCallbackURL: buildReturnUrl("error"),
    }),
    "Could not send the sign-in link. Check the email address and try again.",
  );
}

export async function createPasskeyAccount(): Promise<void> {
  settle(
    await authClient.passkey.addPasskey({
      name: "Cloudpost",
      createSession: true,
    }),
    "This device could not create a passkey. Try again, or use an email sign-in link.",
  );
}

export async function signInWithPasskey(): Promise<void> {
  settle(
    await authClient.signIn.passkey(),
    "That passkey did not sign you in. Try again, or use an email sign-in link.",
  );
}

export async function addDevicePasskey(): Promise<void> {
  settle(
    await authClient.passkey.addPasskey({ name: "Cloudpost" }),
    "Could not add a passkey right now. Try signing out and back in first.",
  );
}

export function readPendingWatch(): { target: WatchTarget; cadence?: DigestCadence } | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_WATCH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { target?: WatchTarget; cadence?: DigestCadence };
    if (parsed?.target?.targetType && parsed.target.targetId && parsed.target.label) {
      return { target: parsed.target, cadence: parsed.cadence };
    }
    return null;
  } catch {
    return null;
  }
}

export function writePendingWatch(payload: { target: WatchTarget; cadence?: DigestCadence } | null): void {
  try {
    if (!payload) window.sessionStorage.removeItem(PENDING_WATCH_KEY);
    else window.sessionStorage.setItem(PENDING_WATCH_KEY, JSON.stringify(payload));
  } catch {
    // Private browsing or disabled storage.
  }
}
