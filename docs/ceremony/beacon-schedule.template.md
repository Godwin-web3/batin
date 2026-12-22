# Beacon + schedule (template, fill + publish BEFORE contribution 1)
Coordinator: ____  Contributors (10+, in order): ____  Alternates (3): ____  Verifiers (2, non-coordinator): ____
Freeze commit: be1be5d (candidate)  r1cs sha256: ____  ptau prepared sha256: ____  js_0000 sha256: ____
Windows: 48h each, start ____ end ____ (WAT/UTC both stated)
Beacon: drand chain ____ round ____ (future, after last window) committed at ____ (public post/tx link)
Beacon application: snarkjs zkey beacon js_N.zkey joinsplit_final.zkey <drand-output-hex> 10 -n="batin phase2 beacon"
Abort rules: hash mismatch / verify fail / <10 contributors / circuit change / beacon dispute -> abort+restart Phase 2, recorded.
