import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, ChevronRight, Globe2, MapPinned, Search, X } from "lucide-react";
import { localArea, placeName } from "@shared/query";
import { findPlaces, listings, number } from "../lib/community";

interface PlaceSearchProps {
  place: string;
  onPick: (id: string) => void;
  variant: "hero" | "popover";
  open?: boolean;
  onClose?: () => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

/**
 * Non-obscuring county/state search combobox.
 * - "hero": inline search input inside the home page hero so the US map stays visible.
 * - "popover": compact top-anchored search tray on subpages without a full-screen blocking backdrop.
 */
export function PlaceSearch({ place, onPick, variant, open: controlledOpen, onClose, inputRef }: PlaceSearchProps) {
  const [text, setText] = useState("");
  const [limit, setLimit] = useState(60);
  const [cursor, setCursor] = useState(0);
  const [inlineOpen, setInlineOpen] = useState(false);
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const choicesRef = useRef<HTMLDivElement>(null);
  const localInputRef = useRef<HTMLInputElement>(null);
  const fieldRef = inputRef ?? localInputRef;
  const matches = useMemo(() => findPlaces(text), [text]);
  const isOpen = variant === "popover" ? Boolean(controlledOpen) : inlineOpen;

  function search(next: string) {
    setText(next);
    setCursor(0);
    setLimit(60);
    choicesRef.current?.scrollTo(0, 0);
  }

  function close() {
    if (variant === "popover") {
      search("");
      onClose?.();
    } else {
      setInlineOpen(false);
    }
  }

  function choose(key: string) {
    search("");
    setInlineOpen(false);
    onClose?.();
    onPick(key);
  }

  useEffect(() => {
    if (variant === "popover" && controlledOpen) {
      requestAnimationFrame(() => fieldRef.current?.focus());
    }
  }, [variant, controlledOpen, fieldRef]);

  useEffect(() => {
    if (!isOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        close();
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  });

  if (variant === "popover" && !controlledOpen) return null;

  const placeholder = variant === "hero" ? "Find your county or state" : "County, state or FIPS code";
  const label = variant === "hero" ? "Find your county or state" : "Find county, state or US";

  return (
    <div
      ref={rootRef}
      className={variant === "hero" ? "front-search" : "place-popover"}
      data-open={isOpen}
      role={variant === "popover" ? "region" : undefined}
      aria-label={variant === "popover" ? "Choose a community" : undefined}
    >
      <div className={variant === "hero" ? "front-find" : "place-popover-bar"}>
        <Search size={19} aria-hidden />
        <input
          ref={fieldRef}
          type="search"
          aria-label={label}
          placeholder={placeholder}
          value={text}
          autoComplete="off"
          role="combobox"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={isOpen && matches.length ? `${listId}-opt-${cursor}` : undefined}
          onFocus={() => { if (variant === "hero") setInlineOpen(true); }}
          onClick={() => { if (variant === "hero") setInlineOpen(true); }}
          onChange={(e) => {
            search(e.target.value);
            if (variant === "hero") setInlineOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              close();
              return;
            }
            if (!matches.length) return;
            if (e.key === "Enter") {
              e.preventDefault();
              choose(matches[cursor]);
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (variant === "hero" && !inlineOpen) setInlineOpen(true);
              const next = Math.min(matches.length - 1, Math.max(0, cursor + (e.key === "ArrowDown" ? 1 : -1)));
              if (next >= limit) setLimit(limit + 80);
              setCursor(next);
              requestAnimationFrame(() =>
                document.getElementById(`${listId}-opt-${next}`)?.scrollIntoView({ block: "nearest" }),
              );
            }
          }}
        />
        {text ? (
          <button type="button" className="search-clear icon" aria-label="Clear search" onClick={() => {
            search("");
            fieldRef.current?.focus();
          }}>
            <X size={18} />
          </button>
        ) : variant === "popover" ? (
          <button type="button" className="icon" aria-label="Close place search" onClick={close}>
            <X size={19} />
          </button>
        ) : null}
        {variant === "hero" && (
          <button
            type="button"
            className="front-find-go"
            aria-label={text && matches.length ? `Go to ${placeName(matches[cursor])}` : "Browse counties and states"}
            onClick={() => {
              if (text.trim() && matches.length) choose(matches[cursor]);
              else {
                setInlineOpen((prev) => !prev);
                fieldRef.current?.focus();
              }
            }}
          >
            <ArrowRight size={21} aria-hidden />
          </button>
        )}
      </div>

      {isOpen && (
        <div className="place-results choices" id={listId} ref={choicesRef} role="listbox" aria-label="Places">
          {text && (
            <div className="choice-count" role="status">
              {number(matches.length)} {matches.length === 1 ? "match" : "matches"}
            </div>
          )}
          {matches.slice(0, limit).map((key, index) => (
            <div key={key}>
              <button
                type="button"
                tabIndex={-1}
                role="option"
                id={`${listId}-opt-${index}`}
                data-cursor={index === cursor}
                aria-selected={key === place}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(key)}
              >
                {key === "US" ? <Globe2 size={17} aria-hidden /> : <MapPinned size={17} aria-hidden />}
                <span className="choice-label">{placeName(key)}</span>
                <span className="choice-meta">{localArea(key) ? listings(localArea(key)!.sites.length) : ""}</span>
                {key === place ? <Check size={17} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
              </button>
            </div>
          ))}
          {matches.length > limit && (
            <button type="button" className="choice-more" onClick={() => setLimit((n) => n + 100)}>
              Show more places ({number(matches.length - limit)})
            </button>
          )}
          {!matches.length && <p className="choice-empty">Try a county name, state, or 5-digit Census code.</p>}
        </div>
      )}
    </div>
  );
}
