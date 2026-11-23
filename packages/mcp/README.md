# batin-mcp

> **Testnet only. Not audited. Do not use with real funds.** Sei Atlantic-2 (chain 1328).

An MCP server that lets AI agents pay privately from a [Batin](https://batin.vercel.app) hidden balance. Each agent gets its own key with its own limits. Payments are private transfers in the shared Batin pool: amounts, senders and recipients stay hidden on-chain.

```sh
npx batin-mcp --help
```

## How the limits work, honestly

Each agent gets a random key. The server stores only a hash of it, with that agent's rules:

- the most it may pay at once, per asset
- the most it may pay per UTC day, per asset
- the `batin1` addresses it may pay
- the hosts it may pay through `batin_paid_fetch`
- whether it may create claim links
- an expiry date, and revocation that takes effect on the next call

The server checks every rule **before** it proves or sends anything, and reserves the amount so two calls can't both squeeze under a limit.

This is **server-side enforcement**, not a limit inside the zero-knowledge proof. It binds an agent that can reach the money only through this server. In HTTP mode the agents never hold the wallet seed, so that is a real boundary. In stdio mode the server runs on the agent's machine, next to the seed. There the limits keep an agent's tool calls in bounds, but they don't stop code that can read the seed from the environment.

## Set up

```sh
# a new wallet, saved as an encrypted backup (or use a backup from the Batin app)
BATIN_PASSPHRASE='a long passphrase' npx batin-mcp seed new --backup ./batin-backup.json

# one key per agent
npx batin-mcp agent add --name research --usdc-per 0.05 --usdc-daily 1 --host api.example.com --days 30
npx batin-mcp agent add --name payouts --usdc-per 20 --usdc-daily 100 --to batin1... --to batin1...
npx batin-mcp agent list
npx batin-mcp agent revoke research
```

Fund the wallet from the Batin app (send to its `batin1` address), or pay it a claim link.

### HTTP: one server, many agents

```sh
BATIN_BACKUP_FILE=./batin-backup.json BATIN_PASSPHRASE='…' npx batin-mcp http --port 8787
```

Each agent connects to `http://127.0.0.1:8787/mcp` with `Authorization: Bearer <its key>`.

### stdio: one agent

```sh
claude mcp add batin --env BATIN_AGENT_KEY=bak_… --env BATIN_BACKUP_FILE=/path/batin-backup.json --env BATIN_PASSPHRASE='…' -- npx -y batin-mcp
```

## Tools

| Tool | Does |
|---|---|
| `batin_balance` | Hidden balance and receiving address |
| `batin_spending` | This agent's limits, today's spend, recent payments |
| `batin_pay` | Private payment to an allowlisted `batin1` address |
| `batin_create_link` | Fund a one-time claim link (if the agent may) |
| `batin_request` | A payment request or invoice link to this wallet. Moves no money |
| `batin_paid_fetch` | Fetch a URL; if it answers 402 with a Batin payment requirement, pay within the rules and fetch again |

## Pay per call (x402 style)

`batin_paid_fetch` speaks the `batin-link` scheme: the server answers `402` with what it wants, the agent funds a one-time claim link and retries with it in the `X-PAYMENT` header, and the server claims the link before it answers. The seller learns the price and nothing about who paid. It still sees the request itself and the IP address it came from. Demo: `https://batin.vercel.app/api/x402/v1/quote`.

## Payroll from a server

```sh
npx batin-mcp payroll --csv team.csv --asset USDC --dry-run
npx batin-mcp payroll --csv team.csv --asset USDC        # e.g. from cron on the 1st
```

`team.csv` has `name,address,amount` rows. Each person gets their own private payment. A results file records every transaction, and a rerun on the same day skips the rows that were already paid. Payroll uses the operator's wallet directly, not an agent key.

## Invoices and webhooks

```sh
npx batin-mcp invoice new --ref INV-0042 --asset USDC --amount 25 --due 2026-12-01
BATIN_WEBHOOK_SECRET=… npx batin-mcp watch --webhook https://your.app/hooks/batin
npx batin-mcp invoice sweep
```

Each invoice gets its own receiving address, derived from your seed. A payment that arrives there settles that invoice, so the watcher can tell which one was paid. It POSTs `invoice.paid` and `payment.received` events signed with `batin-signature: t=<unix>,v1=<HMAC-SHA256(secret, "t.body")>`; check them with `verifySignature` from this package. The watcher runs where your seed is. Batin's servers can't see your payments, so they can't send these for you.

## Files

`BATIN_MCP_HOME` (default `~/.batin-mcp`, mode 700): `agents.json` (key hashes, rules, spend ledger), `invoices.json`, `events.json` (public pool events), `circuit/` (proving files, checked against fixed SHA-256 hashes).

## Licence

Apache-2.0. It depends on `snarkjs`, which is GPL-3.0, for proving.
