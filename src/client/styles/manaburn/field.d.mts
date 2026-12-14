// Cloudpost uses a subset of Manaburn's public field API.
type Theme = "light" | "dark";
export type Form = "organic" | "currents" | "caustics" | "flock" | "bloom" | "cinders";
export function mountField(element: HTMLElement, canvas: HTMLCanvasElement, theme: Theme): {
  setColors(colors: {canvas: string[]; ink: string[]; accent: string[]}): void;
  setTheme(theme: Theme): void;
  setForm(form: Form, origin?: [number, number]): void;
  tune(next: { cell: number; dot: number; speed: number; balance: number }): void;
  pointer(x: number, y: number): void;
  poke(x: number, y: number): void;
  leave(): void;
  destroy(): void;
};
