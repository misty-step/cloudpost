// Cloudpost uses a subset of Manaburn's public field API.
type Theme = "light" | "dark";
export type Form = "dunes" | "currents" | "caustics" | "orbits";
export function mountField(element: HTMLElement, canvas: HTMLCanvasElement, theme: Theme): {
  setTheme(theme: Theme): void;
  setForm(form: Form, origin?: [number, number]): void;
  tune(next: { cell: number; dot: number; speed: number; balance: number }): void;
  pointer(x: number, y: number): void;
  poke(x: number, y: number): void;
  leave(): void;
  destroy(): void;
};
