# Base64 artifact removal (remote main) — DONE 2026-12-22
Finding 2026-12-22: local integration tracks NO .b64 (git ls-files empty); remote main got depth27-artifacts/*.b64 via snapshot push (wasm + 4 zkey parts) + decode fallback in prepare-assets.
Done in fix/base64-artifact-removal:
1. Real binaries in repo: depth-27 packages/circuits/build/joinsplit_final.zkey (150be03d…) + main_joinsplit_js/main_joinsplit.wasm (7c26260c…) + verification_key.json; legacy depth-20 binaries restored under legacy-depth20/. Hashes in packages/circuits/artifact-manifest.json.
2. depth27-artifacts/*.b64 deleted; prepare-assets decode/fallback removed; sha256 pins refuse mismatch.
3. CI grep gate: no *.b64 tracked, no base64 decode of circuit artifacts in prepare-assets.
4. Fresh build + preview verify before merge (see CHANGELOG).
Ceremony set lands same way: real binaries, two distribution locations, signed manifest.
