# Mainnet freeze checklist and go/no-go gates

Status: **NO-GO for mainnet. Testnet only, unaudited, single-party trusted
setup, not for real funds.** Written 2026-12-21 on branch
`docs/audit-ceremony-freeze`, based on `feat/depth27-antispam` at `81ddbbf`
(live `main` / batin.online testnet app at `d849d06`). Nothing in this
document is an audit result, a ceremony result, or a launch approval. No
audit has started and no ceremony has run.

Companion documents:

- [Threat model](threat-model.md) — who can do what, and what stays trusted.
- [Trusted-setup ceremony plan](trusted-setup-ceremony-plan.md) — the Phase 1 /
  Phase 2 runbook that must replace the single-party testnet setup.
- [Audit scope](audit-scope.md) — exactly what an independent auditor must
  cover, per component, with invariants and deliverables.
- [Depth 27 + anti-spam](depth27-antispam.md) — capacity, dummy-only ban,
  leaf fee, designed-only variable insertion and emergency exit.
- [Architecture / trust limits](architecture.md), [Spec v2.1](../spec/Spec-v2.1.md)
  (§5 statement, §7 vault rules, §11 setup, §12 privacy limits, §13 threats).

Where this checklist and an older page disagree about *mainnet readiness*,
this checklist wins until Godwin records a decision otherwise. Where they
disagree about *what is live on testnet today*, the deployment records in
`deployments/` and the code win; fix the stale page in the same change.

## 1. What "freeze" means

A freeze is a named commit hash plus a named artifact set, not a date and
not a feeling of doneness. There are four freezes, in this order, and each
one invalidates work after it if it moves:

| Freeze | Contents | Moving it invalidates |
|---|---|---|
| **Design freeze** | Launch chains and pool shape (per-chain vs shared), assets, ASP model, pause/admin stance, solver lanes, Stellar in or out, variable insertion in or out, emergency-exit shape, view-tag/ciphertext format, caps. Decisions D1–D15 in §9. | Audit scope, circuit work, ceremony planning assumptions. |
| **Circuit freeze** | `packages/circuits/circuits/*.circom` at a commit hash; constraint count; public-input list and order; compiled `r1cs` + `wasm` hashes from a reproducible build. | The ceremony (Phase 2 is per-circuit), the verifier, every pool using it. Any circuit change after the ceremony means a new Phase 2 and a new pool. |
| **Code freeze** | Contracts, SDK, app, solver, relayer, ASP service, Stellar pool, deploy scripts, dependency lockfiles — one commit hash an auditor can check out. | The audit report. Post-freeze fixes need a diff re-audit (see audit-scope.md). |
| **Deployment freeze** | Ceremony transcript + final artifact hashes, verifier addresses, pool constructor arguments (ASP poster, leaf fee, caps, token addresses), app/SDK artifact hash pins, runbooks. | The launch decision. Changing a constructor argument is a new deployment, not a tweak: pool parameters are immutable. |

Rules that follow from the current design and are not negotiable without a
recorded design change:

- Pools have **no owner, no upgrade, no pause, no sweep, no verifier swap**
  (Spec §7.2.1/§7.3; `BatinPool.sol`). A bug found after deployment is fixed
  by deploying a successor pool and migrating, never by patching in place.
- The verifier is immutable, so a new ceremony, a circuit fix, or a depth
  change always means a new pool and a client cutover. Existing notes never
  move by themselves.
- Depth is per-pool. Deployed testnet pools are depth 20; the mainnet
  candidate is depth 27 (`JoinSplit(27)`, 16,002 constraints, 12 public
  inputs including `outputCount`, dummy-only private spends banned). Circuit, verifier, pool
  `levels`, SDK witness depth, and proving artifacts must all match.
- **No required operator in the money path** is the direction Godwin set
  (permissionless-relayer-escrow.md). Any mainnet lane that still needs a
  Batin-operated party to move or release funds must be listed as trusted in
  the threat model and the UI copy, or removed from the launch scope.

## 2. Current state, honestly (2026-12-21)

- Six testnet pools live (Sei Atlantic-2, Base Sepolia, Stellar testnet,
  Elysium testnet MockUSDC, BNB testnet MockUSDC, Celo Sepolia), each a
  separate anonymity set, all depth 20, all verifying keys from the
  single-party testnet setup. The setup operator could forge proofs.
- Depth-27 phase 1 is built on a preview branch only: dummy-only ban,
  immutable `leafFeeWei` (default 0 on testnet), SDK depth plumbing. No
  depth-27 pool is deployed anywhere.
- Phone proving at depth 27 measured ~13 s on Godwin's phone (median
  13.97 s first bench page, 14.40 s cached rerun; real-worker interleaved
  bench depth-20 median 12.01 s vs depth-27 median 12.92 s). Godwin accepted
  ~13 s for now on 2026-12-21. The earlier "<8 s warmed, ideally <5 s"
  target in depth27-antispam.md is **not met**; deeper prover optimisation
  is deferred, and that deferral is a recorded decision, not a pass.
- **Artifact state is un-mixed.** `packages/circuits/build/` contains
  exactly the depth-27 candidate set as real binaries
  (`main_joinsplit_js/main_joinsplit.wasm` 3,203,865 B sha256
  `7c26260c…`, `joinsplit_final.zkey` 10,590,769 B sha256 `150be03d…`
  (shield-dummy-only circuit, 16,006 constraints),
  12-input `verification_key.json`, matching
  `packages/contracts/src/JoinSplitVerifier.sol`). Depth-20 artifacts
  live under their own names in `packages/circuits/legacy-depth20/`
  (wasm sha256 `e6b020ae…`, zkey `a1a6e0bc…`, 11-input vkey). The base64
  preview parts and the prepare-assets decode/fallback paths are
  deleted; prepare-assets, the solver and the e2e smoke scripts pin /
  point at the correct set per pool depth. A signed hash manifest for
  the ceremony artifacts is still a launch gate (G12).
- Designed only, not implemented: variable insertion and the no-insertion
  emergency exit (depth27-antispam.md). Both change public inputs, so both
  must be decided — built or explicitly dropped — **before circuit freeze**.
  A pool whose only spends insert leaves locks every note when the tree
  fills; the emergency exit is a mainnet requirement, not a nice-to-have.
- ASP today is one Batin-operated poster approving deposits (delay-only: it
  cannot move funds or block a ragequit refund). Plural ASP + ragequit as
  the mainnet step is designed direction, not built. Stellar pool roles are
  immutable with `asp_poster = cctp_relayer = operator`; key separation
  needs a redeploy. Stellar depth 27 is a separate redeploy, not done.
- Solver/relayer/sponsor/ASP/shield-sweep are Batin-operated on testnet.
  The solver runs on a VM behind an ephemeral tunnel that dies in roughly
  35–50 minutes; shield/claim then fail safe (funds are not silently spent)
  but the service is down. Stable hosting is a launch gate for any lane
  that depends on it.
- The Stellar Soroban pool source is **outside this repo**
  (`deployments/stellar-testnet.json` points at external spike reports).
  It cannot be audited, reproduced, or frozen from this repo today.

## 3. Go/no-go gates

Every gate is binary. "Mostly done", a verbal assurance, or a testnet proof
does not pass a gate. Evidence means a linkable artifact: commit hash,
report, transcript, deployment record, or a dated decision by Godwin in §9.
Any single NO-GO row keeps mainnet closed; there is no averaging.

### 3.1 Design gates (before circuit freeze)

| # | Gate | Pass evidence |
|---|---|---|
| G1 | Launch shape decided: chains, per-chain pools vs shared anonymity pool, assets, Stellar in/out. Multi-asset shared pool per chain decided 2026-12-21 and implemented on feat/multi-asset-pool (docs/multi-asset-pool.md); asset set per chain generation must be final before deploy (allowlist is constructor-only). | D1, D7, D10 recorded; per-chain asset set + caps signed off. Cross-chain shared anonymity pool remains design-only, out of beta scope. |
| G2 | Emergency exit built and tested (no-insertion withdrawal, usable before the tree is full), or Godwin records accepting lock-in risk in writing. | Code + tests on the freeze branch; threat model updated. Default without the record: NO-GO. |
| G3 | Variable insertion decided in or out. If in: public `outputCount`/`isZero` design privacy-reviewed, scanner/archive/event formats updated. | D2 recorded; if in, code + tests before circuit freeze. |
| G4 | ASP model decided and built: who can approve, threshold, policy, refusal handling, ragequit path for every deposit route (direct, escrow, CCTP wrapper, Stellar). | D3 recorded; implementation + tests; UI copy states the trust. |
| G5 | Pause/admin stance decided. Default is the current design: no owner, no pause. Adding any admin key is a design change needing its own audit line. | D4 recorded. |
| G6 | Solver lanes decided: which cross-chain lanes launch, bond/escrow/caps or CCTP-only, stable hosting, inventory/ledger reconciliation. No lane may silently depend on the ephemeral tunnel. | D6 recorded; hosting + reconciliation runbook. |
| G7 | Ciphertext/view-tag format decided (scan-speed.md proposes view tags landing with the mainnet pool). Changing it later strands scanning performance, not funds — but it changes SDK/app/archive formats. | D13 recorded. |
| G8 | Legal/compliance review done for the launch jurisdictions and the ASP screening model; positioning never claims "untraceable". | D12 recorded with reviewer and date. |

### 3.2 Circuit and ceremony gates

| # | Gate | Pass evidence |
|---|---|---|
| G9 | Circuit freeze commit named; reproducible build produces the published `r1cs`/`wasm` hashes on a clean machine; constraint count and public inputs documented. | Freeze record in the ceremony transcript. |
| G10 | Independent circuit audit passed on the frozen circuit (audit-scope.md Track A), all critical/high findings fixed and re-reviewed. Fixes after freeze restart G9. | Published report + remediation diff. |
| G11 | Ceremony run per trusted-setup-ceremony-plan.md: Perpetual Powers of Tau Phase 1 hash-checked, ≥10 independent Phase 2 contributors, drand beacon committed in advance, every contribution verified, transcript published. | Transcript with contribution hashes, artifact hashes, verifier export. |
| G12 | Final artifacts are real binaries with a signed hash manifest (testnet sets already are real binaries, hash-pinned in prepare-assets; ceremony set still needs the signed manifest); app/SDK pin the ceremony hashes and refuse mismatches. | Manifest in repo + app build check. |
| G13 | Verifier generated from the final zkey, deployed, source-verified, and proven against: a proof made with the ceremony zkey verifies on-chain, and a proof from the old testnet keys does not. | Deployment record with txs. |

### 3.3 Code and operations gates

| # | Gate | Pass evidence |
|---|---|---|
| G14 | Full audit scope (audit-scope.md) completed on the code-freeze commit: contracts, SDK, app, solver, relayer, ASP, escrow, Stellar. Critical/high findings fixed + diff re-audit. | Published report(s). |
| G15 | Stellar, if in launch scope: Soroban source in-repo at the freeze commit, depth-27 redeploy, separated roles, escrow-equivalent shield path or explicit operator trust, rent keeper, durable event archive with gap alerting. If out of scope: app cannot route mainnet value to Stellar. | D7 + deployment record. |
| G16 | Key separation: ASP poster(s), relayer/sponsor, solver, wrapper rescue owner, deployer, archive/backup store credentials are distinct keys with distinct custody; no single key can approve, relay, rescue, and deploy. Testnet burner reuse is a fail. | Key inventory (names/custody only, never values) + rotation runbook. |
| G17 | Leaf fee and sponsor limits set per §5, funded, and load/abuse tested; sponsor cannot be drained by dummy/dust recycling within the daily budget. | Config record + abuse test results. |
| G18 | Monitoring and incident runbook live (§7): pool fill level, ASP queue age, sponsor balance/burn, solver inventory vs ledger, archive freshness, archive/root integrity, error rates. Alerts reach a human. | Dashboard + alert test. |
| G19 | Migration and wind-down rehearsed on testnet: successor pool deployed, client cutover, old-pool deposits stopped via ASP, emergency exit exercised with real (testnet) notes. | Rehearsal record with txs. |
| G20 | App distribution integrity: reproducible build or pinned/native distribution plan, published build hashes, domain/hosting custody documented. A web wallet that can silently serve seed-stealing JS is a stated trust, not a surprise. | D11 recorded; hashes published. |
| G21 | Caps and gradual rollout set: per-deposit cap, pool cap, solver lane limits, and a TVL ceiling for the first period, with the raise procedure written down. | D10 recorded; constructor args match. |
| G22 | Public copy matches the threat model: no "trustless" claim for operator-carried lanes, testnet/unaudited warnings removed only where mainnet actually launched, privacy limits stated. | Copy review against threat-model.md. |

### 3.4 Launch gate

| # | Gate | Pass evidence |
|---|---|---|
| G23 | Godwin's explicit launch approval naming the deployment-freeze commit, chains, caps, and date. Approval to build, to audit, or to run a ceremony is not approval to launch. | Recorded decision. |

## 4. Migration triggers (pool capacity)

Monitor `nextIndex / 2^levels` per pool, counting leaves, not transactions.
At depth 27 a pool holds 134,217,728 leaves = 67,108,864 two-output
transactions (fewer transactions if variable insertion is dropped and every
spend still inserts two leaves; more if it lands). Triggers are per pool,
checked by monitoring (G18), not by memory:

| Fill | Action |
|---|---|
| **50%** | Deploy the successor pool (same or deeper, current ceremony/audit status), ship client support for it, announce the migration window. Successor deployment at 50% is not optional: ceremony/audit lead time for a deeper pool is measured in months. |
| **70%** | Default all new deposits/shields/claim landings to the successor. Old-pool spends, claims, unshields, and emergency exits stay open. UI shows which pool a balance sits in. |
| **90%** | Stop new deposits into the old pool: ASP refuses approvals for it (pending deposits ragequit-refund), shield addresses and checkout point at the successor, push withdrawals/migration in-app. Emergency exit must already be live and exercised. |
| **100%** | Never reached by plan. If reached: normal spends revert `TreeFull`; only the no-insertion emergency exit and pending-deposit refunds work. Treat as a Sev-1 incident (§7). |

The same trigger table applies to non-capacity migrations (circuit fix,
ceremony redo, leaf-fee repricing after a native-price move, ASP model
change): successor first, deposits default over, old pool winds down,
nobody's notes move without their own spend. Migration itself is
unshield-to-successor-shield or a private transfer into a successor-pool
note; it must not force public amount linkage beyond what an unshield
already reveals, and the app must say what migration reveals before the
user confirms.

Also trigger successor planning early, regardless of fill, when: the leaf
fee's USD value moves outside the band in §5 for 30 days, the ASP model
changes, or an audit finding requires a contract change. Immutability means
every such change is a migration; budget for it.

## 5. Leaf fee and sponsor rate limits

### 5.1 Leaf fee (on-chain, immutable)

`BatinPool.leafFeeWei` is charged exactly (`msg.value == leafFeeWei`) on
every `transact()` and on `shield()` (native shields:
`amount + leafFeeWei`), paid by whoever submits (user, relayer, sweeper,
or sponsor), locked in the pool forever, identical for every insertion so
it leaks neither asset nor amount. The emergency exit creates no leaves and must
be priced at leaf fee 0. Guidance from depth27-antispam.md, kept: **at most
~0.001 USD equivalent per transact** at deploy time, so filling a depth-27
pool costs ~67,000 USD in leaf fees alone before gas and ~67M proofs.

Freeze requirements per chain, recorded in the deployment record:

- Native amount, the USD price and source/date used to derive it, and the
  resulting USD value. `LEAF_FEE_WEI` default 0 is testnet-only; a mainnet
  pool deployed with 0 fails G17 unless Godwin records why.
- Repricing band: if the fee's USD value leaves **[0.0002, 0.005] USD** for
  30 consecutive days, successor-pool planning starts (§4). The fee cannot
  be tuned in place; there is no owner knob, by design.
- Who pays in each lane (self-submit, permissionless relayer fee, sponsor)
  and what the user sees. A sponsored lane paying the leaf fee for everyone
  re-creates the drain the fee exists to prevent unless §5.2 limits hold.

### 5.2 Sponsor / relayer limits (off-chain, must be abuse-tested)

Current testnet defaults (`packages/relayer/src/policy.ts`, reused by the
web relay): sponsored transfers 5/hour per client (burst 5), global cap
200/day, 20 testnet SEI/day gas budget with a 0.15 SEI hold per sponsored
send; paid unshields 30/hour per client; ASP approval requests 20/hour per
client; sponsored gas drip 1/address/day and 3/client/day. Client key is
the IP address, limits are per-instance in the web app, and the hard ceiling
is a deliberately small relayer balance. That is acceptable for testnet and
**not** a mainnet control set. Mainnet requirements:

- **Hard budget, enforced in one place.** A single authoritative counter
  (not per-instance memory) for sponsored count and native spend per chain
  per day, with reserve-before-send and settle-after-receipt as the current
  `DailyBudget` does. When the budget is exhausted the sponsor refuses and
  the app offers self-submit / permissionless relayer; it never silently
  queues.
- **Per-account quotas, not IP only.** Passkey-attested or otherwise
  account-bound quotas for sponsored sends (Spec §17 open item), with IP
  limits kept only as a coarse backstop. IP-only limits fail against a
  botnet and punish shared NATs; both failure modes must be in the abuse
  test.
- **Cost accounting includes the leaf fee.** Every sponsored transact costs
  gas + `leafFeeWei`; the hold/reserve amount must cover both at current
  gas prices, and the daily budget is denominated in native token with a
  USD alert threshold.
- **Simulation and dedupe stay mandatory:** policy checks, nullifier
  unspent + root known reads, in-flight nullifier dedupe, and `eth_call`
  simulation before any sponsored send, so reverts and double-claim races
  (R1/R2/R4) never cost the sponsor gas.
- **Shields are never sponsored** (depositing must cost the depositor;
  sponsoring shields lets anyone drain the float with self-deposits).
  ASP approval and escrow sweeping have their own rate limits and budgets,
  separate from the transact sponsor.
- **Float limits:** sponsor/relayer/solver hot wallets hold a capped float
  (proposed: at most 7 days of budgeted spend), refilled from cold custody
  by a named human procedure. A drained or compromised hot key must be a
  bounded loss, and key rotation must not require a pool change (relayer
  identity is proof-bound per transaction, so rotation is a config change;
  ASP poster identity is immutable per pool, so its custody bar is higher).
- Proposed starting numbers for Godwin to approve or change (D5), per
  chain: sponsored sends 10/day/account, 1,000/day global, daily native
  budget set from measured gas + leaf fee at launch prices with a hard USD
  ceiling recorded in the deployment record. These are proposals, not
  live values.

## 6. ASP, escrow, solver, relayer — launch shape requirements

- **ASP (delay-only today).** The poster can refuse or delay approvals; it
  cannot move funds, change outputs, or block a ragequit refund of a
  pending deposit. Mainnet must keep that property under the plural model:
  approval requires the recorded threshold (D3), refusal has a published
  policy and a maximum queue age after which the app tells the depositor to
  ragequit, and every deposit route (direct shield, escrow sweep, CCTP
  wrapper, Stellar `cctp_shield`) has a tested refund/re-sweep path.
  Retroactive exclusion / lineage-aware screening is **not** in the current
  circuit (no `aspRoot`); promising it means a new circuit and ceremony.
- **Escrow shield.** Permissionless sweep with the receiver-bound
  commitment check and fee capped on-chain (2% and 1 USDC) is the mainnet
  shape; the legacy operator-only `ShieldVault` (operator can sweep to
  itself) must not carry mainnet value. Wrong-token sends to an escrow are
  not rescuable in v1 — UI copy must say so before the address is shared.
- **Relayer.** Permissionless for unshields (fee proof-bound, `msg.sender`
  must equal the bound relayer). Private transfers carry `fee = 0`
  in-pool, so they are sponsored or self-submitted; a fee-note for private
  transfers is a future circuit version. Self-submit always remains
  available and the app warns it links the submitting address.
- **Solver.** Inventory lanes are trusted: after a receiver claims into a
  solver one-time address, there is no on-chain refund if the solver does
  not pay out. Signed quotes are evidence, not a guarantee. Launch options
  are bond/escrow with slashing, hard per-claim and daily caps with the
  trust stated in-app, or CCTP-only lanes where value never sits with the
  solver. Stable hosting, inventory/ledger reconciliation, and a
  stuck-quote procedure are required for any solver lane (G6). The
  ephemeral tunnel is testnet-only infrastructure.
- **CCTP wrapper.** Rescue owner can take any USDC stuck in the wrapper;
  on testnet that is the solver wallet, which is also an ASP poster. On
  mainnet the rescue key is separate custody (G16), rescue events are
  monitored, and the source-domain allowlist stays constructor-fixed.

## 7. Incident, pause, and emergency-exit gates

There is **no pool pause** in the current design and this checklist does not
invent one. Nobody — including Godwin — can freeze a deployed pool, stop
withdrawals, or block an emergency exit. That is the point of the design
and also its cost: incident response acts on everything *around* the pool.

What can be paused, by whom, and what it does not do:

| Lever | Effect | Does not |
|---|---|---|
| Stop ASP approvals | New deposits stay pending; depositors ragequit-refund. | Stop spends/withdrawals of approved notes. |
| Stop sponsor/relayer/solver/checkout/phone/handle services | Batin-operated lanes halt; quotes expire. | Stop self-submit, third-party relayers, or direct contract calls. |
| App/UI warnings + deposit defaults to successor | Users are steered away from an affected pool. | Bind anyone using the SDK or contracts directly. |
| Successor pool + migration (§4) | The only fix path for contract/circuit bugs. | Move existing notes without each owner's spend. |
| Emergency exit (once built, G2) | Every note owner can withdraw with no leaf insertion, including from a full tree. | Help if the verifier/circuit itself is unsound. |

Incident severity and required response (times are proposals for D-decision,
recorded here so they are decided before an incident, not during one):

- **Sev-1 — funds at risk** (proof forgery, pool drain, verifier/circuit
  unsoundness, ASP/solver key compromise with fund impact, tree at 100%):
  stop ASP approvals and solver lanes immediately, publish a plain-language
  notice naming affected pools, tell users to emergency-exit/unshield to
  their own addresses, preserve logs/ledger, post-mortem within 7 days.
  Do not promise recovery the design cannot deliver.
- **Sev-2 — funds stuck or service down** (solver/tunnel/hosting outage,
  archive gap, ASP queue stalled, sponsor drained): status notice, queue-age
  and refund guidance in-app, restore or fail over, reconcile solver ledger
  before resuming payouts.
- **Sev-3 — privacy or correctness degradation** (archive serving stale
  data, scan errors, wrong balance display): banner in-app, fix forward,
  never display a balance the client cannot verify against on-chain roots.

Pre-launch incident gates: a named incident lead and deputy, a status page
or channel that does not depend on the solver tunnel, pre-written user
notices for Sev-1/2, and one tabletop exercise covering a forged-proof
report and a solver-key compromise. Emergency exit must be exercised by
real use before it is needed (it is usable at any fill level by design).

## 8. Freeze record (fill in at freeze, not before)

```text
Design freeze:      date / decisions D1–D15 recorded at <link>
Circuit freeze:     commit / constraint count / public inputs
                    r1cs sha256 / wasm sha256 / reproducible-build check by
Code freeze:        commit / lockfile hashes
Audit:              firm / report link / freeze commit audited / diff re-audits
Ceremony:           transcript link / contributors / beacon round
                    final zkey sha256 / vkey sha256 / verifier source hash
Deployment freeze:  per chain — verifier, pool, ASP poster, leafFeeWei
                    (+ USD basis), caps, token addresses, deploy txs,
                    source-verification links, app/SDK hash pins
Launch approval:    Godwin, date, chains, caps (G23)
```

Empty fields are the honest state today. Filling one in without the
evidence in §3 is a documentation bug of the worst kind: it manufactures
assurance. No fake audit or ceremony claims, ever, in any doc or UI copy.

## 9. Open decisions for Godwin

Each decision blocks the gates named. "No decision yet" always means the
gate stays NO-GO and Batin stays testnet; it never defaults to launch.
Recommendations are the checklist author's, for Godwin to accept or replace.

- **D1 — Launch chains and pool shape.** Per-chain depth-27 pools on fewer
  chains first (recommendation: 1–2 chains, bigger anonymity set, contained
  blast radius), or build the shared anonymity pool first (design only;
  root/nullifier anchoring is the highest-value target and needs the deepest
  audit)? Blocks G1, audit scope, ceremony count.
- **D2 — Variable insertion and emergency exit.** Build both before circuit
  freeze (recommendation: emergency exit is mandatory; variable insertion
  only if its public output-count privacy leak is accepted), and exit as a
  separate circuit or a mode flag in the join-split circuit? Blocks G2, G3,
  circuit freeze.
- **D3 — ASP model.** Single multisig poster, or plural independent ASPs
  with an m-of-n approval threshold? Who operates them, what is the
  screening policy, refusal SLA, and appeal path? Blocks G4, G8.
- **D4 — Pause/admin.** Keep no owner/no pause (recommendation), or add a
  narrowly scoped pause (e.g. deposits only) knowing it is a new trusted
  key and an audit target? Blocks G5.
- **D5 — Leaf fee and sponsor economics.** Confirm ~0.001 USD leaf-fee
  guidance and the repricing band, sponsor quotas/budgets in §5.2, and who
  funds the sponsor float. Blocks G17.
- **D6 — Solver mainnet shape.** Bond/escrow, capped trusted lanes with
  in-app disclosure, or CCTP-only? Stable hosting provider and budget;
  inventory size per lane. Blocks G6.
- **D7 — Stellar.** In launch scope (source import, depth-27 redeploy, role
  separation, escrow-equivalent, rent keeper, durable archive) or later?
  Blocks G15.
- **D8 — Ceremony people.** Coordinator, contributor list (≥10 independent),
  public vs pseudonymous identities, timeline, drand beacon round
  commitment. See ceremony plan. Blocks G11.
- **D9 — Audit.** Firm(s), budget, one audit or separate circuit/contract
  and app/services audits, public report or summary, post-launch bug
  bounty. Blocks G10, G14.
- **D10 — Caps and rollout.** Per-deposit cap, pool cap, solver lane caps,
  first-period TVL ceiling, USDC-only or native asset too, raise procedure.
  Blocks G1, G21.
- **D11 — App distribution integrity.** Reproducible web build + published
  hashes, pinned/native app, or accept and disclose web-serving trust?
  Backup/archive store custody. Blocks G20.
- **D12 — Legal/compliance.** Jurisdictions, entity, ASP screening provider
  or policy, sanctions handling, cash-out partner KYC boundary. Blocks G8.
- **D13 — View tags / ciphertext format.** Land with the mainnet pool
  (recommendation if scan cost at scale matters) or keep the current
  113-byte format? Blocks G7; SDK/app/archive formats.
- **D14 — Private-transfer relayer economics.** Keep `fee = 0` +
  sponsor/self-submit, or design a fee-note in the next circuit version?
  Affects sponsor budget size (D5) and circuit freeze if changed now.
- **D15 — Licences.** Circuits/verifier GPL-3.0 (circomlib), SDK Apache-2.0,
  rest unlicensed today. Confirm before publishing audit/ceremony artifacts
  and any mainnet source. Spec §14.

## Contract-freeze audit 2026-12-21 (branch fix/contract-freeze-audit)

Verdict: **NO-GO mainnet deploy as-is; must-fix contract items below are
implemented on this branch, offchain launch gates remain.** No mainnet deploy
was done. Base first (8453, USDC 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913),
Sei second (1329, USDC 0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392); re-verify
both against Circle docs + on-chain symbol/decimals at deploy (script asserts).

### Must-fix before deploy — done on this branch
- ASP removed end-to-end in pool: no poster/pending/approve/refund; shield
  inserts instantly, emits Shielded + NewCommitment with ciphertext.
  EmergencyExit is canonical (no duplicate Unshield).
- Named BatinPool.Params constructor with guards: nonzero/code-checked
  verifier+USDC, levels 2..27 (deploy script pins 27), USDC decimals==6,
  caps sane (poolCap>=maxDeposit, maxDepositUsdc<=1M USDC), minDepositUsdc,
  leafFee<=0.01 ether, sunset 30..730 days or 0, constructor securityNotice
  (no permanent testnet copy on mainnet). ASSET_SEI renamed ASSET_NATIVE;
  mainnet script disables native (USDC-only beta).
- Sunset/cap escrow trap closed: escrow binds ownerPub+view key, signed
  escape() (chain/escrow/recipient/nonce-bound, replay-proof) opens only
  after sunset or cap-full. No refund loop surface.
- BatinNames replay closed: domain-separated signature (label, chainId,
  contract, node, nonce), nonce increments on move, ownerPub nonzero,
  view/target point on-curve non-identity subgroup-checked. SDK signName/
  signNameMove/verifyNameSig take explicit NameDomain; vector regenerated.
- CCTP wrapper: after domain/caller/recipient checks it never reverts
  before mint — bad hook/args mint-and-hold for rescue instead of stranding
  the burn. securityNotice constructor-supplied.
- SDK pins regenerated: escrow creation code + derivation include view key
  (range/address validation, throws instead of truncating), pool V2 +
  escrow ABIs regenerated from forge artifacts. Callers (web Deposit,
  solver shieldAddress, e2e) updated. **All shield addresses change again:
  publish only new-generation addresses, atomically with new factories.**
- Relayer policy accepts 12-signal freeze txs (outputCount 0..2 checked),
  so emergency exits are relayable; legacy 11 still accepted.
- DeployMainnet.s.sol: chain guard 8453/1329/4663, token symbol/decimals
  assert, ceremony-manifest verifier codehash pin (signed manifest,
  JoinSplit(27), 12 inputs, freeze-commit + lifecycle gates), derived
  TAG (factory constructor; env disagreement reverts), beta-range
  asserts (poolCap <= $2,500, maxDeposit <= $50, minDeposit == $1,
  sunset 80-100d, leaf-fee per-chain cap, escrow fee <= $1),
  pre-broadcast simulation (verifier pin, immutables, garbage-proof
  rejection, escrow), post-deploy readback. Guard tests in
  `test/DeployMainnetGuards.t.sol`. Not run; current testnet verifier
  correctly fails the ceremony pin.

### Must-fix before deploy — still open (decisions/gates)
- Ceremony verifier (real Phase 2, contributor count discrepancy 5 vs 10 to
  resolve), signed hash manifest for the ceremony artifacts, app/SDK
  pin-and-refuse-mismatch. (Testnet artifacts are already real binaries;
  base64 encoding is gone.)
- View-tag decision: 113-byte ciphertext kept (O(pool) scan). Accept for
  beta scale in writing or change format pre-freeze — later = new pool.
- Caps/leaf-fee/sunset values: beta ranges now asserted in DeployMainnet;
  Godwin sign-off that $100/user + $50/tx are app-level only (hard bound
  is poolCap) in `docs/beta-caps-risk-signoff.md`, USD basis recorded at
  deploy.
- EVM version (prague) compatibility: permanent Base/Robinhood fork tests
  are committed (`ForkBaseRobinhood.t.sol`, skip without
  `BASE_RPC_URL`/`ROBINHOOD_RPC_URL`) and must be run against live RPCs
  before broadcast; Sei fork test still open. Real Poseidon5 integration
  test + bytecode/functional pin are done (`Poseidon5Pin`, enforced in
  the factory constructor and deploy scripts). CCTP mainnet
  TokenMessengerWithFees + Iris URL from Circle docs; wrapper leaf-fee
  float sizing/alerts.
- ShieldVault provably absent from mainnet bundle/config/UI/solver.
- Stellar scoped OUT of mainnet beta until source/depth27/roles/escrow/
  exit/audit gates pass.
- Independent audit of frozen commit; Relay integration (not in repo) —
  Relay fills escrow address only, never calls pool.shield.

### Can change offchain (launch-gating, not redeploy-forcing)
- App pool registry/depth-27 wiring, archive schema (outputCount, depth,
  ciphertext binding, completeness, reorg/finality), scanner garbage-
  ciphertext recovery, watcher sweep minimums/rate limits, migration/
  successor-pool UX + sunset warnings, monitoring/alerts (pool fill,
  sunset, archive freshness, sponsor burn), solver ASP-route deletion,
  names squatting policy, generation config single-source per chain.
