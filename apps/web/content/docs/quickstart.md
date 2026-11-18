---
title: Get started on your phone
group: Start
order: 2
description: Make a wallet, fund it with testnet SEI, deposit, pay by link, withdraw.
---

Everything below works in a phone browser. There are no QR codes and no desktop steps. On Android use Chrome; on iPhone use Safari (iOS 18 or later for passkey unlock).

## 1. Make a wallet

Open [the app](/app) and tap **Create a wallet**.

1. **Choose a backup passphrase** of at least 12 characters. It seals your backup file and is the fallback unlock. Batin can't reset it.
2. **Use a passkey** if your browser offers one. Batin asks the passkey for a PRF secret and uses it to seal your seed on the device. If the browser doesn't return a PRF secret, the app says so and you unlock with the passphrase.
3. **Save the backup file** through the share sheet (Files, Drive, or a message to yourself). Without it, clearing your browser loses the wallet.

You can add the app to your home screen from the browser menu. It runs full-screen and works like an installed app.

## 2. Fund the funding account

Every wallet has a **funding account**: an ordinary Sei `0x` address derived from your seed. Deposits are paid from it and refunds return to it. Open **Add**, tap **Share address**, and paste it into the [Sei testnet faucet](https://testnet.dashboard.sei.io/faucet). For testnet USDC, use [Circle's faucet](https://faucet.circle.com) and pick Sei testnet.

If you already use a wallet app with a built-in browser (for example MetaMask Mobile), you can open Batin inside it and choose **Browser wallet** instead.

## 3. Deposit

In **Add**, pick SEI or USDC and an amount. The app proves the deposit on your phone, submits it, and asks the testnet approval service to admit it. Most deposits are approved within seconds. Until then the deposit is *pending*: you can't spend it, and you can refund it at any time from **Activity**.

## 4. Pay

In **Send**:

- **As a link** makes a link that holds the money. Share it through the share sheet. The recipient opens it, makes a wallet if they don't have one, and the claim happens automatically.
- **To an address** pays a `batin1…` address privately. The recipient sees it next time their app syncs.

Both are submitted by the testnet sponsor, so they cost you nothing.

## 5. Withdraw

In **Withdraw**, enter a Sei `0x` address and an amount. The withdrawal is public, so use a fresh address and a round amount, and leave time after your deposit. The relayer fee (0.01 SEI or 0.05 USDC) is taken from your hidden balance.

## If you lose the phone

On a new phone, open the app, tap **Restore from a backup file**, pick the file and enter your passphrase. The app rescans the pool and rebuilds your balance, including links you sent that nobody claimed.
