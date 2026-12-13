# 100x skills in dsh

The 13 skill bundles of [100x-engineer-skill](https://github.com/DeadInternetStudios/100x-engineer-skill)
are vendored under `.agents/skills/100x*`, pinned at upstream commit
`f4a6d31a0edfcf9095dc4094be9dc0b3f4611bde` (v0.1.8, 2026-12-12). See
`.agents/skills/100x/VENDORED.md` for the pin and update procedure.

## What the suite does

`100x` turns a prompt into a bounded-verification build loop: the builder model
writes a property ledger for the code it produces, proves each check catches
planted defects, and a second model from a *different vendor* judges the result
in rounds. The other 12 skills are modes around it: `100x-solo`, `100x-grind`,
`100x-judge`, `100x-overnight`, `100x-status`, `100x-report`, `100x-continue`,
`100x-wrapup`, `100x-setup`, `100x-mockup`, `100x-bakeoff`, `100x-adhd`.

## Prerequisites

- Node 22 or newer, and git.
- The `100x` CLI on `PATH`. The skills only instruct; every `100x ...` command
  runs the CLI. Install it from the same pinned commit:

  ```sh
  git clone https://github.com/DeadInternetStudios/100x-engineer-skill
  cd 100x-engineer-skill
  git checkout f4a6d31a0edfcf9095dc4094be9dc0b3f4611bde
  npm install -g .        # or put bin/100x.mjs on PATH
  100x doctor             # sanity check
  ```

- Browser-based checks (`100x shots`) use Playwright; `100x browsers` installs
  it. Skip this if you only want property checks and judge rounds.

## How dsh loads and invokes these skills

dsh's filesystem skill provider scans, in rank order, `<repo>/.dsh/skills`,
`<repo>/.agents/skills` (rank 200, where these live), custom dirs,
`~/.dsh/skills`, and `~/.agents/skills`. Directory bundles of the form
`<name>/SKILL.md` with `name` + `description` frontmatter are discovered
automatically; the catalog is watched, so copying the folders in is enough.

In a session, the model sees the skill catalog and loads a skill's full
instructions through the model-facing `skill` tool (e.g. `skill` with
`name: "100x"`); users can invoke user-invocable skills with `/<name>`.
dsh is not one of the harnesses in upstream's `docs/harnesses.md`, so there is
no preset call form like `/100x` or `$100x`: in dsh, ask for the skill by name
("use the 100x skill to ...") and the model loads it through the skill tool.

## Judge configuration: Codex CLI

The builder is whichever model runs the dsh session (DeepSeek). The judge must
be a different vendor, so we point `review.command` at the local Codex CLI.
`100x review-run` then starts the judge in the background with these
environment variables:

| Variable | Content |
|---|---|
| `X100_TASK` | The judge's full task text (rubric + what to review) |
| `X100_MODEL` / `X100_EFFORT` | The configured judge model and effort |
| `X100_BRIEF` | Path to the round brief (`.100x/review/brief.md`) |
| `X100_FINDINGS` | Path the judge must write findings to |
| `X100_ROOT` | The project root |
| `X100_EXIT_FILE` | Where the wrapper records the exit code |

One-time setup (global config only; a shell command must never live in a
project file, because it would run for anyone who opens the project):

```sh
100x config set review.command 'codex exec ${X100_MODEL:+-m "$X100_MODEL"} ${X100_EFFORT:+-c model_reasoning_effort="$X100_EFFORT"} --sandbox workspace-write "$X100_TASK"' --global
100x config role review --model <codex-model-id> --global
```

Notes:

- The command template is upstream's, written from memory of Codex's docs.
  Run `codex exec --help` once and adjust the flags before the first real run.
- `--sandbox workspace-write` lets the judge write findings under `.100x/` and
  keeps it out of the rest of the machine. Do not widen it to full access.
- The judge runs unattended; nothing can answer an approval prompt. Codex must
  be configured so it never blocks on one.
- `review.command` overrides dsh's own subagent path. To go back to judgeless
  or subagent judging: `100x config unset review.command --global`.
- With no judge configured the skills still run: property checks work and the
  review is recorded as `unreviewed` (self-review only).
- Set a fallback judge with `100x config role fallback --model <id> --global`.
- Round count: `100x config set review.rounds 3 --local` (default 5).

## Planted-bug (mutation) verification workflow

This is the part that makes the checks evidence instead of vibes. Per covered
area, from `skills/100x/references/properties.md`:

1. **Write the property.** `100x verify add` records a row in the ledger: an
   id, the property in one sentence, the paths it `covers`, the shell
   `command` that checks it, and its level (`bounded` or `exhaustive`).
2. **Run it green.** `100x verify run <id>` executes the command with the
   shell; a check passes on exit 0 with no `FAIL` line. An `exhaustive` row
   whose checker prints `BOUNDED` is counted as failing.
3. **Make it fail.** `100x verify mutate <id>` plants one small defect at a
   time in a *copy* of the covered code and runs the row's command on each.
   It prints killed / survived / invalid counts, keeps the first caught defect
   as `verify/red/<id>.txt`, and writes everything to
   `verify/mutation/<id>.txt`. The project's own files are not touched. If the
   check stays green under mutation, it checks nothing: fix the check, not
   the defect. For non-JS/TS code pass `--edits` a list of edits, or seed one
   defect by hand in a throwaway copy and save the failing output to
   `verify/red/<id>.txt`.
4. **Read every survivor.** A survivor is either a defect the check missed or
   an edit that changes nothing a person could see. Close the gap in the
   model and re-run. Report counts with the seed, never a word like "strong".
5. **Keep the evidence honest.** `verify/red/<id>.txt` carries a header tying
   it to the command plus a digest of the output, so `100x verify status`
   flags rows whose failing run was typed by hand or edited afterwards, and
   `100x finish` warns on them. `100x verify mutate <id> --replace-red`
   replaces a hand-typed file with a tool-made one.
6. **After covered code changes.** Re-read the change, update the model and
   checker from the code (never from the result), re-run, seed one new defect
   and watch the check catch it, then `100x verify sync <id> --note "<what
   you read>"` to move the hash forward.

## Known gaps vs upstream's documented harnesses

- No dsh entry in `100x ref apps`: the per-app judge-command templates and
  model-list commands don't cover dsh; the `review.command` above is the
  whole workaround.
- Cursor-specific helper flows (`100x helper run`, the SDK login) don't apply
  here; the bake-off skill's model arms need a helper path we haven't wired.
- Upstream's installer also links into `~/.agents/skills`; we vendored into
  the repo instead so the pin travels with the fork.
