# Cloudpost

Start with [SPEC.md](SPEC.md) and [DESIGN.md](DESIGN.md). Make it easy for
a reader to check a project, including where the evidence stops.

- Keep the domain contracts in `src/shared/types.ts`, power accounting in
  `src/shared/fleet.ts` and filtering in `src/shared/query.ts`. Follow
  [the evidence workflow](docs/research.md) to change records.
- Unknown metrics require a null value. Keep reported and proposed capacity
  out of verified totals. Never substitute readings when a provider fails.
- Validate external links with `isSafeHttpUrl`. Weather, river and federal
  notice requests use api.weather.gov, api.waterdata.usgs.gov/ogcapi/v0/
  and www.federalregister.gov/api/v1/ respectively.
- Mirror `src/client/styles/tokens.css` exactly in DESIGN.md. MapLibre reads
  the resolved Manaburn colors. Use sentence case and ordinary words.

See [README.md](README.md) for checks. Run browser QA on Boat in isolation.
Preserve D1 history. Keep credentials and raw research logs out of git.
