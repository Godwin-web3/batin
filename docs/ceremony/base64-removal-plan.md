# Base64 artifact removal (remote main)
Finding 2026-12-22: local integration tracks NO .b64 (git ls-files empty); remote main got depth27-artifacts/*.b64 via snapshot push (wasm + 4 zkey parts) + decode fallback in prepare-assets.
Plan (one reviewed PR, before ceremony artifacts land):
1. Confirm real binaries in repo/release: joinsplit_final.zkey, main_joinsplit.wasm, verification_key.json with manifest.template.json hashes.
2. Delete depth27-artifacts/*.b64; remove decode/fallback code; prepare-assets verifies sha256 and refuses mismatch.
3. CI grep gate: no *.b64 tracked, no atob/base64 decode of circuit artifacts.
4. Fresh clone build + proof smoke test; Vercel preview verify; then merge.
Ceremony set lands same way: real binaries, two distribution locations, signed manifest.
