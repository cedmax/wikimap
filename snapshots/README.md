# Ranking snapshots

The refresh script measures the old candidate lists again using current traffic, without rewriting any legacy file. This is not a current census of people.

From the repository root, set WIKIMAP_USER_AGENT to an identifiable project agent with a valid contact, then run:

    node scripts/refresh-rankings.mjs 2025-01-01 2025-12-31 --limit=100

Repeat with the same dates to resume; remove the limit to process all uncached titles. Requests are sequential, cached by article and window, and retried with backoff. A limit counts new requests, not cached articles. No complete ranking files are emitted until every historical candidate has a response. Missing or incomplete daily series receive a null score rather than zero. The status file records completeness; the two ranking files contain full provenance.

Choose the actual publication window after reviewing coverage and Wikimedia API behaviour. Do not publish incomplete results or mistake historic membership for current membership. No coordinates are fetched or redistributed here.

    node --test tests/*.test.mjs

The per-title request cache is ignored by Git. Review and commit completed snapshots deliberately.
