---
title: Get started on your phone
group: Start
order: 2
description: Make a wallet with a passkey, receive USDC privately through your shield address, pay by link or request, withdraw.
---

Send normal. Receive private. Claim anywhere. Everything below works in a phone browser. On Android use Chrome; on iPhone use Safari (iOS 18 or later for passkey unlock). Batin runs on six testnets: Sei, Base, Stellar, Elysium, BNB and Celo. Testnet funds have no value. Sei, Base, Stellar and Celo use testnet USDC; Elysium and BNB use MockUSDC. Batin is unaudited — do not use real funds.

## 1. Make a wallet

Open [the app](/app), tap **Start**, and confirm with Face ID, your fingerprint or your screen lock. There is no seed phrase to write down and nothing to install.

Behind the tap, the app makes a random seed on the phone and seals it with your passkey. Passkey cloud backup is turned on so the wallet can restore on another device; only an encrypted blob is uploaded. If your browser or passkey provider cannot support this, the app says so and asks for a passphrase instead. Batin cannot reset it.

## 2. Receive money privately: your shield address

Open **Add**, pick a chain, and copy your **shield address**. Share it like any address, or paste it into an exchange withdrawal or a faucet. Anyone can send normal USDC to it from a public wallet — no Batin account, no wallet connection — and it shields into your private balance automatically, even while your app is closed.

- Send only the named token on the named network. A wrong token or network will not shield and may be stuck.
- The arrival amount is public. After shielding and approval, your balance and payments are private.
- A fallback public deposit address is shown below the shield address. Money sent there shields while the app is open. The shield address is the one to share.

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
