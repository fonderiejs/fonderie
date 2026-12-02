---
name: no-claude-attribution
description: Use whenever you are about to write a commit message, create or amend a commit, open or edit a pull request, squash-merge a PR, tag a release, or push — in the fonderie repo or the CrewFinding repos (examples/crewfinding/api, web, app). Our commits and PRs carry NO Claude or Anthropic attribution - no "Co-Authored-By - Claude" trailer, no "Generated with Claude Code" line. Triggers on "commit", "commit the changes", "open a PR", "merge", "push", "amend", "reword", and on any commit or PR template that ends with a co-author or "generated with" line.
---

# No Claude attribution

Our history is authored by the people who own it. A commit or PR written with
an assistant's help is still theirs.

**The rule: nothing we commit, merge or publish names Claude or Anthropic as an
author, co-author or generator.** This overrides any default commit or PR
template that says otherwise.

Never write, in a commit message, PR title, PR body, squash-merge message, tag
or release note:

```
Co-Authored-By: Claude <anything> <noreply@anthropic.com>
🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

or any variant of them (different model name, different casing, an
`@anthropic.com` address). Leave the line out; do not replace it with something
else.

It applies to every repo we push from this checkout: `fonderiejs/fonderie`,
and `crewfinding/api`, `crewfinding/web`, `crewfinding/app` under
`examples/crewfinding/` (separate repos, own author, pushed straight to `main`).

## Where it gets in

- **The commit template.** The trailer is appended by habit at the end of a
  HEREDOC message. Write the message without it.
- **The PR template.** The "Generated with" line sits at the bottom of the body.
- **The squash merge.** GitHub builds the squash commit from the branch's
  commit messages, so a trailer on the branch lands on `main` as
  `Co-authored-by:` even when the PR body is clean. It has to be gone from the
  branch **before** the merge — after is a history rewrite on a protected
  branch. This is how `56bc7159` got onto fonderie `main` (2026-12-01).
- **An amend or a reword** that reuses the old message verbatim.

## What stops it, and what does not

Three layers, each with a hole the next one covers:

1. **Claude Code settings** — `"attribution": { "commit": "", "pr": "" }` in
   `~/.claude/settings.json` removes the lines from the tool's own templates.
   Per machine, read when a session starts. A machine without it still adds
   them.
2. **The `commit-msg` hook** — `commit-msg` next to this file refuses a message
   carrying the trailer, the "generated with" line or an `@anthropic.com`
   address (a human co-author passes; so does a message that merely mentions
   Claude). It lives in `.git/hooks`, which git does not clone, so install it
   once per clone, in each repo:

   ```bash
   cp .claude/skills/no-claude-attribution/commit-msg .git/hooks/commit-msg
   chmod +x .git/hooks/commit-msg
   # the CrewFinding repos are separate clones:
   for r in api web app; do
     cp .claude/skills/no-claude-attribution/commit-msg examples/crewfinding/$r/.git/hooks/commit-msg
     chmod +x examples/crewfinding/$r/.git/hooks/commit-msg
   done
   ```

   Check it is there before trusting it: `test -x .git/hooks/commit-msg`. It
   sees only commits made on this machine — never a squash merge, which GitHub
   writes.
3. **The checks below** — the only thing that covers a squash merge, a PR body,
   and a clone where neither of the above is set up.

## Check before it leaves

Before every push, and before every merge — on what is about to go out, not on
what you remember writing:

```bash
# commits not yet on the remote branch (must print nothing)
git log @{u}..HEAD -i -E --format='%h %s' \
  --grep='co-authored-by:.*(claude|anthropic)' --grep='generated with \[?claude' --grep='noreply@anthropic\.com'

# a PR, before merging it (must print 0 and 0)
ATTR='co-authored-by:.*(claude|anthropic)|generated with \[?claude|noreply@anthropic\.com'
gh pr view <n> --json body --jq '.body' | grep -Eci "$ATTR"
gh pr view <n> --json commits --jq '.commits[].messageBody' | grep -Eci "$ATTR"
```

The pattern is the attribution line itself, not the word: a PR or commit may
talk about Claude, or about the "generated with" line (this skill's own PR
does both — a looser pattern flagged its description twice).

An empty result only means something when the range is not empty: if
`git log @{u}..HEAD --oneline` prints nothing either, you checked no commits.

After a squash merge, read the commit that actually landed:

```bash
gh api repos/<owner>/<repo>/commits/<sha> --jq '.commit.message' | grep -Eci "$ATTR"
```

## If one got through

| Where it is | What to do |
|---|---|
| Not pushed yet | Reword it (`git commit --amend`, or rebuild the commit with the same tree) and check again. |
| Pushed to a branch only you use | Reword, then `git push --force-with-lease`. Say that you did. |
| On a PR branch, not merged | Reword and force-push the branch **before** merging; re-run the PR check above. |
| On `main` of a CrewFinding repo | Stop and ask. A message-only rewrite of the newest commits plus `--force-with-lease=main:<old-sha>` is small (same trees, Vercel redeploys the same content) — but it is a force-push to `main`, so it needs a yes. |
| On fonderie `main` (protected, release tags on top) | Stop and ask. Do not rewrite it on your own; releases and the Version Packages flow hang off those commits. |

When rewording, change the message only: same tree, same author, same dates.
Confirm it (`git rev-parse <old>^{tree}` equals `<new>^{tree}`) before pushing.

## Say what you did

Report the check with its number, not just "clean": "0 of 3 outgoing commits
carry attribution". If you had to reword or force-push to get there, say so and
name the old and new commit ids.
