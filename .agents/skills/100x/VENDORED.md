# Vendored: 100x-engineer-skill

- Upstream: https://github.com/DeadInternetStudios/100x-engineer-skill
- Pinned commit: `f4a6d31a0edfcf9095dc4094be9dc0b3f4611bde` (2026-12-12, "Merge pull request #94 from DeadInternetStudios/fix/mutate-pid-wait")
- Upstream version at pin: 0.1.8
- License: MIT (see the `license: MIT` field in each SKILL.md; upstream LICENSE applies)
- Vendored on: 2026-12-13 into `.agents/skills/100x*`, unmodified except this file

All 13 skill bundles were copied verbatim from the `skills/` directory of the
upstream repository at the pinned commit. No upstream code was changed.

Supply-chain posture: the upstream repo has zero runtime dependencies, no
obfuscation, and no network or exec behavior beyond its documented flows
(judge command, Cursor SDK helper, localhost report server, `gh api` upstream
check, CI-only badge scripts). A manual skim at the pinned commit found nothing
that phones home or exfiltrates. Keep the review-command allow-rules reviewed
before enabling them; see `docs/100x-skills.md` in this repository.

To update: diff upstream against the pinned commit, re-skim the changed files,
then re-copy `skills/100x*` and update the pin above.

Setup and the judge configuration live in `docs/100x-skills.md`.
