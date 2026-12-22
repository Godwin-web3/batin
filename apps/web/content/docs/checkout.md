---
title: Checkout, POS, phone, agents
group: Build
order: 55
description: Merchant POS, hosted checkout SDK, phone-number payments, agent escrow.
---

# Checkout, POS, phone identity, agent escrow (2026-12-16)

Testnet only, unaudited. No ajo/esusu: these are scalable global wedges, Africa-first proof.

## Merchant POS — /pos
Phone till: keypad amount → payment QR → paid confirmation on sync (ask matching).
Customer pays normal USDC from any wallet (connect or manual shield) or privately
from Batin; lands in merchant private balance, receiver offline.

## Hosted checkout + SDK embed — /checkout
Apps/shops link `https://batin.online/checkout?amount=2.5&name=Shop&reference=INV-1&success=https://…`
or embed the Pay privately button (`checkoutEmbedSnippet` in @batin/sdk,
`checkoutUrl` builder). Receiver passkey-creates claim identity if needed.
Session API `POST /api/checkout/v1` actions: `create` {amount,assetId,reference,webhookUrl} (`assetId` 2 USDC default, 3 USDG, 4 cNGN; amount is in that asset)
→ {id,checkoutUrl,webhookSecret}; `status` {id,secret}; `mark_paid` {id,secret} fires
HMAC-signed webhook (`x-batin-signature` = HMAC-SHA256 with key
sha256hex(webhookSecret), over the raw payload). Paid-detection webhooks
carry the same signature, and one shield receipt can pay for only one
session.
Honest v1: paid confirmation is receiver ask-matching; merchant/server marks
paid with secret. On-chain payment detection webhook is next.

## Phone-number identity — /phone
Register number → batin address after OTP. Number hashed (domain-separated
sha256), never on-chain, never in link; directory stores hash→address only,
lookup rate-limited. Payer enters number, gets payment link, pays privately.
Testnet OTP shown on screen (no SMS provider yet); mainnet must send SMS and
never return code. Operator knows mapping at registration; blinded lookup is
mainnet hardening. Enumeration risk mitigated by rate limits, not eliminated.

## Agent payments — MCP
Existing budgeted agent keys: per-payment + daily limits, recipient/host
allowlists, expiry/revoke, ledger. New escrow pay-on-proof tools:
`batin_escrow_create` (reserve under limits, agreed sha256 deliverable hash),
`batin_escrow_release` (pays only on matching deliverable), `batin_escrow_list`.
Honest v1: server-enforced reservation, funds stay in wallet until release;
not an on-chain escrow contract.

## Fees fund the gas

Receiving is free: private sends and claims are fee 0, exact amount, no gas
needed, first claim sponsored in the beta. The sponsor's gas is funded at
the edges — withdrawal/cash-out network fees, checkout fees and cross-chain
fees — under a daily sponsor budget and rate limits on the free paths.

## Local cash-out — design only, not live
Private USDC → unshield to licensed off-ramp partner (Yellow Card/Kotani/
MoneyGram class) → bank/mobile money. Partner KYCs receiver for larger
amounts; sender/history stay hidden, cash-out edge visible. No partner signed,
no fake live claim. MoonPay/Swapped are buy-side only for Nigeria.

## 2026-12-16 — Handle, checkout paid detection, merchant dashboard

- $handle directory (`/handle`, `/api/handle/v1`): claim a handle linked to
  passkey wallet, payer sees display name and confirms before paying,
  reserved names blocked, first claim wins, claim secret for updates.
  No SMS spend.
- Checkout paid detection: solver records shield-sweep receipts
  (`/shield-receipts`); checkout session with receiver+amount flips to
  paid from on-chain shield deposit alone, webhook fires with tx proof.
  Receipts and sessions both carry `assetId` and must match exactly: a
  cNGN sweep never satisfies a USDC checkout (legacy receipts/sessions
  without `assetId` are USDC). Merchant request links: v2/v3 are USDC,
  v4 carries a non-USDC asset field; solver quotes sign `assetId`.
  mark_paid remains authenticated fallback.
- Merchant dashboard (`/merchant`): today sales, pending vs paid,
  POS/checkout/request payments one list, copyable receipts, staff view
  hides totals; balance never shown.
- Limits: testnet unaudited, operator sweep trust, detection covers
  shield-address sweeps (private Batin-to-Batin checkout payments still
  matched receiver-side), tunnel rotates manual redeploy.
