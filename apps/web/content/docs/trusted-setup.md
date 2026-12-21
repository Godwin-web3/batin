---
title: Trusted setup
group: Security
order: 22
description: Why Groth16 needs a setup, and why the testnet one is not trustworthy.
---

Groth16 proofs are small (three curve points) and cheap to verify on-chain, about 34k gas per pairing on Sei. The price is a **trusted setup**: a ceremony that produces the proving and verifying keys. If every participant's secret randomness were known, anyone holding it could make proofs of false statements, for example spending notes that don't exist.

## The testnet setup

- Phase 1: a local 2^15 Powers of Tau, one contribution plus a fixed public beacon.
- Phase 2: one contribution plus a fixed public beacon, with entropy from `/dev/urandom` that was never stored or printed.
- Reproducible with `packages/circuits/setup/run-setup.sh`; transcript and hashes are in `packages/circuits/setup/TRANSCRIPT.md`.
- `snarkjs powersoftau verify` and `zkey verify` both pass.

**The single operator of this setup could forge proofs.** That's acceptable for test funds and nothing else.

## Before mainnet

1. Phase 1 from the Perpetual Powers of Tau, hash-checked.
2. A public Phase 2 with at least ten independent contributors, each verified.
3. A final beacon from a drand round committed in advance.
4. A published transcript and a verifier generated from the final key.

The full runbook is `docs/trusted-setup-ceremony-plan.md` in the repo. It is
a plan only: no ceremony has run, and no contributor list or beacon round
has been chosen yet.

The verifier is immutable, so a new ceremony means a new pool. Funds don't migrate automatically.

## Artifacts served by this site

The app downloads the circuit's `wasm` (3.2 MB) and proving key (14.8 MB) on first use, checks each against a SHA-256 hash compiled into the app, and caches them on the device. Those are the **17 Nov** keys for the live pool. The hashes are listed on [Contracts](/docs/contracts). A smaller key was built on 27 Nov after dropping `aspRoot`. It is not on this site. Serving it against the current pool would make every proof fail.
