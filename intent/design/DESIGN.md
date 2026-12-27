# Cloudpost

Cloudpost is a national atlas with the detail of a local field guide. Start
with the United States, the distribution of catalogued sites and a direct way
to find a place. Keep local links local. Let the reader see the geography,
a question, the evidence and its limitations in that order.

Lead with “What do data centers bring to your community?” and one prominent
place search. Invite exploration with a changing selection of small charts and a searchable story index.
In a place, start with one finding and a chart that rewards exploration.
Use an honest denominator, a fixed scale across time and hatching for plans.
Keep the main caveat alongside the finding. Reveal the detailed atlas and
supporting tables on request. End the page with a full-width
original image generated with Nano Banana 3, dithered in the Cloudpost
palette. Apply optional motion only after the image works on its own.
Keep topic links tactile and icon-led. Reveal commitment details on demand
with calm dates, clear source links and a single focus per row. Motion should
explain a change or give a quiet sense of place.

Give the masthead its own cloud and signal mark. Use Manaburn's type and
paper with deep blue ink, cobalt selections and a secondary teal. Keep a
stable dithered sky around every real outline. The print carries no data and
never changes meaning when a reader switches topics. The geography and site
marks locate records. Name the scope and period of every chart. Let readers
inspect a point, open its source and compare on the same basis.

Give the 36-second film a panoramic poster in the opening view. Set the
title, play control and duration directly on the valley artwork. Make the
whole scene one action. Keep search first and the map interactive.
Let a visitor start playback. Use the portrait edit on tall phone screens.
Offer a transcript, a share link and a way back into the atlas from the player.

Use Manaburn's moving selection for segmented choices. Make long lists
scannable by lining up quantities, dates and sources, giving each group a
distinct heading and revealing supporting details on demand. Keep scope and
material caveats visible. Respect reduced motion, touch and keyboard control.

The map and the index share a single page.
The count on the map means sites. Figures in the margin explain what we know
about them. Keep the reader's place when opening a record or returning to results.

Use Instrument Serif for display type, IBM Plex Sans for reading and
Plex Mono for quantities. Use quiet rules and deliberate contrast. No floating
pile of glass panels. Give labels enough room. On narrow screens keep the map
above the index and let a record use the available reading space. Support system,
light and dark appearance and respect reduced motion.

Headings stand on their own. Keep dates, evidence types and locations with
the information they qualify, below the heading. Keep the footer landscape
in motion without playback controls and respect reduced motion. Offer feedback
in navigation and the footer. Keep it in one short dialog with a clear result.

## Following a project

Give the three questions a common rhythm and explicit navigation. Show change
over time first. Let a reader inspect a promise, then compare like terms with
a dated result. Distinguish projected, contracted and final amounts by text,
texture and scale. Keep a quiet searchable record of sources a step away.
Make attributed accounts readable alongside charts, with a path to each original.

Lead the delivery view with the selected geography. Show the distribution
of evidence across tracked targets, using distinct patterns, counts and
plain-language labels. Select a state and a result to narrow the same list.
Keep research leads one step away and label them before a reader expands a
record. The ten initial awards are historical references.

## Marmalade reference

Use the Cloudflare favorite in [Marmalade](https://marmalade.mistystep.io/)
(`overmind look ref-cloudflare`) to judge the quiet space around the opening
question and how one saturated accent draws the eye. Here that accent is
cobalt and the field is geographic. At 390 × 844 check the search, film
and state outlines together. At 1440 × 900 check the reading order across
the two columns. A replacement visual direction can change that treatment
while preserving the meaning of counts, the visible limits of evidence,
keyboard access and the reader's place.

## Tokens

The following is Manaburn’s stylesheet, vendored alongside its fonts and
license. `identity.css` applies Cloudpost’s color roles. MapLibre reads
the resolved palette for both themes. The cloud mark uses the white space
between a central post and two stacks of lines. Blue indicates a selection
or a highlighted site. Distinct labels, outlines and hatching carry meaning
when a reader cannot distinguish hues.

The US overview uses an Albers projection and independent Alaska and Hawaii
insets. Preserve visible boundaries under the marks. The same stable
Manaburn Organic field responds to the pointer on every topic. At rest the
field is still. Use the upstream segmented control and tab springs for
single choices and a direct transition when reduced motion is on.

Manaburn revision `de9711c` supplies the field, motion, spring integrator,
choice styles from `primitives.css` and native disclosure effects.
Preserve the upstream files in
`src/client/styles/manaburn/` and `src/client/styles/feedback.css`.

```css
@font-face {
  font-family: 'Instrument Serif';
  src: url('./fonts/instrument-serif-latin-400-normal.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'Instrument Serif';
  src: url('./fonts/instrument-serif-latin-400-italic.woff2') format('woff2');
  font-weight: 400;
  font-style: italic;
  font-display: swap;
}

@font-face {
  font-family: 'IBM Plex Sans';
  src: url('./fonts/ibm-plex-sans-latin-400-normal.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'IBM Plex Sans';
  src: url('./fonts/ibm-plex-sans-latin-500-normal.woff2') format('woff2');
  font-weight: 500;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'IBM Plex Sans';
  src: url('./fonts/ibm-plex-sans-latin-600-normal.woff2') format('woff2');
  font-weight: 600;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'IBM Plex Mono';
  src: url('./fonts/ibm-plex-mono-latin-400-normal.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'IBM Plex Mono';
  src: url('./fonts/ibm-plex-mono-latin-500-normal.woff2') format('woff2');
  font-weight: 500;
  font-style: normal;
  font-display: swap;
}

/* These roles follow the system before JS runs, except for a head-bootstrapped
   explicit preference. There is deliberately no palette transition on the root. */
:root {
  color-scheme: light dark;
  --mb-canvas: light-dark(#ECE7DB, #0E1115);
  --mb-surface: light-dark(#F3EFE5, #13171C);
  --mb-ink: light-dark(#1B1A16, #ECE8DE);
  --mb-muted: light-dark(#5E5A4F, #9AA2AB);
  --mb-line: light-dark(#1B1A1626, #ECE8DE1F);
  --mb-accent: light-dark(#D23F1E, #E85B3A);
  /* The accent for small text: 4.5:1 on paper and slate. --mb-accent is for marks, rules and large type. */
  --mb-accent-text: light-dark(#BB381B, #E85B3A);
  --mb-accent-secondary: light-dark(#D23F1E, #7EA2FF);
  --mb-cta-bg: light-dark(#1B1A16, #ECE8DE);
  --mb-cta-fg: light-dark(#F3EFE5, #0E1115);

  --mb-display: 'Instrument Serif', serif;
  --mb-sans: 'IBM Plex Sans', sans-serif;
  --mb-mono: 'IBM Plex Mono', monospace;
  --mb-display-weight: 400;
  --mb-display-leading: 0.96;
  --mb-display-tracking: -0.015em;
  --mb-body-weight: 400;
  --mb-body-leading: 1.55;
  --mb-mono-weight: 400;
  --mb-mono-leading: 1.45;
  --mb-figures: tabular-nums;
  --mb-type-scale: 1;
  /* Per-role size and tracking on top of the overall scale. */
  --mb-display-scale: 1;
  --mb-body-scale: 1;
  --mb-meta-scale: 1;
  --mb-body-tracking: 0em;
  --mb-meta-tracking: 0em;

  --mb-space-1: 4px;
  --mb-space-2: 8px;
  --mb-space-3: 12px;
  --mb-space-4: 16px;
  --mb-space-5: 20px;
  --mb-space-6: 24px;
  --mb-space-8: 32px;
  --mb-space-12: 48px;
  --mb-gutter: clamp(var(--mb-space-5), 3.4vw, var(--mb-space-12));
  --mb-card-radius: 16px;
  --mb-drawer-radius: 20px;
  --mb-pill-radius: 9999px;
  --mb-measure: 68ch;
  --mb-pad: 20px;
  --mb-row: 44px;
  --mb-stroke: 1px;
  --mb-hairline: var(--mb-stroke) solid var(--mb-line);
  --mb-shadow: none;
  --mb-tap: 44px;
  --mb-press-scale: 0.97;
  --mb-field-intensity: 0.8;
  --mb-field-cell: 12px;
  --mb-field-dot: 0.7;

  --mb-tint-time: 120ms;
  --mb-press-time: 160ms;
  --mb-lift-time: 220ms;
  --mb-drawer-time: 280ms;
  --mb-ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --mb-ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  --mb-ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
}
:root[data-mb-theme='light'] { color-scheme: light; }
:root[data-mb-theme='dark'] { color-scheme: dark; }
```
