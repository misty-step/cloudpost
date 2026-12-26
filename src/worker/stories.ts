import { dailyPicks } from "../shared/featured.ts";
import { buildEdition, decodeStories } from "../shared/edition.ts";
import { localArea } from "../shared/query.ts";
import type { StoryEdition } from "../shared/types.ts";
import { communityReport } from "./impact.ts";
import { localEdition } from "./local.ts";

let previous: StoryEdition | null = null;
let retry = 0;
const release = "https://raw.githubusercontent.com/misty-step/cloudpost/codex/field-notes/latest.json";

export async function storyEdition(live: boolean): Promise<StoryEdition> {
  if (live && Date.now() >= retry) {
    try {
      const response = await fetch(release, {redirect:"manual", signal:AbortSignal.timeout(5000)});
      if (response.ok) {
        const edition = decodeStories(await response.json());
        if (edition?.run && (!previous?.run || (edition.day>=previous.day &&
          BigInt(edition.run)>=BigInt(previous.run)))) previous = edition;
      }
    } catch { /* Serve the last valid edition with its original dates. */ }
    retry = Date.now() + (previous?.run ? 300_000 : 30_000);
  }
  if (live && previous) return previous;
  const local = await localEdition(false);
  const data = communityReport();
  if (local) data.local = {day:local.day,records:local.records};
  const { ALL_FACILITIES } = await import("../data/index.ts");
  const edition = buildEdition(data,ALL_FACILITIES,null);
  if (live && !previous) previous = edition;
  return edition;
}

export function scopeStoryEdition(
  edition: StoryEdition,
  opts: { scope?: "home" | "place"; place?: string },
): StoryEdition {
  if (opts.scope === "home") {
    const {picks, localStoryCount} = dailyPicks(edition);
    return { ...edition, stories: picks, scope: "home", localStoryCount };
  }

  if (opts.place && opts.place !== "US") {
    const place = opts.place;
    return {
      ...edition,
      stories: edition.stories.filter(s => s.place === place),
      commitments: edition.commitments.filter(
        c => c.place === place || localArea(c.place)?.state === place,
      ),
      scope: "place",
    };
  }

  return edition;
}
