# Group sequential ceremony (Gloam-style), coordinator = Godwin
How it runs: coordinator posts in group "Contributor N, your turn" + link/hash of current zkey. That person runs steps on own machine, DMs coordinator: new zkey file + contribution hash + attestation. Coordinator verifies, posts next turn. One at a time, public order, >=10 contributors, 3 alternates named upfront.
Contributor steps (~15 min, own machine, Node + snarkjs 0.7.4):
  npm i -g snarkjs@0.7.4   # or npx snarkjs@0.7.4
  sha256sum js_prev.zkey   # must equal hash coordinator posted; else STOP, tell group
  snarkjs zkey verify main_joinsplit.r1cs pot15_prepared.ptau js_prev.zkey
  snarkjs zkey contribute js_prev.zkey js_next.zkey --name="<handle>"
  # type fresh random entropy when prompted; never send it anywhere
  sha256sum js_next.zkey   # DM file + this hash + contribution hash snarkjs printed
  # attestation DM: handle, OS/machine, "entropy generated locally and destroyed", date
  rm -f js_prev.zkey js_next.zkey   # after coordinator confirms receipt+verify
Rules: entropy never shared/reused; missed 48h window -> alternate, recorded; hash mismatch -> stop all; coordinator never contributes load-bearing alone; transcript (hashes+attestations) public after each step.
Coordinator per step: verify hash, `zkey verify`, append transcript, post next. Final: beacon, export vkey/verifier, 2 independent verifiers.
Invite text: in ../proactivity prep package; DO NOT SEND until Godwin approves names/dates.
