# Onboarding e2e (Atlantic-2 testnet, 390x844, headless Chrome with a virtual authenticator)

- `onboarding-e2e-run1.json`: no-PRF fallback passed; one-tap start and SEI auto-deposit passed; then the test opened a second tab without the virtual authenticator and stopped before the backup step (test bug). Screens in `run1/`.
- `onboarding-e2e-run2.json`: passkey phase passed end to end (one-tap start, SEI auto-deposit, backup nudge, backup saved, USDC auto-deposit with sponsored gas); the restore phase stopped on a test selector.
- `onboarding-e2e.json`: restore phase rerun from run 2's saved backup: restored on a phone without the passkey, plain missing-passkey message, passphrase unlock, new passkey on this phone, one-tap unlock.
- `claim-onboarding.json`: claim link on a phone with no wallet: Start, passkey, wallet, claim attempt (an already-claimed test link, so no gas; outcome "Already claimed.").
