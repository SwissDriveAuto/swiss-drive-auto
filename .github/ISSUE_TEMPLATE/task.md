---
name: Task
about: A piece of planned work, small enough for one or a few pull requests
title: ''
labels: ''
assignees: ''
---

<!-- Write in Simplified Technical English: short sentences, active voice, one instruction per sentence, simple words. Public places are welcome, with exact name and coordinates. No private data: no names of private people, nothing about a private home. -->

One or two sentences: what the player or the build gets.

## Today

- What exists now, or what the problem is.

## Steps

- ...

## Done when

- [ ] An observable result.
- [ ] `npm run check` passes.
- [ ] Codex review at high effort, valid findings fixed (Opus high tasks).
- [ ] Matched replay before and after: no visible loss, no frame-time loss (graphics tasks).

## Needs

- #.. (also set it as "Blocked by" on the issue), or: Nothing. Can start now.

## Suggested

- Model: Claude Opus, medium effort
- Codex review: gpt-6.2-sol, medium effort
- Estimate: about 300k to 500k new tokens (ccusage total about 4M to 15M, about $4 to $9 on Opus)

## Agent notes

- Files and functions to start from, tests to extend, pitfalls, rules of `AGENTS.md` that matter here, how to test by hand.
