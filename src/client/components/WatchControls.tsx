import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowRight,
  Bell,
  BellRing,
  BookmarkCheck,
  Check,
  CircleCheck,
  Fingerprint,
  KeyRound,
  LogOut,
  Mail,
  Trash2,
  X,
} from "lucide-react";
import {
  DIGEST_CADENCES,
  watchUrl,
  type DigestCadence,
  type WatchAccountState,
  type WatchTargetType,
} from "@shared/watches";
import {
  addDevicePasskey,
  createPasskeyAccount,
  deleteWatchApi,
  fetchWatchState,
  readPendingWatch,
  requestEmailLinkVerification,
  requestMagicLink,
  saveWatchApi,
  signInWithPasskey,
  signOutApi,
  updatePreferencesApi,
  writePendingWatch,
  type WatchTarget,
} from "../lib/watches";
import "../styles/watches.css";

interface WatchContextValue {
  state: WatchAccountState;
  loading: boolean;
  isFollowing: (targetType: WatchTargetType, targetId: string) => boolean;
  triggerFollow: (target: WatchTarget) => Promise<void>;
  openManager: (focusTarget?: WatchTarget | null) => void;
}

const DEFAULT_STATE: WatchAccountState = {
  signedIn: false,
  user: null,
  signIn: { on: false, email: false },
  watches: [],
  preferences: null,
};

const WatchContext = createContext<WatchContextValue>({
  state: DEFAULT_STATE,
  loading: false,
  isFollowing: () => false,
  triggerFollow: async () => {},
  openManager: () => {},
});

export function useWatches() {
  return useContext(WatchContext);
}

/**
 * Quiet navigation trigger visible ONLY when a reader is already signed in.
 * Anonymous readers see zero account or sign-in chrome in the header.
 */
export function WatchNavButton() {
  const { state, openManager } = useWatches();
  if (!state.signedIn) return null;
  return (
    <button
      type="button"
      className="watch-nav-btn"
      aria-label={`Manage followed updates (${state.watches.length})`}
      aria-haspopup="dialog"
      onClick={() => openManager(null)}
    >
      <BookmarkCheck size={17} aria-hidden />
      <span>Following{state.watches.length ? ` (${state.watches.length})` : ""}</span>
    </button>
  );
}

/**
 * Contextual "Follow for updates" button placed directly on counties and open commitments.
 * - Anonymous click opens the calm passwordless sign-in dialog for this target.
 * - Signed-in click immediately toggles/saves the watch, or opens the watch manager if already following.
 */
export function FollowButton({
  target,
  compact = false,
}: {
  target: WatchTarget;
  compact?: boolean;
}) {
  const { state, isFollowing, triggerFollow, openManager } = useWatches();
  const [saving, setSaving] = useState(false);
  const following = isFollowing(target.targetType, target.targetId);

  if (!state.signIn.on && !state.signedIn) return null;

  async function onClick() {
    if (saving) return;
    if (following) {
      openManager(target);
      return;
    }
    setSaving(true);
    try {
      await triggerFollow(target);
    } finally {
      setSaving(false);
    }
  }

  return (
    <button
      type="button"
      className={compact ? "follow-btn follow-btn-compact" : "follow-btn"}
      data-following={following}
      aria-pressed={following}
      aria-haspopup={!state.signedIn || following ? "dialog" : undefined}
      disabled={saving}
      onClick={() => void onClick()}
    >
      {following ? <Check size={15} aria-hidden /> : <Bell size={15} aria-hidden />}
      <span>{saving ? "Saving…" : following ? "Following" : "Follow for updates"}</span>
    </button>
  );
}

export function WatchProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WatchAccountState>(DEFAULT_STATE);
  const [loading, setLoading] = useState(true);
  const [activeTarget, setActiveTarget] = useState<WatchTarget | null>(null);
  const [email, setEmail] = useState("");
  const [linkEmail, setLinkEmail] = useState("");
  const [linkMailedTo, setLinkMailedTo] = useState<string | null>(null);
  const [desiredCadence, setDesiredCadence] = useState<DigestCadence>("monthly");
  const [mailedTo, setMailedTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);

  const openDialog = useCallback((target: WatchTarget | null, initialNotice = "", initialError = "") => {
    setActiveTarget(target);
    setError(initialError);
    setNotice(initialNotice);
    setMailedTo(null);
    setLinkMailedTo(null);
    dialogRef.current?.showModal();
  }, []);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const next = await fetchWatchState(signal);
    setState(next);
    return next;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const next = await refresh(controller.signal);
        if (controller.signal.aborted) return;

        const params = new URLSearchParams(window.location.search);
        const followParam = params.get("follow");
        const emailParam = params.get("email");
        const wantsManager = params.get("watches") === "1";

        if (emailParam === "linked" || emailParam === "error" || emailParam === "exists") {
          params.delete("email");
          params.delete("watches");
          const clean = params.toString();
          window.history.replaceState(null, "", clean ? "/?" + clean : "/");
          if (emailParam === "linked") {
            openDialog(null, "Email verified. Your saved watches are intact and change digests are ready.");
          } else if (emailParam === "exists") {
            openDialog(
              null,
              "",
              "That email already has a Cloudpost watch list. Open the verification link on the device with your passkey to combine them, or sign in with an email link.",
            );
          } else {
            openDialog(
              null,
              "",
              "That email verification link expired or was already used. Request a fresh link below.",
            );
          }
          return;
        }

        if (followParam === "error") {
          params.delete("follow");
          const clean = params.toString();
          window.history.replaceState(null, "", clean ? "/?" + clean : "/");
          const pending = readPendingWatch();
          openDialog(
            pending?.target ?? null,
            "",
            "That sign-in link expired or was already used. Request a fresh link below.",
          );
          return;
        }

        if (next.signedIn) {
          const pending = readPendingWatch();
          if (pending) {
            writePendingWatch(null);
            try {
              const saved = await saveWatchApi(pending.target);
              let preferences = saved.preferences;
              if (pending.cadence && next.user?.emailVerified && pending.cadence !== preferences.digestCadence) {
                preferences = await updatePreferencesApi(pending.cadence);
              }
              setState((prev) => ({
                ...prev,
                watches: saved.watches,
                preferences,
              }));
              if (followParam === "saved") {
                params.delete("follow");
                const clean = params.toString();
                window.history.replaceState(null, "", clean ? "/?" + clean : "/");
                openDialog(
                  pending.target,
                  `Now following ${pending.target.label}.`,
                );
              }
            } catch {
              // Keep signed-in state even if auto-save failed.
            }
          } else if (followParam === "saved") {
            params.delete("follow");
            const clean = params.toString();
            window.history.replaceState(null, "", clean ? "/?" + clean : "/");
            openDialog(null, "You’re signed in and ready to follow counties or commitments.");
          } else if (wantsManager) {
            openDialog(null);
          }
        } else if (wantsManager && next.signIn.on) {
          openDialog(null);
        }
      } catch {
        // Keep anonymous browsing unaffected when offline or unavailable.
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [refresh, openDialog]);

  const isFollowing = useCallback(
    (targetType: WatchTargetType, targetId: string) =>
      state.watches.some((w) => w.targetType === targetType && w.targetId === targetId),
    [state.watches],
  );

  const triggerFollow = useCallback(
    async (target: WatchTarget) => {
      if (!state.signedIn) {
        openDialog(target);
        return;
      }
      try {
        const saved = await saveWatchApi(target);
        setState((prev) => ({
          ...prev,
          watches: saved.watches,
          preferences: saved.preferences,
        }));
      } catch (err) {
        openDialog(
          target,
          "",
          err instanceof Error ? err.message : "Could not save this watch.",
        );
      }
    },
    [state.signedIn, openDialog],
  );

  const openManager = useCallback(
    (focusTarget: WatchTarget | null = null) => {
      openDialog(focusTarget);
    },
    [openDialog],
  );

  async function runAction(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submitMagicLink(event: FormEvent) {
    event.preventDefault();
    const cleaned = email.trim();
    if (!cleaned) return;
    await runAction(async () => {
      if (activeTarget) {
        writePendingWatch({ target: activeTarget, cadence: desiredCadence });
      }
      await requestMagicLink(cleaned);
      setMailedTo(cleaned);
    });
  }

  async function handlePasskey(mode: "create" | "signin") {
    await runAction(async () => {
      if (mode === "create") await createPasskeyAccount();
      else await signInWithPasskey();
      const updated = await refresh();
      if (updated.signedIn && activeTarget) {
        const saved = await saveWatchApi(activeTarget);
        setState((prev) => ({
          ...prev,
          watches: saved.watches,
          preferences: saved.preferences,
        }));
        setNotice(`Now following ${activeTarget.label}.`);
      } else if (updated.signedIn) {
        setNotice("Signed in with your passkey.");
      }
    });
  }

  async function handleRemoveWatch(watchId: string) {
    await runAction(async () => {
      const watches = await deleteWatchApi({ watchId });
      setState((prev) => ({ ...prev, watches }));
    });
  }

  async function handleCadence(cadence: DigestCadence) {
    await runAction(async () => {
      const preferences = await updatePreferencesApi(cadence);
      setState((prev) => ({ ...prev, preferences }));
      setNotice("Digest preference saved.");
    });
  }

  async function handleAddPasskey() {
    await runAction(async () => {
      await addDevicePasskey();
      await refresh();
      setNotice("Passkey added for one-tap sign-in on this device.");
    });
  }

  async function handleLinkEmail(event: FormEvent) {
    event.preventDefault();
    const cleaned = linkEmail.trim();
    if (!cleaned) return;
    await runAction(async () => {
      await requestEmailLinkVerification(cleaned);
      setLinkMailedTo(cleaned);
      setLinkEmail("");
    });
  }

  async function handleSignOut() {
    await runAction(async () => {
      await signOutApi();
      writePendingWatch(null);
      await refresh();
      setActiveTarget(null);
      dialogRef.current?.close();
    });
  }

  const activeSaved = activeTarget
    ? state.watches.find(
        (w) => w.targetType === activeTarget.targetType && w.targetId === activeTarget.targetId,
      )
    : null;

  return (
    <WatchContext.Provider value={{ state, loading, isFollowing, triggerFollow, openManager }}>
      {children}
      <dialog
        className="watch-dialog"
        ref={dialogRef}
        aria-labelledby="watch-dialog-title"
        onCancel={(e) => { if (busy) e.preventDefault(); }}
        onClick={(e) => { if (!busy && e.target === dialogRef.current) dialogRef.current.close(); }}
      >
        <div className="watch-panel">
          <div className="panel-bar">
            <h2 id="watch-dialog-title">
              {state.signedIn
                ? "Followed updates"
                : activeTarget
                  ? "Follow for updates"
                  : "Your followed updates"}
            </h2>
            <button
              type="button"
              className="icon"
              disabled={busy}
              aria-label="Close followed updates"
              onClick={() => dialogRef.current?.close()}
            >
              <X size={19} />
            </button>
          </div>

          <div className="watch-body">
            {notice && (
              <p className="watch-notice" role="status">
                <CircleCheck size={18} aria-hidden />
                <span>{notice}</span>
              </p>
            )}
            {error && (
              <p className="watch-error" role="alert">
                {error}
              </p>
            )}

            {!state.signedIn ? (
              mailedTo ? (
                <div className="watch-mailed">
                  <p role="status">
                    <Mail size={20} aria-hidden />
                    <span>
                      We sent a one-tap sign-in link to <strong>{mailedTo}</strong>.
                    </span>
                  </p>
                  <p className="watch-muted">
                    Open the link within ten minutes to sign in
                    {activeTarget ? ` and save ${activeTarget.label} to your watches.` : "."}
                  </p>
                  <button
                    type="button"
                    className="watch-text-btn"
                    onClick={() => {
                      setMailedTo(null);
                      setError("");
                    }}
                  >
                    Use a different email address
                  </button>
                </div>
              ) : (
                <>
                  {activeTarget && (
                    <div className="watch-target-banner">
                      <BellRing size={17} aria-hidden />
                      <div>
                        <strong>{activeTarget.label}</strong>
                        <span>
                          {activeTarget.targetType === "deal"
                            ? "Open commitment · alert when new filings or outcomes land"
                            : "Community watch · alert when local evidence changes"}
                        </span>
                      </div>
                    </div>
                  )}
                  <p className="watch-intro">
                    Reading Cloudpost always stays 100% anonymous. Sign in without a password only
                    when you want saved watches or calm change digests.
                  </p>

                  {state.signIn.email && (
                    <form className="watch-form" onSubmit={submitMagicLink}>
                      <label>
                        Email address
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          placeholder="you@example.com"
                          maxLength={254}
                          value={email}
                          disabled={busy}
                          onChange={(e) => setEmail(e.target.value)}
                        />
                      </label>
                      <fieldset className="watch-cadence-pick" disabled={busy}>
                        <legend>Change digest cadence</legend>
                        <div className="watch-cadence-grid">
                          {DIGEST_CADENCES.map((opt) => (
                            <label key={opt.id} className="watch-radio">
                              <input
                                type="radio"
                                name="initial-cadence"
                                value={opt.id}
                                checked={desiredCadence === opt.id}
                                onChange={() => setDesiredCadence(opt.id)}
                              />
                              <span>{opt.label}</span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                      <button
                        type="submit"
                        className="pill primary watch-submit"
                        disabled={busy || !email.trim()}
                      >
                        {busy ? "Sending link…" : "Email one-tap sign-in link"}
                        <ArrowRight size={16} aria-hidden />
                      </button>
                    </form>
                  )}

                  <div className="watch-passkey-section">
                    <span className="watch-divider">or use this device</span>
                    <div className="watch-passkey-actions">
                      <button
                        type="button"
                        className="watch-passkey-btn"
                        disabled={busy}
                        onClick={() => void handlePasskey("create")}
                      >
                        <Fingerprint size={18} aria-hidden />
                        <span>
                          <strong>Continue with a passkey</strong>
                          <small>No email needed. Saves watches with your fingerprint, face, or PIN.</small>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="watch-text-btn"
                        disabled={busy}
                        onClick={() => void handlePasskey("signin")}
                      >
                        <KeyRound size={15} aria-hidden />
                        Already have a passkey? Sign in
                      </button>
                    </div>
                  </div>
                </>
              )
            ) : (
              <>
                {activeTarget && activeSaved && !notice && (
                  <div className="watch-target-banner" data-saved="true">
                    <CircleCheck size={18} aria-hidden />
                    <div>
                      <strong>Following {activeTarget.label}</strong>
                      <span>Included in your saved updates below.</span>
                    </div>
                    <button
                      type="button"
                      className="watch-text-btn"
                      disabled={busy}
                      onClick={() => void handleRemoveWatch(activeSaved.id)}
                    >
                      Unfollow
                    </button>
                  </div>
                )}

                <section className="watch-section" aria-label="Saved watches">
                  <h3>Saved watches ({state.watches.length})</h3>
                  {state.watches.length === 0 ? (
                    <p className="watch-muted">
                      No counties or commitments followed yet. Use <strong>Follow for updates</strong>{" "}
                      on any county or commitment to add it here.
                    </p>
                  ) : (
                    <ul className="watch-list">
                      {state.watches.map((item) => (
                        <li key={item.id}>
                          <a
                            href={watchUrl(item)}
                            onClick={() => dialogRef.current?.close()}
                          >
                            <strong>{item.label}</strong>
                            <small>
                              {item.targetType === "deal" ? "Commitment" : "Community"}
                            </small>
                          </a>
                          <button
                            type="button"
                            className="icon watch-remove"
                            disabled={busy}
                            aria-label={`Unfollow ${item.label}`}
                            title={`Unfollow ${item.label}`}
                            onClick={() => void handleRemoveWatch(item.id)}
                          >
                            <Trash2 size={16} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="watch-section" aria-label="Change digest settings">
                  <h3>Change digests</h3>
                  {state.user?.emailVerified ? (
                    <>
                      <p className="watch-muted">
                        Sent to <strong>{state.user.email}</strong> only when new filings, audited
                        figures, or status changes appear for your watches.
                      </p>
                      <div className="watch-cadence-list" role="radiogroup" aria-label="Digest cadence">
                        {DIGEST_CADENCES.map((opt) => {
                          const selected = (state.preferences?.digestCadence ?? "monthly") === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              className="watch-cadence-option"
                              disabled={busy}
                              onClick={() => void handleCadence(opt.id)}
                            >
                              <strong>{opt.label}</strong>
                              <small>{opt.summary}</small>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    state.signIn.email ? (
                      linkMailedTo ? (
                        <div className="watch-mailed watch-mailed-compact">
                          <p role="status">
                            <Mail size={18} aria-hidden />
                            <span>
                              Verification link sent to <strong>{linkMailedTo}</strong>. Open it
                              within ten minutes to turn on digests and keep your saved watches.
                            </span>
                          </p>
                          <button
                            type="button"
                            className="watch-text-btn"
                            onClick={() => {
                              setLinkMailedTo(null);
                              setError("");
                            }}
                          >
                            Use a different email address
                          </button>
                        </div>
                      ) : (
                        <form className="watch-form watch-link-form" onSubmit={handleLinkEmail}>
                          <p className="watch-muted">
                            This passkey saves your watches without an email address. Add an email
                            below to receive change digests — all saved watches stay on this account.
                          </p>
                          <label className="watch-link-label" htmlFor="watch-link-email">
                            Email address for digests
                          </label>
                          <div className="watch-link-row">
                            <input
                              id="watch-link-email"
                              type="email"
                              required
                              autoComplete="email"
                              placeholder="you@example.com"
                              maxLength={254}
                              value={linkEmail}
                              disabled={busy}
                              onChange={(e) => setLinkEmail(e.target.value)}
                            />
                            <button
                              type="submit"
                              className="pill primary"
                              disabled={busy || !linkEmail.trim()}
                            >
                              {busy ? "Sending…" : "Verify email"}
                            </button>
                          </div>
                        </form>
                      )
                    ) : (
                      <p className="watch-muted">
                        This passkey saves your watch list on this device without an email address.
                      </p>
                    )
                  )}
                </section>

                <footer className="watch-account-foot">
                  <div className="watch-account-meta">
                    <span>
                      {state.user?.email ?? "Signed in with passkey"}
                    </span>
                    {state.user && (
                      <small>
                        {state.user.passkeys > 0
                          ? `${state.user.passkeys} ${state.user.passkeys === 1 ? "passkey" : "passkeys"} linked`
                          : "No passkey added yet"}
                      </small>
                    )}
                  </div>
                  <div className="watch-account-actions">
                    <button
                      type="button"
                      className="pill"
                      disabled={busy}
                      onClick={() => void handleAddPasskey()}
                    >
                      <Fingerprint size={15} aria-hidden />
                      {state.user?.passkeys ? "Add passkey" : "Add device passkey"}
                    </button>
                    <button
                      type="button"
                      className="watch-text-btn"
                      disabled={busy}
                      onClick={() => void handleSignOut()}
                    >
                      <LogOut size={15} aria-hidden />
                      Sign out
                    </button>
                  </div>
                </footer>
              </>
            )}
          </div>
        </div>
      </dialog>
    </WatchContext.Provider>
  );
}
