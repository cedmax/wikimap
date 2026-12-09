# Ranking snapshots

The refresh script measures the old candidate lists again using current traffic, without rewriting any legacy file. This is not a current census of people.

From the repository root, set WIKIMAP_USER_AGENT to an identifiable project agent with a valid contact, then run:

    node scripts/refresh-rankings.mjs 2025-01-01 2025-12-31 --limit=100

Repeat with the same dates to resume; remove the limit to process all uncached titles. Requests are sequential, cached by article and window, and retried with backoff. A limit counts new requests, not cached articles. No complete ranking files are emitted until every historical candidate has a response. The script first checks that project-wide Italian Wikipedia data covers every day in the requested window. Wikimedia omits zero-view days; for a nonempty series, omitted days are therefore treated as zero, with the imputation count retained. This is an explicit assumption, not proof of per-article availability. Entirely empty responses remain unscored. See [Wikimedia troubleshooting](https://doc.wikimedia.org/generated-data-platform/aqs/analytics-api/documentation/troubleshooting.html). Version 2 stores new scores under `cache/v2/`; previous scores are preserved but not reused because the raw daily series were not saved. Renames and redirect traffic are not yet reconciled. The status file records completeness; the two ranking files contain full provenance.

## Priority pass

    node scripts/refresh-rankings.mjs 2025-01-01 2025-12-31 --priority-only

The default order is now the historical top 20 per place in both modes, deduplicated by exact title and ordered by best historical rank across all places. This command stops after the priority pass and writes `related-priority.json` and `born-priority.json`. These contain only each place's historical shortlist, explicitly marked provisional: unrefreshed candidates may overtake the shortlisted people. The terminal displays priority progress and ETA, then overall coverage. Run without `--priority-only` to continue through the rest of the historical candidate set. Existing v2 cache files are reused in either mode. The historical rankings must match the candidate lists; mismatches fail before the article refresh starts.

Choose the actual publication window after reviewing coverage and Wikimedia API behaviour. Do not publish incomplete results or mistake historic membership for current membership. No coordinates are fetched or redistributed here.

    node --test tests/*.test.mjs

The per-title request cache is ignored by Git. Review and commit completed snapshots deliberately.
