# WikiMap rebuild

The existing `data/` (association) and `data-born/` (birthplace) directories are historical 2019 source snapshots. Keep their committed lists, results and coordinate caches intact. The existing deployed React app is unchanged until the replacement is ready.

## Audit

Run from the repository root with Node 22 or newer:

    node scripts/audit-legacy.mjs > legacy-audit.json
    node --test tests/audit-legacy.test.mjs

The report counts candidate lists, rankings, coordinates, distinct article titles, and missing or malformed files separately for each mode. It does not establish that a location or Wikipedia category is correct; coordinate provenance, ambiguous place names and membership semantics need separate review. The original scripts use median daily Italian Wikipedia pageviews and skip existing results. Their category traversal can stop early, and their geocoding cache mixes response and feature shapes.

## Snapshot policy

Never overwrite 2019 source files when refreshing. Keep new snapshots in a separate directory with explicit date windows, source and methodology metadata. The first refresh should measure the historical candidate set again, not pretend that it reflects current membership. Candidate discovery, stable Wikidata IDs, municipality matching and coordinate licensing are subsequent tasks. Historical Mapbox coordinates are not automatically licensed for redistribution in a new data product.

## Proposed stack

1. Read-only audit and historical snapshot contract.
2. Shared pageview refresh and ranking pipeline; checkpoint requests by title and time window.
3. Validate current candidate discovery and coordinate sources before producing a publishable dataset.
4. Rebuild the existing map experience in Astro and Tailwind using local versioned data, with accessible controls and no change to hosting until approved.
5. Add exploration features once the dataset is reliable.
