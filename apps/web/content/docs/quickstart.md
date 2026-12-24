---
title: Get started on your phone
group: Start
order: 2
description: Make a wallet with a passkey, receive USDC privately, pay by link or request, withdraw. Old EVM shield addresses are paused; new ones are live on all seven chains.
---

Send normal. Receive private. Claim anywhere. Everything below works in a phone browser. On Android use Chrome; on iPhone use Safari (iOS 18 or later for passkey unlock). Batin runs on seven testnets: Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood. Testnet funds have no value. Sei, Base, Stellar and Celo use testnet USDC; Elysium and BNB use MockUSDC; Robinhood uses MockUSDG, a test token. Native tokens such as SEI are gas only, not a balance. Batin is unaudited — do not use real funds.

## 1. Make a wallet

Open [the app](/app), tap **Start**, and confirm with Face ID, your fingerprint or your screen lock. There is no seed phrase to write down and nothing to install.

Behind the tap, the app makes a random seed on the phone and seals it with your passkey. Passkey cloud backup is turned on so the wallet can restore on another device; only an encrypted blob is uploaded. If your browser or passkey provider cannot support this, the app says so and asks for a passphrase instead. Batin cannot reset it.

## 2. Receive money privately

> **Old EVM shield addresses are paused; new ones are live on all seven chains.** The old escrow shield addresses (Sei, Base, Elysium, BNB, Celo — standing, fresh, and rotated alike) have a flaw that can drain part of a payment before it becomes private, so Batin no longer shows or shares them. Do not send to an old shield address you saved or shared earlier, and tell anyone who has one to stop using it. Rotating to another old address does not fix it. Use the backup address shown in the app (Batin open), a payment request, or your `batin1` address share the new shield address shown in the app instead. Stellar's shield address is an operator-swept account, not an escrow, and is unaffected.

Open **Add** or **Receive**, pick a chain, and copy the address shown there. On EVM chains that is your **backup address** for now: anyone can send normal USDC to it from a public wallet or faucet, and it shields into your private balance while the app is open. On Stellar, the shield address still shields automatically, even while your app is closed. A payment request link or QR also works on every chain and needs no address copying.

- Send only the named token on the named network. A wrong token or network will not shield and may be stuck.
- The arrival amount is public. After shielding (and approval on Stellar — every EVM testnet shields instantly with no approval service), your balance and payments are private.
- Never paste an old EVM shield address into an exchange withdrawal or faucet, even if you saved it before the pause.

You see the deposit move through **received**, **moving to your private balance**, then **private**, in the app and in **Activity**. Deposits that finish while you are away are backfilled into Activity on your next sync.

## 3. Save a backup

Keep both backups: passkey cloud backup for restoring on another device, and the encrypted backup file with its passphrase as a fallback. Until a backup exists, the wallet lives only in this browser.

## 4. Pay

In **Send**:

- **As a link** makes a claim link that holds the money. Share it in any chat. The receiver chooses which chain it lands on, privately or to a public address, and you can take it back until it is claimed.
- **To an address** pays a `batin1…` address privately. The recipient sees it next time their app syncs.
- **QR cash** makes a printable bearer note. Whoever holds it can claim it, first claim wins, and you can take it back until claimed.

In **Receive**, a **payment request** asks someone to pay you an exact amount. A Batin user pays privately; a non-user connects their normal wallet and pays public USDC that shields straight to you.

Wrong-format addresses are blocked before anything sends, with a plain explanation.

## 5. Withdraw

In **Withdraw**, pick the chain, enter an external wallet address and an amount. The withdrawal is public, so use a fresh address and a round amount, and leave time after your deposit.

## For a business

The same wallet covers private payroll with payslips, a point-of-sale till on your phone, and hosted checkout for a shop or app. See [Payroll](/docs/payroll) and [Checkout, POS, phone, agents](/docs/checkout).

## If you lose the phone

Open the app on the new device and restore with your passkey backup, or from your backup file with your passphrase. The app rescans the pools and rebuilds your balances and Activity. Once you are in, set up a passkey on the new phone so unlock is one tap.

## Start fresh on a device with a locked wallet

If the locked wallet on this device is not the one you want — a throwaway test wallet, for example — tap **Create new wallet / Erase this device wallet** on the locked screen, read the warning, type **ERASE**, and confirm. You return to onboarding and can create a new wallet. Back up first if the locked wallet matters: without a passkey backup or a backup file and its passphrase, erasing makes its money unrecoverable. Erasing clears only Batin's data in this browser; your passkey, passkey cloud backup and saved backup file are not deleted, and no money moves on-chain.
