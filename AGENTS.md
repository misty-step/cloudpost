# Cloudpost

- Unknown metrics must be `null`. Keep reported and proposed capacity out of verified totals, and never substitute readings when a provider fails.
- Follow `docs/research.md` when changing records and preserve D1 history.
- Validate external links with `isSafeHttpUrl`; keep weather, river, and federal notice fetches on `api.weather.gov`, `api.waterdata.usgs.gov/ogcapi/v0/`, and `www.federalregister.gov/api/v1/`.
- Keep `src/client/styles/tokens.css` mirrored exactly in `intent/design/DESIGN.md` (MapLibre reads the resolved Manaburn tokens).
