---
title: Get started on your phone
group: Start
order: 2
description: One tap to make a wallet, send testnet SEI or USDC to its address, back it up, pay by link, withdraw.
---

Everything below works in a phone browser. There are no QR codes and no desktop steps. On Android use Chrome; on iPhone use Safari (iOS 18 or later for passkey unlock).

## 1. Make a wallet

Open [the app](/app), tap **Start**, and confirm with Face ID, your fingerprint or your screen lock. That's it: there's no seed phrase to write down and nothing to install.

Behind the tap, the app makes a random seed on the phone and seals it with a key derived from your passkey's PRF secret (a WebAuthn extension). The seed never comes from the passkey, and it never leaves the phone. Some browsers make the passkey first and need **one more tap** to hand over the secret.

If your browser or passkey provider can't give that secret, the app says so and asks for a **passphrase** instead (at least 12 characters). Batin can't reset it.

You can add the app to your home screen from the browser menu. It runs full-screen and works like an installed app.

## 2. Add money

Every wallet comes with **its own Sei address**: an ordinary `0x` address derived from the same seed. The home screen shows it with **Copy** and **Share**. Send testnet SEI or USDC to it from anywhere: a faucet ([Sei](https://testnet.dashboard.sei.io/faucet), or [Circle](https://faucet.circle.com) for USDC on Sei testnet), an exchange's testnet, or a friend.

While the app is open, it notices the money and moves it into your hidden balance by itself. You see three states: **received**, **moving to your private balance** (the phone proves the deposit, sends it and asks the testnet approval service to admit it), then **private**.

- **SEI pays its own gas.** About 0.05 SEI of what you send covers the deposit, and 0.01 SEI stays behind so a refund can always pay for itself. Below about 0.11 SEI the app waits for more instead of spending most of it on gas.
- **USDC alone gets sponsored gas.** If the address has USDC (0.5 or more) but no SEI, the testnet sponsor sends just enough SEI for one approval and one deposit. If the sponsor is out of SEI or you already used today's, the app says so; send a little SEI and the USDC moves on its own.
- **Waiting for approval.** If the approval service is slow, the deposit is in the pool but *pending*: you can't spend it yet, a daily sweep approves it, and you can refund it at any time from **Activity**.

You can turn automatic deposits off in **Settings**, deposit a set amount by hand from **Add**, or use a wallet app with a built-in browser (for example MetaMask Mobile): open Batin inside it and choose **A wallet app**.

## 3. Save a backup

After your first deposit the app asks you to save a backup. Choose a backup passphrase, then save the encrypted file through the share sheet to iCloud Drive, Google Drive or Files. You can dismiss the reminder; it comes back until a backup is saved. Until then, the wallet lives only in this browser.

## 4. Pay

In **Send**:

- **As a link** makes a link that holds the money. Share it through the share sheet. The recipient opens it, makes a wallet if they don't have one, and the claim happens automatically.
- **To an address** pays a `batin1…` address privately. The recipient sees it next time their app syncs.
- **A request**, from **Receive**, asks someone to pay you. Share the link. Nothing moves until they confirm, and holding the link does not let them spend your money.

Both are submitted by the testnet sponsor, so they cost you nothing.

## 5. Withdraw

In **Withdraw**, enter a Sei `0x` address and an amount. The withdrawal is public, so use a fresh address and a round amount, and leave time after your deposit. The relayer fee (0.01 SEI or 0.05 USDC) is taken from your hidden balance.

## If you lose the phone

On a new phone, open the app, tap **I have a backup file**, pick the file and enter your backup passphrase. The app rescans the pool and rebuilds your balance, including links you sent that nobody claimed. Your Sei address comes back too.

The new phone usually doesn't have the passkey the backup was sealed with. The app leads with the passphrase, and if you try the old passkey and it isn't there, it says so plainly. Once you're in, tap **Set up a passkey on this phone** and every unlock after that is one tap.
