# Performance pass — slice 1 (2026-12-24, preview)

Benchmarks (VM, this machine; phone numbers come from /bench/prove):
- Depth-27 proof: witness ~0.17s, prove ~4.8s warmed, total ~4.9s warmed
  (first run 6.1s). Prove dominates; witness is negligible. Phone was
  ~12.9s before this slice — target warmed <8s, ideally <5s, unproven
  until Godwin runs /bench/prove on his phone.
- Scan 1000 leaves: cold ~26-40ms, warm (memo) ~9-12ms.
- Sealed store: 100 saves ~83-92ms; 100 reads 278ms -> 92ms after
  CryptoKey caching.

Safe wins shipped in this slice (no circuit/security change):
- Prover warmup loads depth-27 artifacts first (Base/Robinhood beta),
  then depth-20 legacy. Before, only depth-20 warmed, so the first
  Base proof paid download+hash+compile inline.
- Sealed-store AES CryptoKey cached per key object (WeakMap).
- Restore sealed-store reads run in parallel on wallet open.
- Event-cache save skips re-serialising an unchanged history.
- Scan escrow-sweep lookup is a Map, not a linear find per leaf.
- /bench/prove reports setup/load, witness, prove, warmed median, plus
  a scan/save/restore local bench.

Next lever (not in this slice): faster prover. snarkjs re-parses the
zkey inside groth16.prove with no public parsed-key cache; options are
a WASM/native prover (rapidsnark-style) or a forked snarkjs with cached
parsed proving key. That is the only path likely to move phone proof
from ~13s toward <5s; batching/caching cannot.

## Slice 2 — prover threading (preview)

Found: COOP same-origin was set but no COEP, so pages were not
cross-origin isolated, SharedArrayBuffer was unavailable, and
ffjavascript multiexp ran single-threaded on phones. Added
Cross-Origin-Embedder-Policy: credentialless and bench diagnostics
(crossOriginIsolated / SharedArrayBuffer). Phone effect unproven until
Godwin re-runs /bench/prove; if isolation breaks RPC/passkey on his
phone, revert this header only.

Faster-prover options checked 2026-12-24: rapidsnark (iden3) is
C++/assembly native (host/Android/iOS), no maintained browser WASM
package found; mopro/rust-rapidsnark is native mobile. So for the web
app the lever is threaded snarkjs via cross-origin isolation (above),
not rapidsnark, unless Batin ships a native app. Witness optimisation
is not the bottleneck (~0.17s VM vs ~4.8s prove).
