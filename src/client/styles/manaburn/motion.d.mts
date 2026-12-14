// The controlled choices use this subset of Manaburn's public motion API.
export interface ChoiceMotion {
  select(index: number, options?: {snap?: boolean}): void;
  sync(snap?: boolean): void;
  destroy(): void;
}
export function mountSegment(container: HTMLElement): ChoiceMotion;
export function mountTabs(container: HTMLElement): ChoiceMotion;
