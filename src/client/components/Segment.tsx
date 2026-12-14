import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { mountSegment, mountTabs, type ChoiceMotion } from "../styles/manaburn/motion.mjs";
import "../styles/segment.css";

type SegmentProps<T extends string> = {
  className?: string;
  variant?: "segment" | "tabs";
  label: string;
  options: readonly { id: T; label: string; icon?: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
};

export function Segment<T extends string>({
  className = "", variant = "segment", label, options, value, onChange,
}: SegmentProps<T>) {
  const container = useRef<HTMLDivElement>(null);
  const motion = useRef<ChoiceMotion | null>(null);
  const tabs = variant === "tabs";
  const selected = options.findIndex(option => option.id === value);
  // Manaburn measures the actual buttons and mirrors their labels once. Keep
  // the spring alive across renders, including rapid changes of direction.
  const labels = JSON.stringify(options.map(({ id, label }) => [id, label]));
  useLayoutEffect(() => {
    const node = container.current;
    if (!node || !node.animate) return;
    const control = tabs ? mountTabs(node) : mountSegment(node);
    motion.current = control;
    void document.fonts.ready.then(() => {
      if (motion.current === control) control.sync(true);
    });
    return () => {
      control.destroy();
      motion.current = null;
    };
  }, [labels, tabs]);

  useLayoutEffect(() => {
    if (selected >= 0) motion.current?.select(selected);
  }, [selected]);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = options.length - 1;
    let next: number;
    switch (event.key) {
      case "ArrowLeft": next = index === 0 ? last : index - 1; break;
      case "ArrowRight": next = index === last ? 0 : index + 1; break;
      case "Home": next = 0; break;
      case "End": next = last; break;
      default: return;
    }
    event.preventDefault();
    container.current?.querySelectorAll("button")[next]?.focus();
    onChange(options[next].id);
  }

  return <div className={`mb-${variant} ${className}`} role="group" aria-label={label} ref={container}>
    {options.map(({id, label, icon}, index) => <button key={id} type="button"
      aria-pressed={value === id} aria-current={tabs && value === id ? "page" : undefined}
      onClick={() => onChange(id)} onKeyDown={event => navigate(event, index)}>
      {tabs && icon}{label}
    </button>)}
  </div>;
}
