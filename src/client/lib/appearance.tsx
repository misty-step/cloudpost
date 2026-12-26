import { useEffect, useLayoutEffect, useState } from "react";
import { Link } from "lucide-react";
import type { ResolvedTheme, ThemeMode } from "./types";

export function useAppearance(mode: ThemeMode) {
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const theme: ResolvedTheme = mode === "system" ? (dark ? "dark" : "light") : mode;
  useLayoutEffect(() => {
    document.documentElement.dataset.mbTheme = theme;
    try { localStorage.setItem("cloudpost:theme", mode); } catch { /* Private browsing */ }
  }, [mode, theme]);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const change = () => setDark(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return theme;
}

export function CopyLink({ site = false }: { site?: boolean }) {
  const [status, setStatus] = useState<"Copied" | "Copy failed" | null>(null);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(null), 1800);
    return () => clearTimeout(timer);
  }, [status]);
  return <button className="copy" aria-label="Copy link" title="Copy link" onClick={async () => {
    const url = new URL(location.href);
    // Fit the site to the recipient’s screen even if the camera is still moving.
    if (site) for (const key of ["lat", "lng", "z", "pitch"]) url.searchParams.delete(key);
    try { await navigator.clipboard.writeText(url.href); setStatus("Copied"); }
    catch { setStatus("Copy failed"); }
  }}>{status ?? <Link size={16}/>}</button>;
}
