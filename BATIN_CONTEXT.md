# BATIN_CONTEXT.md — universal AI handoff

> **Read this first, whichever AI/agent you are.** Godwin works with several
> AIs. This file is the single shared state: what Batin is, where it is, where
> it's going, and the rules that keep work from getting confused or undone.
> **Update this file after every build/session** (date + what changed + proof),
> and keep README/CHANGELOG/docs in sync. If this file disagrees with code or
> chain state, verify on-chain/in-repo and fix this file — never report stale
> state as fact.
>
> **Last updated: 2026-12-18 (Africa/Lagos).**

## 1. What Batin is

Batin (Arabic *bātin*, "the hidden, inner side"; formerly "Sei Private Pay",
renamed 2026-11-18) is a phone-first **private payments network** built by
Godwin (public credit/display name **GodwinXbt**; real name only where a job/
legal form requires it). Shielded pools per chain, private transfers, claim
links the **receiver** can land on the chain of their choice — privately, to a
public address, or (roadmap) to local-currency cash — with passkey self-custody
and no seed phrase. Headline: **"Send privately, claim privately on any chain —
or take it back until it's claimed."**

**Testnet only. Unaudited. Not for real funds.** Groth16 verifier is from a
single-party hackathon/testnet trusted setup whose operator could forge proofs.
Never present Batin as mainnet-ready or trustless (see §7).

## 2. Positioning vs Gloam — differentiation is existential

- The private-payments idea came via Godwin's friend **Duke**, founder of
  **Gloam** (live on six mainnets incl. Robinhood Chain, Base, Ethereum,
  Elysium, BNB, Tempo, plus Solana/Starknet in app; Relay bridge landing
  **public**, payroll, private swaps, SDK/partner API, MCP/x402 agent payments,
  post-quantum vaults, 0.5% cash-out fee). Duke is a friend and authorized
  Godwin to security-test Gloam; findings are disclosed to him directly.
- Godwin **does not want Batin to look like a Gloam clone**; one edge is not
  enough. This concern has delayed Batin before — respect it in every design.
- Agreed lane: **Gloam = private infrastructure for apps/agents. Batin = money
  that behaves like money, for people.** Receiver-first claim experience (any
  chain, privately, no wallet, partial/later claim), recourse (take back until
  claimed; payments can't go to the wrong chain), passkey/no-seed recovery,
  QR/offline cash, group money (ajo/esusu), local-currency cash-out in Africa
  first and worldwide (partners discussed: MoneyGram/Stellar anchors, Yellow
  Card, Kotani Pay, Fonbnk), near-zero fees, cheap-Android performance.
- Frontier thesis (2026-12-15, `~/workspace/proactivity/batin-frontier-map-2026-12-15.md`):
  stablecoins dropped everything else money does — recourse, spendability,
  identity/context, time, social layer, offline reality. Privacy is the
  substrate, not the product. Top wedges: (1) recourse + recipient choice,
  (2) trustless ajo/esusu, (3) offline/QR cash. Moonshot: bearer private notes
  circulating hand-to-hand, claimable into any chain or local currency.
  Godwin's instruction: **build real use cases people want, don't just ideate.**

- **Product thesis (adopted 2026-12-16, from ChatGPT draft Godwin approved,
  with Batin's edge added)**: Batin is the private payment network for the
  internet — "Private money. Open payments." Not a wallet, not a privacy
  protocol looking for users, not DeFi. Three reinforcing layers: private
  payment infrastructure (move money privately), universal payment
  experience (pay anyone, receive from anyone), developer primitives
  (build on private money). Principles: privacy by default;
  **recipient-first adoption** (payment is the distribution mechanism —
  links, requests, merchant QR onboard the receiver); open acceptance
  (guest request, wallet created by claiming, withdraw always allowed —
  capture without trapping, no bypass pipe); interoperability (assets/
  networks/settlement destinations, subject to liquidity/security);
  resilient payments (offline deferred settlement, explicit double-spend
  risk model — **offline is P4**, Bluetooth alone is not finality);
  self-custody, verifiable security. Pillars: private wallet, private
  payments, interoperability, offline, developer infra — strategic
  pillars, never five builds at once. Growth through money movement:
  individual payments → merchant acceptance → business infrastructure →
  payment network; metric = successful private payments, repeat frequency,
  merchant retention, settled value — not registrations. **Not**: DeFi
  super-app, trading platform, multichain wallet competing on tokens,
  crypto-native-only privacy, bridge aggregator, feature collection.
  Privacy is the foundation, payments the product, distribution the growth
  engine. Sequence: **P0 reliability/security of existing claim experience
  before pillars** (batched deploy, solver, archive, audit path), P1 links
  as acquisition, P2 merchant checkout/guest acceptance, P3 external
  funding/settlement rails, P4 offline, P5 developer infra. **Batin edge
  the generic thesis misses** (keep in every pitch/build): recourse/
  take-back until claimed, group money (ajo/esusu), local-currency
  cash-out Africa-first then worldwide, receiver chooses chain/privacy/
  cash, deposit onboarding "your address, but private" (send to your own
  address, it shields itself — never "send money to Batin"), near-zero
  fees, cheap-Android speed. Testnet/unaudited until ceremony + audit;
  mainnet security precedes real-money adoption.

## 3. Chains and pools (all testnet; six live)

Each pool is a **separate anonymity set**; notes don't move between pools,
value does. Full records: `deployments/*.json`.

| Chain | Pool | Assets | Send | Claim into | Cross-chain |
|---|---|---|---|---|---|
| Sei Atlantic-2 (1328) | `0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D` | SEI (id 1), USDC (id 2) | yes | private/public | origin: solver payout + CCTP routes |
| Base Sepolia (84532) | `0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27` | ETH, USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | yes (full origin) | private/public | CCTP in from Sei + Stellar via wrapper v2 |
| Elysium testnet (99801) | `0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca` | HYPE, MockUSDC `0x6A57A748771f2d499E4B499B51075feB382218A2` | yes (relay-sponsored) | private | no CCTP; Relay/HyperEVM routes later |
| Stellar testnet | `CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5` | XLM, USDC (7dp) | yes | private | CCTP in from Sei; out to Base private |
| BNB Chain testnet (97) | `0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca` | tBNB, MockUSDC `0x6A57A748771f2d499E4B499B51075feB382218A2` | yes (relay-sponsored) | private/public | no CCTP; solver-inventory private landing, honest trust |
| Celo Sepolia (11142220) | `0x4451f9364AC7CF3f4a1791b6C613F471A969AB45` (factory `0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca`, block 44304227) | CELO, **real testnet USDC** `0x01C5C0122039549AD1493B8220cABEdD739BC44E` (6dp, counted in unified total) | yes (relay-sponsored; MCP agent payments USDC-only) | private (solver inventory) | no CCTP route verified; solver inventory from Circle faucet; smoke-proven shield/ASP/unshield, record `deployments/celo-sepolia.json` |

Key contracts: Base `CctpShieldWrapper` **v2**
`0x0a69AAEe3E0eB235188A549D8bd73AF793433879` (source-domain allowlist
{Sei 16, Stellar 27} fixed at construction, **no setter**; supersedes v1
`0xF0873772…`). Elysium verifier `0x4451f936…`, PoseidonT3
`0x7E2364aF14A317EdCc107ECbC64C6BeD10A62614` (same CREATE2 address Sei/Base/
Elysium). Stellar pool roles are **immutable**
(`asp_poster = cctp_relayer = operator`); key separation needs a redeploy that
would orphan balances/links/archive. Elysium mainnet stablecoin is bridged
USDC (from HyperEVM native); testnet has none, hence MockUSDC. Batin holds
**USDC, never USDT** (locked decision, §9).

## 4. What works today (proven live on testnet, not simulated)

- **2026-12-16 (payment requests / merchant receive)**: v2 merchant
  requests (amount/purpose/reference/expiry, QR/link, payer chain choice
  Sei/Base/Elysium/BNB private balances, auto-claim into receiver private
  balance, withdraw after), guest `/request` (form -> passkey claim
  identity -> QR, no wallet first), payer-driven shop QR on Send-link
  result, request list/status in Receive + Activity, expiry refused by
  payer app, v1 still pays, no circuit change. Proof Base Sepolia 0.5 USDC
  tx `0x7afbfa2e87745585b5a942928d688cec7029550ae95d4603d71648f674bb3181`,
  receiver 0 -> 0.5 private, expired refused. Deposit copy: "your address,
  but private" (auto-shield already all chains). Thesis adopted §2.
  `docs/payment-requests.md`. Solver start script now BNB_RELAY/PRIVATE_BNB.

- **2026-12-16 (activity sync)**: cross-device passkey restore proven live
  by Godwin (laptop); Activity was empty there because the log was
  device-local. Now encrypted activity sync: log sealed with HKDF
  domain-separated seed-derived keys (lookup/write-auth/seal distinct),
  ciphertext-only at `/api/activity-sync/v1` in the private backup Blob
  store under `activity-sync/v1/`, union merge on unlock/restore + every
  append, dedupe kind+chain+hash, richer copy (bearer link URL) wins,
  200 entries / 192 KiB caps, best-effort offline. Server never sees seed
  or entries. Lock screen: "Restore a different wallet" escape in all
  shells, replace warning in RestoreFlow. Same batched deploy as BNB.

- **2026-12-16 (BNB Chain)**: fifth pool deployed BSC testnet 97, block
  148706406, after Godwin claimed 0.1 tBNB via Telegram bot. Pool
  `0x301e4ed9…` (same address as Elysium pool, different chain — archive
  mapping must disambiguate by chainId; BNB syncs without archive),
  MockUSDC `0x6A57A748…`, caps 1 BNB/500 MockUSDC deposit. Smoke proven
  real proofs: shield 1 → ASP approve (deposit 0) → unshield 0.4 fresh
  address → 0.6 private left. RPC is publicnode (official dataseed
  rejects wide eth_getLogs). Wired end to end: SDK deployment const,
  solver `bnb-relay` (`BNB_RELAY=1`) + `private-bnb` quote mode
  (`PRIVATE_BNB=1`, solver-inventory MockUSDC landing, fee 0, CCTP does
  not serve BNB, trust disclosed), web behind `NEXT_PUBLIC_BNB_ENABLED=1`
  (home MockUSDC row never in total, Add auto-shield tracker, Send/
  Withdraw/QR/Activity/claim choice incl. claim privately on BNB).
  Web/SDK/solver typecheck clean. Production deploy batched behind
  Vercel daily quota; env needed on deploy: `NEXT_PUBLIC_BNB_ENABLED=1`,
  solver runtime `BNB_RELAY=1` + `PRIVATE_BNB=1`, current solver tunnel.

- **2026-12-15 night (deposit tracker)**: process steps restored all chains (Add/chain detail/home banner), live substatus + failure/retry. Deployed batin.online.
- **Shield / private transfer / claim link / unshield**: Sei, Base, Stellar.
  Elysium pool deployed + smoke-proven (shield 1 MockUSDC → ASP approve →
  unshield 0.4, 0.6 private left, real Groth16 proofs).
- **Cross-chain public payout (solver)**: Sei note claimed into a per-quote
  one-time solver address; solver pays public USDC on Base Sepolia.
  Fee max(0.5%, 0.10 USDC). First live 5 → 4.90 USDC; Godwin's own-account
  claim 2026-12-15 payout tx
  `0xfbac299d87d4483b61695762379ea1f21b1965d503a175700964e1150967ff8d`.
- **Private Base claiming via CCTP**: unshield → CCTP burn with hook → Circle
  Forwarding → mint+shield atomically via wrapper. Receiver needs **no Base
  wallet**. Proven 3 → 2.94276 USDC private, fee 0.05717, ~15s forwarding.
- **Private Stellar claiming via CCTP**: Sei → Stellar pool fee 0 (0.5 USDC
  through app solver route); Stellar → Base private via wrapper v2 (0.5 USDC,
  fee 0, solver self-relayed `execute` — Circle Forwarding from Stellar
  unverified; attestation authorizes mint, caller cannot redirect).
- **Send from Base** (full origin): direct shield, private sends, Base-funded
  claim links. Base-link → Sei landing **not yet** (reverse CCTP pending).
  Elysium relay sponsors private sends behind `ELYSIUM_RELAY=1` (solver-only).
- **Send/claim on Stellar**: `s1` claim links, shield-into-Stellar Add UI,
  balance sync via event archive + RPC tail; never silently claim into Sei.
- **Passkey cloud backup**: seed sealed by passkey PRF (HKDF → AES-256-GCM),
  only encrypted blob uploaded, PRF-derived write token; file restore kept.
  `docs/passkey-cloud-backup.md`. Passkeys are hostname-bound; phone→laptop
  restore on one hostname still needs Godwin's confirmation.
- **Fast quotes**: private-Base quotes ~2–3s via preview proxy (was 51s;
  incremental chunked watcher scans + cached Circle fee + 90s proxy timeout).
  CCTP is keyless — no Circle account/API key speeds anything up.
- **Stellar event archive**: pool events archived with Poseidon root integrity
  (RPC retention ~7 days). `docs/stellar-event-archive.md`. Durable Blob store
  created but **unconnected**; hourly extend cron still to wire (deadline §11).
- **Safety UX**: claim screen stops safely when solver unreachable ("not been
  claimed yet, nothing has moved", Retry or explicit Sei claim); a USDC link is
  **never silently spent** into Sei. App strips link secret from address bar —
  reloading `/c` loses it; reopen the original link text to retry.

In flight at last update: **QR cash + recourse** (`feat/qr-cash-recourse`:
printable bearer QR notes, sent list, take-back until claimed) and **Elysium
app wiring** (balance card, shield/send/claim UI). Treat both as unproven
until their build reports + proof txs land; then update this file + CHANGELOG.

## 5. Architecture in one page

- Join-split notes, Poseidon Merkle tree depth 20, Groth16 proofs generated
  **on the user's device**. Same seed/keys/`batin1…` address across EVM and
  Stellar. Circuit: circom 2.1.9, 12,606 constraints, 11 public inputs;
  existing proofs verify natively on Soroban (no new circuit/setup for Stellar;
  `soroban-poseidon`, **never Poseidon2** for Batin hashes).
- **Claim links are bearer cash**: secret in URL fragment; payload binds chain,
  pool, token, amount. Anyone with the link can claim until a claim proof
  lands; sender reclaim vs claim races resolve by nullifier, first included
  wins. Warn users accordingly; never open a link on the wrong origin first.
- **ASP** approves deposits before spendable (pending deposits can
  ragequit-refund). **Relayer/sponsor** pays gas for private ops.
- **Solver** (`packages/solver`): signed quotes, per-quote one-time addresses
  (`invoiceKeys(seed, ref)`), inventory reserve/release, atomic JSON ledger,
  state machine `quoted → claim_seen → paying → paid/failed/expired`,
  idempotent payout, restart recovery, `needsReconciliation` parking,
  rate-limited quotes, demo confirm gated off by default. Modes: public payout,
  `private-base`/`private-stellar` CCTP routes, Base/Elysium/Stellar relays.
- **CCTP**: Sei domain 16, Base 6, Stellar 27, HyperEVM 19; **not Elysium**.
  USDC only. Standard transfer from Sei: no protocol fee; forwarding into Base
  ~$0.055; true claim cost ~$0.01–0.06 flat. Stellar USDC is 7dp vs 6dp
  elsewhere (conversion exact); Stellar mint must go through Circle
  `CctpForwarder` with real recipient in hook data — wrong encoding is
  **permanently unrecoverable**; use the spike builder safeguards.
- **Relay**: does **not** support Sei (verified live chains API). Later option
  for pool-to-pool routes between Relay-supported chains, delivering into
  shield wrappers so value lands **private** (Gloam's Relay bridge lands
  public — that's an edge). Relay solvers see amount/destination/timing.
- Web app: Next.js (`apps/web`), same-origin `/api/solver` proxy with
  allowlist, CSP `connect-src 'self'` + Sei RPC. Preview proxies
  events/relay/asp/sponsor/names to batin.online via `BATIN_API_ORIGIN`
  (preview-only env; unset in production).

## 6. Branches, previews, production state

- **Production**: https://batin.online (Vercel project `batin`), main at
  `e257fb3` lineage; live features = Sei pool + cross-chain **public** payout +
  passkey backup (PR #2 merge `c0ae310`). Private Base/Stellar claiming,
  send-from-Base, QR cash are **preview-only until Godwin approves production**.
  Rollback deployment + procedure: `~/workspace/projects/batin-crosschain-claim/preview/README.md`.
- **Previews** (Vercel project `batin-preview`): stellar-wiring alias
  https://batin-preview-git-feat-stellar-wiring-godwin-web3s-projects.vercel.app
  (commit `d3e524a`); private-base alias
  https://batin-preview-git-feat-private-base-claim-godwin-web3s-projects.vercel.app.
  Watchdog cron redeploys preview (and production solver env) on solver tunnel
  rotation (~35–40 min, 1–2 min safe gaps). Stable solver hosting is still owed.
- **Branches/worktrees** (verify before use; builds run in parallel):
  `feat/crosschain-claim-solver` (merged), `feat/private-base-claim`,
  `feat/stellar-wiring` (worktree `~/workspace/projects/batin-stellar-integrate`),
  `docs/audit-2026-12-15` (worktree `~/workspace/projects/batin-docs`; README/
  CHANGELOG/architecture/deployments fixed there — **needs merge** into
  stellar-wiring, then main when private claiming ships),
  `feat/qr-cash-recourse`, Elysium wiring branch (check name/state live).
  Main tree may be dirty with an in-flight build — **use a separate
  worktree/branch; never clobber another build's tree.**
- **CI**: GitHub Actions test job green (SDK/circuits/relayer/web/contracts);
  deploy job fails until Godwin adds `VERCEL_TOKEN` Actions secret; solver tests
  not in CI (GitHub App lacks workflows permission). Manual/watchdog deploys work.
- Solver inventory: public Base payout USDC low/ledger discrepancy
  (~0.55 actual vs 2.8 ledger at last check) — reconcile before others test;
  private routes need no inventory.

## 7. Trust and privacy limits (state plainly, never overclaim)

Full version: `docs/architecture.md`. Marketing must not contradict it.

- Solver/relayer/ASP are **Batin-operated in v1**; after claiming into a solver
  one-time address the receiver trusts the solver to complete the destination
  leg. Signed quotes are evidence, not a guarantee; no on-chain refund yet.
- Single-party trusted setup: operator could forge proofs. Testnet until
  ceremony + audit.
- Wrapper owner (solver wallet) can rescue stuck mints to itself; cannot change
  source allowlist. Stellar pool roles immutable (above).
- Passkey backup server stores only a sealed blob it cannot read; hostname-bound.
- Shield/unshield amounts + timing are public; commitments hide receiver, not
  amount. Cross-chain amount+timing can link sides. Solver/Circle see amount,
  destination, timing — not sender, not link secret. Testnet anonymity sets tiny.
- QR cash is a bearer instrument: first claim wins, treat printed notes like
  cash; small denominations + expiry + reclaim mitigate.

## 8. Secrets — locations by name only, never values

Never print, commit, paste into chat/web pages, or copy into the repo/Vercel.
Testnet-only keys; never send real funds to these wallets; never reuse on mainnet.

- Solver/dev wallet `0xd53802c416195560bdba2b63FfB91F657cDEC6ff` key + watcher
  seed: `~/workspace/projects/batin-crosschain-claim/solver-wallet.env` (0600).
- Live-run secrets: `…/batin-crosschain-claim/live-run/secrets.json` (0600).
- Tunnel HMAC: `…/test-link/hmac.env` (0600). Preview cron secret:
  `…/preview-cron-secret.env` (0600).
- Stellar ASP/relayer keys: `…/stellar-{asp,relayer}.env` (0600).
- Vercel env **names** only: `SOLVER_URL`, `NEXT_PUBLIC_SOLVER_URL`,
  `NEXT_PUBLIC_SOLVER_ENABLED`, `BATIN_API_ORIGIN` (preview), 
  `NEXT_PUBLIC_STELLAR_ENABLED`, `BATIN_STELLAR_ARCHIVE_STORE`,
  `BATIN_BACKUP_BLOB_TOKEN`, `BATIN_ARCHIVE_BLOB_TOKEN`, `CRON_SECRET`.
  No solver key/seed/HMAC in Vercel, ever.
- Godwin's logins live in Secure Vault / connected accounts — use approved
  flows, never ask him to paste keys/codes into chat.

## 9. Decisions locked (don't relitigate without Godwin)

- **USDC only**, no USDT. CCTP-backed solver-lite for Sei routes; Relay later
  pool-to-pool. **Near-zero fees** (proposed: free ≤$100, 0.1% capped $1 above,
  $5 min claim, spam guardrails).
- **Receiver-first**: receiver chooses chain/privacy/cash; no wallet required.
- Every chain is a **home** (shield/hold/send), not just a claim destination.
- Recourse + QR cash are headline wedges; build real use cases over ideation.
- Preview first; **no batin.online deploy without Godwin's explicit approval.**
- Public credit **GodwinXbt**. Quality over volume everywhere (see §12).

## 10. Hackathons, beta, mainnet gates

Nothing is registered/submitted in Godwin's name until he approves exact text.

- **BNB Chain Privacy Hackathon**: $65k+, 15 Dec 2026–15 Jan 2027 23:59 UTC,
  judging to 22 Jan. Tracks: five $10k (NEAR Intents — best prize/fit,
  cross-chain claiming is an intent; Zama; Shielded Labs×NoirWallet; AnomaPay;
  Nym), Flap/Four.meme $5k, Privacy Pools/Hinkal $2.5k (literal fit, small).
  Needs codebase + app site + X post + video. Deploy script ready in
  `~/workspace/projects/batin-bnb-hackathon/`; blocker 0 tBNB (faucet wants
  mainnet BNB). Godwin must: HackQuest account/register, claim tBNB, approve
  track/X post/submission. Report: `~/workspace/proactivity/bnb-privacy-hackathon-2026-12-15.md`.
- **Elysium Precompiles Hackathon**: $100k+ prizes, $500k+ builder benefits,
  ~2 weeks (deadline ~29 Dec assumed; exact dates/rules unconfirmed —
  registration link in X thread). Angle: **Batin Private Margin Desk** (private
  claim → Elysium pool → fresh trading address → EL1Read-gated HyperCore order
  via CoreWriter → profits re-shielded). Precompiles documented (EL1Read,
  CoreWriter; agent can trade, never withdraw) but **not yet activated** on
  testnet at expected addresses; probe contract deployed to catch activation.
  Report: `~/workspace/proactivity/elysium-hackathon-2026-12-15.md`.
- **Prezenti Frontier** (deadline **29 Dec 2026**): requires a Celo
  **mainnet** deployment plus ERC-8004 and Self Agent ID. The Celo Sepolia
  testnet pool/agent-payments wiring (2026-12-18) is preparation only and
  is **not eligible yet**; nothing registered or submitted.
- **Codegeist 2026** (Atlassian Forge, due 22 Dec 2026 21:00 WAT): top pick
  **Disclosure Desk** (bug-bounty inbox in Jira; stacks Rovo/MCP/Teamwork
  Graph/Marketplace bonuses; zero LLM cost) awaiting Godwin's choice.
  Report: `~/workspace/proactivity/codegeist-ideation-2026-12-15.md`.
- **Stellar SCF grant**: scan done, nothing submitted; decisions pending
  (testnet-complete/mainnet-gated framing, open-source, real name/KYC).
- **Private beta** (testnet, real users) after QR cash + Elysium wiring +
  stable solver hosting. **Mainnet gates**: audit, trusted-setup ceremony,
  ASP/relayer separation, Stellar rent keeper + durable archive, inventory/
  ledger reconciliation, legal/compliance, off-ramp partners (KYC at cash-out).

## 11. Deadlines and open items

- **Stellar event archive**: connect durable Blob store
  (`BATIN_STELLAR_ARCHIVE_BLOB_TOKEN`) + hourly extend cron well before
  **~2026-12-22** RPC retention expiry (seed covers to 2026-12-15).
- **Domain**: batin.online Namecheap contact verification due 2026-12-17 or
  suspension; Godwin believes he fixed it with Claude Code (2026-12-15) —
  site live, but registrar status not externally verifiable; confirmation
  email is the proof.
- Prezenti Frontier decision (due 29 Dec 2026; needs Celo mainnet +
  ERC-8004 + Self Agent ID — testnet prep only so far, no submission);
  Celo Sepolia deploy/smoke proof + real deployBlock (SDK placeholder 0).
- Codegeist decision/build (due 22 Dec); Elysium registration/deadline confirm;
  BNB tBNB claim + registration; `VERCEL_TOKEN` Actions secret (Godwin);
  solver inventory top-up/reconcile; stable solver host; passkey phone→laptop
  restore confirmation; Godwin's preview phone tests (private Base claim,
  send-from-Base, QR cash, Elysium).
- Pending Godwin decisions: Codegeist idea, SCF grant framing, differentiation
  wedge order, production deploy of private claiming, beta invite list/timing.

## 12. Working rules for any agent

1. **Testnet only.** No mainnet, no real funds, audit warnings stay in UI/docs.
2. **No production deploy/push/merge to main without Godwin's explicit approval**
   in chat. Preview first, proof txs, then ask.
3. **Stop before any final Submit/Send in his name** (applications, disclosures,
   hackathon entries, posts, emails): show exact text first. He said
   "Show me before submitting."
4. **Do setup/tests yourself** on your own computer; don't hand Godwin packages
   or steps. Collect sign-in codes via approved email flow, never ask him to
   paste keys/codes. When a step truly needs him, one plain sentence: where,
   what to tap.
5. **Verify before reporting**, especially good news. Check live chain/site/
   dashboard state; distinguish triaged vs duplicate, proven vs planned.
   Never invent facts, severity, status, addresses, or payout figures.
   Copy identifiers character-for-character from source.
6. **Explain plainly first**, then mechanism. Godwin writes short/direct
   (often voice notes); reply warm, brief, normal human sentences — no
   compressed bot shorthand. One concrete decision at a time; tappable options
   work. Progress updates during long builds — no two-hour silences.
7. **Document everything**: update this file, CHANGELOG, README, deployments,
   and relevant report after every build, with proof txs and honest limits.
8. **Quality over volume**: one proven thing beats several conditional ones.
   Kill weak ideas/findings yourself; check Marketplace/competitors before
   pitching; research first, ideate second.
9. Security research (separate thread): own accounts/sandbox/testnet only,
   solid findings only, PoCs inline never attachments, report format
   Title/Summary/Root cause/Proof/Severity/Fix, copy-ready message only when
   he asks to send it himself. Detail: `~/memory/topics/security-research.md`.
10. Don't disturb parallel builds: separate worktrees/branches, check git status
    first, report merge needs honestly.

## 13. Repo layout and where things live

| Path | What |
|---|---|
| `BATIN_CONTEXT.md` | this file — read first, update always |
| `README.md`, `CHANGELOG.md` | overview + build log (proof dates) |
| `spec/Spec-v2.1.md` | foundation spec (domain labels keep `sei-private-pay/v1/…`) |
| `docs/` | architecture/trust, passkey backup, Stellar event archive |
| `deployments/` | per-chain addresses + deploy/proof txs (JSON) |
| `apps/web/` | Next.js app (wallet, claim, solver proxy, backup/archive APIs) |
| `packages/sdk/` | TS SDK (keys, tree, witnesses, scanner, `BatinWallet`, Stellar wallet, solver client) |
| `packages/contracts/` | Foundry: `BatinPool.sol`, `CctpShieldWrapper.sol`, verifier |
| `packages/circuits/` | join-split circuit + single-party testnet setup |
| `packages/solver/` | cross-chain solver + relays (own README) |
| `packages/relayer/` | relayer/sponsor + ASP auto-approver |
| `packages/e2e/` | live testnet proof scripts |
| `packages/mcp/` | MCP package |
| `test-vectors/` | shared SDK↔Foundry vectors |

Outside repo (workspace): `~/workspace/projects/batin-crosschain-claim/`
(plan, solver prototype, live-run proof, preview/test-link ops),
`batin-stellar-spike/` (SPIKE/BUILD/PHASE2 reports, pool, sdk, route),
`batin-elysium-spike/` (SPIKE-REPORT, hackathon probe), `batin-bnb-hackathon/`
(deploy script), `~/workspace/proactivity/` (hackathon/frontier/ideation
reports, beta pack), `~/memory/topics/batin.md` (long-form memory),
`~/MEMORY.md` (curated facts). GitHub: `github.com/Godwin-web3/batin`;
portfolio godwinxbt.vercel.app; X @GodwinXbt.

## 14. Run the checks

Node ≥ 22.18, Foundry; clone `--recurse-submodules` for forge-std. Keys from
env files outside repo only.

```sh
cd packages/sdk && npm ci && npm test && npm run typecheck
cd ../solver && npm ci && npm test && npm run typecheck
cd ../circuits && npm ci && npm test
cd ../contracts && forge test
cd ../relayer && npm ci && npm test
```

Last full green (2026-12-15): SDK 90/90, solver 74/74, contracts forge 70/70,
web adapter+archive 6/6, typecheck clean, web build flag on/off. Live e2e:
`packages/e2e/scripts/` (smoke, private-base-claim, stellar-wiring, qr-cash).

## 15. Session update log (append, newest first)

- **2026-12-18 (web cleanup + copy pass)**: PR #7 merged and live (6838959): web tests in CI, one EVM chain factory in engine.ts, Screens split into components/app/screens/. stellar-adapter.test.ts is excluded from npm test (plain Node cannot resolve @batin/sdk). CI deploy job fails: VERCEL_TOKEN secret not set. Copy/clarity pass on branch design/serious-pass, awaiting Godwin's approval to merge.
- **2026-12-18 (Celo Sepolia pool + agent payments, deployed)**: Godwin
  approved processing repo code, claimed 20 USDC from the Circle faucet
  and 1 CELO from Google's faucet to the solver wallet. Pool
  `0x4451…B45` + ShieldVaultFactory `0x301e…34Ca` deployed at block
  44304227 (real testnet USDC `0x01C5…44E`, 6dp, counted in total, no
  MockUSDC; SDK/web deployBlock set). Smoke PASS
  (`packages/e2e/scripts/celo-smoke.ts`): shield 1 USDC tx `0x9ca2a934…`,
  ASP approve deposit 0 tx `0x05d63908…`, private balance 1, unshield 0.4
  tx `0x039d97ad…`, private left 0.6. Web six-chain wiring behind
  `NEXT_PUBLIC_CELO_ENABLED=1`; solver `CELO_RELAY=1` + `PRIVATE_CELO=1`
  (solver-inventory landing, no CCTP route to Celo verified, trust
  disclosed). MCP chain-selectable: `BATIN_CHAIN=sei` default or
  `celo-sepolia` (USDC only, SEI refused) with `BATIN_RELAY_URL` to the
  solver celo-relay; escrows/limits/invoices/ledger chain-bound.
  Prezenti Frontier due 29 Dec 2026 needs Celo mainnet + ERC-8004 + Self
  Agent ID; testnet is prep, not eligible, no submission.

- **2026-12-18 (withdraw balance strip fix)**: unified withdraw screenshots
  showed the balance strip as colliding inline text (icon over title,
  "balance2 notes…once40 USDC"). Root cause: craft flow kit classes
  (`balance-strip`/`bs-t`/`bs-v`, `flow-head`, `step-label`, `summary`/
  `sum-row`, `scan-frame`/`scan-reticle`/`scan-hint`, `addr-input`,
  `paste-alt`) had no CSS. Added proper styles in
  `apps/web/app/(wallet)/app.css`: one card row (mark | title+meta |
  amount right) all six chains, summary rows stack, scan frame styled.
  Full class audit: no other unstyled layout classes in the app.
- **2026-12-18 (stale-tab update notice)**: after unified withdraw shipped
  (`34cdd42`), Godwin's screenshots still showed old per-chain withdraw
  screens — his tab was open across the deploy, running the old bundle.
  Live bundle + main verified unified. Fix: baked commit vs `/api/status`
  check (open / tab return / 5 min) with a Refresh banner, never
  auto-reload mid-proof; SW shell v8.
- **2026-12-18 (permissionless relayer + escrow shield)**: Godwin chose no
  required operator. EscrowShield factories live on Sei/Base/Elysium/BNB/
  Celo testnets (record `deployments/escrow-shield.json`, doc
  `docs/permissionless-relayer-escrow.md`): shield address CREATE2-derived
  client-side from ownerPub+slot, anyone sweeps for capped fee (2%/1 USDC),
  note bound to receiver on-chain via Poseidon5; legacy operator
  vaults/EOAs keep forwarding, Stellar still operator-swept. Base proof
  with fresh non-Batin sweeper/relayer key (sweep `0xef5c6e02…`, relayed
  unshield `0x063b8054…`). Exact/deducted fee toggle in withdraw review;
  relayer fee proof-bound, open relayer in `packages/relayer`. ASP approval
  remains delay-only operator step; private-transfer fee notes need next
  circuit. Solver watcher sweeps escrows fee-0 as convenience only.
- **2026-12-18 (one withdraw design system)**: Godwin called the per-chain
  withdraw UI inconsistent slop. Now a single `WithdrawFlow` component for
  all six chains — same layout/steps/logos/amount/destination/fee/review/
  status/errors; chains differ only as config data (assets, fee model,
  address format, explorer, execute). First batch live as `18f0774`.
- **2026-12-18 (withdraw solid, all six chains)**: Godwin said withdraw
  was not solid. Audit found: Base/Elysium/BNB/Celo withdraw was a clone
  inline form inside balance cards (button hidden at zero balance, no
  review, no combine path, no scan), Stellar withdraw mode existed but was
  never passed (opened the full send form), sponsor/receipt waits could
  hang forever, solver tunnel dead again. Fix: one shared EVM withdraw
  form (`apps/web/components/app/Withdraw.tsx`), Sei review step +
  scan/paste, Stellar withdraw mode wired, cards navigate to the canonical
  screen, shared validation `lib/wallet/withdraw.ts` + tests, bounded
  relay/receipt waits with plain hash errors. Proof: Celo relay unshield
  0.1 USDC tx `0x761ccb16…bc5`, recipient 0 -> 0.1 verified. Sponsor gas
  floats checked: Base ~0.0023 ETH, Elysium ~0.00045 HYPE, BNB ~0.0039
  tBNB, Celo ~0.38 CELO — thin, top up before beta.
- **2026-12-18 (rotating shield addresses)**: Godwin approved optional
  rotation first + shared-anonymity design. Standing shield address stays
  for long-term senders (linkable warning in-app); fresh per-sender slots
  (label/expiry/expire, max 24 active) all five chains, watcher sweeps
  standing + every slot, expired/rotated keep forwarding. Solver
  `shieldAddress.ts` slots + tests; UI in Add/Receive shield cards.
  Shared pool design: `docs/shared-anonymity-pool.md` (design only).
- **2026-12-18 (private payroll + payslips)**: Godwin picked payroll first
  from the financial-privacy features plan. Payroll batch-pays from private
  Sei/Base Sepolia/Elysium MockUSDC/BNB MockUSDC balances (Stellar not
  wired, labelled in-app). Rows accept $handle (directory name confirmed
  in review), verified +phone (lookup only; registration stays OFF in
  production until SMS, per PR #4 hijack fix), batin1, or blank = claim
  link (no wallet first). Each paid line gets a payslip (employer, period,
  amount, chain, date, tx, ref) shared as /payslip#<encoded.checksum> —
  fragment only, never server-side, shows only that employee's pay.
  Amounts stay hidden on-chain; payslip is employer-issued record, not a
  cryptographic amount proof. Payroll logs to Activity with chain.

- **2026-12-16 evening (landing + in-app copy + docs truth pass)**: Godwin
  flagged landing/app/docs outdated. Landing now five chains with BNB logo,
  shield address headline, request connect-wallet, QR cash/recourse,
  passkey cloud backup, address validation, token-not-launched status;
  removed four-chain/no-QR/SEI-mock copy. Footer, onboarding, Records,
  Settings/about copy aligned. Docs site introduction/FAQ/quickstart/
  payment-requests/status rewritten to current truth; README,
  architecture, capability matrix and payment-requests docs updated
  (shield design/trust, validation, Activity backfill, Stellar archive
  paging + daily extend). No feature change.

- **2026-12-16 midday (deposit tracker persistence + shield address UI)**:
  Godwin sent 20 USDC to his Base deposit address; shield landed (deposit
  #6, tx cd552627…), tab switch killed approval, tracker vanished, private
  balance didn't reflect. Root: tracker state memory-only, no
  visibility-resume for chain deposits, public balance 0 after shield so
  nothing re-detected the PENDING pool deposit; solver/tunnel also dead.
  His 20 approved manually (tx 7ccd7ec3…), now private. Fixes: tracker
  persisted localStorage + restored on mount, visibility/focus/pageshow
  resume tick, pending-deposit recovery scan by depositor (Base/Elysium/
  BNB) finishing ASP approval by deposit id alone (solver reads
  commitments from DepositPending event, verifies state before claiming
  alreadyApproved), approval status visible home banner + Add card until
  Private, steps layout fixed (detail no longer squeezes label).
  Shield address now PRIMARY in Add/Receive deposit cards on
  Base/Elysium/BNB (copy button, plain-send from exchange/wallet,
  auto-shields receiver offline, >=0.5, wrong network/token warning);
  old public deposit address secondary fallback in details. It was
  backend-only before — Godwin correctly reported it invisible.
  Proof: packages/e2e/scripts/tracker-recovery.ts PASS on BNB testnet —
  shield 0.6, approval skipped (tab kill), public 0, fresh instance scan
  found deposit #8, id-only approve tx 0c1bc3b1…, private balance 0.6.
  WalletConnect still deferred (Godwin: one of the last things).

- **2026-12-15 night (speed sweep)**: Receiver stuck minutes claiming;
  whole app slow. Root: affine BabyJub mul ~65ms (inversion per add) +
  full re-decrypt every sync + claim scanning notes it didn't need +
  Base fresh sync ~330 log ranges + prover artifacts downloaded in-flow.
  Fixes: extended-coordinate mul/add (~2.4ms, cross-checked vs @zk-kit),
  in-memory decrypt memo (repeat scan 3.6s -> 0.4ms at 80 leaves; cold
  7.0s -> 0.68s), claim/solver-claim find = leaves only (0 decrypts),
  chunked async scan with progress, Base/Elysium verified event archives
  (`/api/events/v1?pool=base|elysium`, server-seeded), warmProver idle on
  wallet open, sponsor checks parallel with sync. No privacy change;
  view-tag design for mainnet in docs/scan-speed.md.

- **2026-12-15 night (UI Phase 0+1 unified home)**: Godwin approved audit plan
  Phase 0+1. Unified private balance hero (Sei+Base+Stellar USDC; Elysium
  MockUSDC separate, never summed), asset rows by chain with unavailable
  state instead of silent vanish, chain detail pages (deposit address +
  Add/Send/Receive/Withdraw routed per chain), actions above fold, Send/
  Withdraw open on richest chain (no Sei reset), global sync incl. Elysium,
  Withdraw chain seg routing to per-chain forms, sidebar QR cash, "private
  balance" terminology sweep, landing mock multi-chain. Phase 2-4 remain:
  Base/Elysium deposit auto-shield, unified Activity/take-back + QR chain
  picker, secondary surfaces. Audit: workspace/proactivity/batin-ui-audit-2026-12-15.md.

- **2026-12-15 night (ASP approval outage, deposit #12)**: Godwin's 20 USDC
  Sei deposit stuck pending, approval "reverted", refund looped via
  auto-shield. Root cause: ASP poster gas float exhausted (0.032 SEI;
  approve ~839k gas, ~0.046 SEI upfront at 55 gwei), viem surfaced generic
  revert, route cached the failure 60s. Key matched pool poster. Topped up
  via sponsor drip 0x74bf6be4; re-shielded deposit #13 approved in 2.2s
  (0xef86a82d). Fixes: server auto-tops poster from relayer (<0.15 -> 0.3
  SEI) before approve, plain AspOutOfGas/AspKeyMismatch errors, failures
  never cached, refund suppresses auto-shield for that amount until explicit
  re-shield, home/chain row show "USDC arriving" pending balance.
- **2026-12-15 night (UI Phase 2 deposit auto-shield)**: seed-derived deposit
  addresses + public balances + auto-shield on Sei/Base/Elysium/Stellar.
  Shared DepositCard in Add, chain detail, Receive tabs, Settings; home rows
  badge public deposits. Base/Elysium entry account shields itself; solver
  relay `POST /{base,elysium}-relay/gas` drips 0.001 native when deposit
  holds >=0.5 USDC (1/address/day). Stellar USDC auto-shields; XLM shown
  public, manual only (reserve). Proof Elysium: fresh entry 0 HYPE, 0.6
  MockUSDC public -> drip 0x6e164887 -> shield 0x83f5d41d -> approve
  0x33667ef9 -> private 0.6, public 0. Solver tests 79/79.
- **2026-12-15 night (deposit readiness + multi-chain UI)**: Stellar Add auto-creates deposit account (friendbot testnet) + USDC trustline on open, address only shown fundable when ready, retry on failure. Home/landing/chrome copy multi-chain (Sei/Base/Stellar/Elysium), Sei card labeled private Sei balance. Fresh-account proof trustline tx aee393f2. Mainnet: sponsor must create account+trustline.
- **2026-12-15 night (UI Phase 3+4)**: unified Activity + take-back all chains, QR cash chain picker, Send source suggestion, bottom tab bar, chain marks, honest Sei-only labels. Deployed batin.online.
- **2026-12-15 night (QR chain selector)**: picker was small segmented
  control, silent Sei default, no balances; Godwin reported QR cash never
  asks chain. Now explicit step-1 balance rows per chain, selected check,
  disabled-with-reason unfunded chains, preselect highest spendable real
  USDC visibly. Deployed batin.online.
- **2026-12-15 night (passkey restore fix)**: Godwin's restore silently failed
  for all 3 passkeys. Root asymmetry: `addPasskeyHere` sealed locally but never
  uploaded cloud backup (new-wallet creation did); error text also unstyled
  (`.field .err` selector vs `class="field err"`). Fixed: add-passkey uploads
  backup + records on/failed, restore shows step status + bordered error
  banner with distinct no-backup/PRF/decrypt messages, backup fetch/upload
  retry once on dropped connection. Prod store PUT/GET/DELETE synthetic probe
  verified. Godwin must unlock once + Settings → Turn on passkey backup (or
  re-add passkey) so a backup exists, then restore works.

- **2026-12-15 night**: Godwin approved merge to main + deploy batin.online.
  Elysium wiring (incl. QR cash) + docs consolidated to `main`, deployed to
  production. Testnet only. Lean mode: one build at a time.

- **2026-12-15 evening**: This context file created at Godwin's request (one
  file so any AI can pick up the work). Docs audit fixed stale Sei-only README
  on `docs/audit-2026-12-15`. QR cash + recourse and Elysium app wiring in
  flight. BNB + Elysium hackathon prep done, nothing registered. Frontier
  direction set (recourse/ajo/QR cash). Stellar wired + wrapper v2 proven;
  archive durability + Dec 22 deadline open.
- **2026-12-15 day**: Multi-chain day — solver public payout to production,
  passkey backup, private Base claiming (CCTP), send-from-Base, Elysium pool,
  Stellar pool + wiring, quote speed fix. See CHANGELOG for proof detail.

- **2026-12-15 night**: Visual polish — real official chain logos replace
  letter badges everywhere; asset rows token logo + chain badge.

- **2026-12-15 night**: Home asset list USDC-only — native SEI/XLM rows removed, secondary lines in chain detail.
- **2026-12-15 night**: Activity logos — token+chain marks on every Activity item/filter/empty state.
- **2026-12-15 night**: Activity responsive fit fixed (chips scroll, no
  horizontal overflow 360–430px). BNB prep landed on feat/bnb-chain: SDK
  BNB_TESTNET, flag off, logo, deploy script proven on local anvil 97.
  Pool deploy blocked on tBNB (dev wallet 0; official/QuickNode need
  mainnet balance, Chainstack API key+ETH, no-login faucets captcha-gated,
  Telegram @bnbchain_official_bot up to 0.3/day). Next: fund, deploy,
  smoke, wire like Elysium.

- 2026-12-16 UI audit fix: QR cash Give/Receive tabs (scan/paste claim), Sei-only copy killed (title/landing/status), home de-duplicated. Sync root cause: Elysium+BNB pools share one address — event cache/archive were pool-keyed and mixed logs; now chain-scoped, BNB archive added (chunk 9000, RPC cap 10k), Stellar archive daily cron added. Solver supervisor restarted after tunnel death; watchdog stays OFF per Godwin, redeploy manually on rotation.

- 2026-12-16 shield-all-chains + address validation: Sei shield = operator
  EOA derived from solver seed (no factory; float 0.0402 SEI consolidated,
  faucet refill needed), Stellar shield = operator account + trustline,
  watcher shields + ASP-approves receiver-offline. Shield primary on all
  five chains, fallback secondary, loading/error/retry never silent.
  Strict address validation (EIP-55 + StrKey checksum, cross-format Duke
  case blocked plain) in apps/web/lib/wallet/address.ts + tests, wired
  UI/engine/solver. Tunnel rotations still need manual redeploy
  (watchdog off per Godwin); solver supervisor keeps solver+tunnel alive.

- 2026-12-16 next-level: POS /pos, checkout /checkout+SDK embed+webhook API, phone identity /phone hashed directory testnet OTP (SMS mainnet), agent escrow MCP pay-on-proof server-enforced. Ajo parked not scalable. Cash-out design only.

## 2026-12-16 — Handle, checkout paid detection, merchant dashboard

- $handle directory (`/handle`, `/api/handle/v1`): claim a handle linked to
  passkey wallet, payer sees display name and confirms before paying,
  reserved names blocked, first claim wins, claim secret for updates.
  No SMS spend.
- Checkout paid detection: solver records shield-sweep receipts
  (`/shield-receipts`); checkout session with receiver+amount flips to
  paid from on-chain shield deposit alone, webhook fires with tx proof.
  mark_paid remains authenticated fallback.
- Merchant dashboard (`/merchant`): today sales, pending vs paid,
  POS/checkout/request payments one list, copyable receipts, staff view
  hides totals; balance never shown.
- Limits: testnet unaudited, operator sweep trust, detection covers
  shield-address sweeps (private Batin-to-Batin checkout payments still
  matched receiver-side), tunnel rotates manual redeploy.

- 2026-12-16 five-tab consolidation: Home/Pay/Receive/Activity/More everywhere, activity off Home, one Pay flow ($handle/phone/@name/address/link/scan), Receive QR-first with shield addresses Advanced, Business+identity+cash notes under More. All features/deep links preserved.
- 2026-12-16 navigation wiring: POS/checkout/phone/handle/merchant are
  in-app views in wallet shell (sidebar+tabbar), Receive opens in-app,
  back+breadcrumb to Receive, deep links open shell at view. Request/claim
  standalone guest entry audited, exits present.
- 2026-12-18 phone number hijack fixed on branch fix/phone-number-hijack (merged to main via PR #4 as a83e7a2 and live on batin.online). Registration off until SMS; directory now v2, old entries ignored.
