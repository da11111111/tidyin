---
name: tidyin-development
description: Use for any implementation, refactor, bug fix, UI change, specification change, dependency or CI change, test, or release work in the tidyin repository.
---

# tidyin development workflow

1. Read root `AGENTS.md`, `spec/AGENTS.md`, `spec/INDEX.md`, the relevant specification IDs, their `TBD.md` classification, and related `TEST_SPEC.md` cases.
2. Check `spec/DECISION_REGISTER.json` for decisions relevant to the change. Record newly confirmed user decisions and update their formal targets. Do not promote assumptions or technical findings into product decisions.
3. Keep documentation-only work on a `_docs` branch and code, tests, CI, or scripts on an `_implementation` branch. Do not overwrite or discard unrelated worktree changes.
4. Preserve confirmed behavior. For errors, return useful diagnostics and retain failure context. Add tests for normal behavior and relevant failure paths. Do not weaken an existing test to make a change pass.
5. Run `npm run check:governance` and focused tests while iterating. Before pushing, run `npm run check:build`. Use CI only at the phase-final integrated state, and verify its results and artifacts.
6. Record unresolved issues and unverified platform behavior as such. Do not report a test, build, Simulator run, or device run that was not performed.
7. Never push directly to `main`. Follow `spec/BRANCH_STRATEGY.md`. The user makes the release decision for main integration.

The governance checker verifies links, indexed documents, requirement-ID mapping structure, and decision-record completeness. It cannot determine whether a code/test mapping is semantically adequate. Inspect the mapping and test the affected behavior.
