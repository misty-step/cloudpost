import { Monitor, Moon, Sun } from "lucide-react";
import type { ResolvedTheme, ThemeMode } from "../lib/types";

const NEXT_MODE: Record<ThemeMode, ThemeMode> = {
  system: "light",
  light: "dark",
  dark: "system",
};

const MODE_LABELS: Record<ThemeMode, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

/**
 * Accessible, unmistakable appearance toggle for System (OS), Light, and Dark modes.
 * Uses a recognizable icon paired with an explicit visible label and descriptive aria-label.
 */
export function ThemeControl({
  mode,
  resolved,
  onChange,
}: {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  onChange: (next: ThemeMode) => void;
}) {
  const next = NEXT_MODE[mode];
  const Icon = mode === "system" ? Monitor : mode === "light" ? Sun : Moon;
  const activeDesc = mode === "system" ? `System (${resolved})` : MODE_LABELS[mode];
  const accessibleLabel = `Theme: ${activeDesc}. Switch to ${MODE_LABELS[next]} theme`;

  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label={accessibleLabel}
      title={accessibleLabel}
      onClick={() => onChange(next)}
    >
      <Icon size={17} aria-hidden />
      <span>{mode === "system" ? "OS" : MODE_LABELS[mode]}</span>
    </button>
  );
}
