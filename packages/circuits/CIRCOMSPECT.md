# circomspect triage (Gate 3)

This is circomspect v0.9.0 (Trail of Bits) run over `circuits/joinsplit.circom` and `circuits/merkle.circom`. It found 5 warnings, and none of them is a soundness bug.

| # | Warning | Triage |
|---|---|---|
| 1–3 | `chainIdSq`, `poolSq` and `extDataHashSq` appear in only one constraint | **Intentional.** This is the Tornado-style binding pattern. Groth16 already binds every public input through the verification equation. The squares only keep the signals visibly used in the circuit. |
| 4 | `Num2Bits(levels)` "may alias" (`inIdxBits`) | **Not applicable.** Aliasing needs `n ≥ 254`. Here `n = 20` (and 96/97 for the amounts), and 2^n < r, so the bit decomposition is unique. `Num2Bits_strict` is only needed for full-width inputs. The second copy (`inAspIdxBits`) left with `aspRoot`. |

This doesn't replace an independent circuit review (Gate 6). circomspect checks our templates, not circomlib's internals.

Re-run with:

```
circomspect -L node_modules/circomlib/circuits -L node_modules circuits/joinsplit.circom circuits/merkle.circom
```
