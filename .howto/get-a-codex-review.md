when: Codex review · second engine review · independent review before commit · review came back empty · empty final answer · flagged for possible cybersecurity risk · review cut off · ревью Codex пустое · второй движок оборвал ревью · adversarial review prompt

# Get a review from the second engine (Codex)

A change to the data engine, to a shared rule or to anything hard to undo is read by another engine before it is committed: the author is not the judge of his own work. The run itself is the `codex` skill's job (`~/.claude/skills/codex/SKILL.md`: `codex-run.sh <session> "<prompt>"`, then `codex-ctl.sh wait <session>` at once, in the background). This recipe holds what this project learned about the prompt and about reading the answer.

## How

- Give the reviewer the claim, not a checklist to tick: what the change says it does, where the diff is (`git diff` in the working copy; name untracked files, a diff does not show them), the product rule it must keep, and where the stakes are. Ask for the exact sequence of steps, what happens and what should happen, and for one line `VERDICT: SAFE TO SHIP / NOT SAFE`.
- Tell it what it may not do: no edits, no git state changes, no Jest, tsc or builds inside the repository (the gates may be running there). Small Node probes in a temporary directory outside the repository are useful: it compared an old and a new schema on 13,000 inputs that way.
- Review from a clean working copy that holds only the change (a worktree), so the diff is the change.
- Read every finding as a claim to check, then decide: fix, record in `BUGS.md`, or write down why it stands. A finding outside the change's scope (a two-device race, an old window that is leaving) still goes into the tracker.

## When it goes wrong

- The answer file is EMPTY and the session is finished: look at the end of the `.log`. `ERROR: This content was flagged for possible cybersecurity risk` means the provider's filter cut the run. It reacts to the wording of the task: «adversarial», «attack», «try to break», «security boundary». The same prompt can pass once and be cut the next time. Reword as a correctness review («careful correctness review», «look for any sequence where…») and start a new session name. Seen twice on 2026-12-07.
- A cut run still leaves its probe scripts and their outputs in the temporary folder named in the log (`/private/tmp/<name>.XXXX/`): read them as data before repeating the work.
- An empty answer is never «no findings».

## Why

On 2026-12-07 two changes that looked safe to their author were stopped here: a cache that skipped a validation pass (the pass turned out not to be a repeat) and a server rule relaxed for additions (five sequences showed what the rule protects). Both are in `MEMORY.md` and in the case `2026-12-05-odna-stranitsa-struktury-vmesto-redaktora-i-razlozhit-mysli`.
