# Read-only compaction inspector prototype

Run `node --test inspect.test.mjs` or `node inspect.mjs synthetic.json --include-text` in this directory. Input is a synthetic, explicitly sequenced in-memory event export, not raw persisted dsh JSONL or zstd. Input is read once; output goes to stdout. Text is hidden by default. The prototype never discovers sessions, writes state, contacts a provider, starts a model, or replaces a message.

The dsh event contract records an estimated shadowed token count on `compaction/summary`, followed by a separate surface replacement event. The report pairs those records conservatively and resolves exact sequence IDs without guessing at raw line numbers. A missing original can be outside a paged window. Summary character count, heuristic shadowed tokens, and the summarizer's own provider usage are different units. No net tokens saved are computed: the next same-route model request can have new history, different caches, and different input. Use a matched replay to estimate the actual delta.

If this becomes a web panel, feed the already-authorized Session reader, preserve paging and preview before showing content. No editing, recall tools, or automated pruning in this branch. Concept reference only: HyperDCP (AGPL-3.0-or-later); no code copied.
