import type { StoryEdition } from "./types.ts";

export const stories = [
  { place: "loudoun", topic:"tax", question: "How much do data centers pay in taxes?", credit: "County accounts · FY 2025" },
  { place: "prince-william", topic:"water", question: "How much more water did sites buy in June?", credit: "Sample of bills · 2025" },
  { place: "richland", topic:"jobs", question: "How many jobs could last after construction?", credit: "Company forecast · July 2026" },
];

// Both the abridged response and the complete collection open with the same
// three cards. Prefer different topics and places, and multi-point series.
export function dailyPicks(edition: StoryEdition) {
  const day = Math.floor(Date.parse(edition.day) / 86400000);
  const lead = stories[day % stories.length];
  const local = edition.stories.filter(s => s.kind !== "inventory" && s.kind !== "context");
  const start = day % (local.length || 1);
  const rotated = [...local.slice(start), ...local.slice(0, start)];
  const picks: StoryEdition["stories"] = [];
  const places = new Set([lead.place]);
  const topics = new Set([lead.topic]);
  for (const story of [...rotated.filter(s => s.points.length > 1), ...rotated]) {
    if (picks.length === 2) break;
    if (places.has(story.place) || topics.has(story.topic)) continue;
    picks.push(story);
    places.add(story.place);
    topics.add(story.topic);
  }
  return { lead, picks, localStoryCount: stories.length + local.length };
}
