# AGENTS.md

**Read `~/batin-private/BATIN_CONTEXT.md` first** (kept outside this public repo; ask Godwin) — it is the universal
handoff for every AI/agent working on Batin: current state, chains, proofs,
trust limits, branches/previews/production rules, secrets locations (names
only), locked decisions, hackathons, deadlines, and working rules.

Non-negotiables (full detail in BATIN_CONTEXT.md §12):

- Testnet only, unaudited, not for real funds. Never call v1 trustless.
- No production (batin.online) deploy or merge to main without Godwin's
  explicit approval. Preview first, with proof txs.
- Stop before any Submit/Send in Godwin's name; show exact text first.
- Verify live state before reporting; never invent facts/addresses/status.
- Document everything: update the private handoff, `CHANGELOG.md`, README and
  `deployments/` after every build.
- Check git status/branch first; parallel builds use separate worktrees —
  never clobber another build's tree.
- Secrets live outside the repo (locations by name in the private handoff §8);
  never print, commit, or paste values anywhere.
