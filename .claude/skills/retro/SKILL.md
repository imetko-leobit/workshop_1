---
name: retro
description: Run after a task is finished. Turns what was learned in this conversation into repo docs, then has an independent agent review those edits.
---

# Retro

1. **Collect signals** from this conversation: questions you asked, corrections from the user, docs that were
   wrong or contradicted the code, choices between two patterns, knowledge you had to dig for.
   If there are none, say so and stop.
2. **Find the cause** of each: what was missing or wrong in the repo?
3. **Fix it in one place:**
   | Knowledge | Where |
   |---|---|
   | Checkable by a machine | lint rule or test |
   | Needed in most tasks | `CLAUDE.md`, a few lines |
   | Procedure for one type of task | a skill in `.claude/skills/` |
   | Explanation, domain logic | a README or `docs/`, linked from `CLAUDE.md` with when to read it |
   | One-off detail | nowhere |
   Replace outdated text, don't append next to it. Name the outdated pattern if old code still shows it.
4. **Independent review:** call the `doc-checker` agent. Pass only the paths and section headings you
   changed. No ticket text, no explanations, no summary of this conversation.
5. **Apply** its findings that you can confirm in the repo. One pass only, don't call it again.
6. **Report** to the user: signals, files changed, findings you rejected and why. Don't commit.
