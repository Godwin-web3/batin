// Stellar SDK unit tests: ported from the phase-2 spike (sdk/test/sdk.test.mjs),
// cross-checks against the EVM SDK are now same-package imports. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as StellarSdk from "@stellar/stellar-sdk";
import { deriveKeys, encodeAddress, decodeAddress } from "../src/keys.ts";
import { linkKeys, linkNote, formatLink, parseLink } from "../src/link.ts";
import { noteCommitment, nullifier } from "../src/poseidon.ts";
import { fullTreeRoot } from "../src/merkle.ts";
import { TREE_DEPTH } from "../src/constants.ts";
import { encryptNoteStellar, decryptNoteStellar, KIND_NOTE, KIND_LINK } from "../src/noteenc.ts";
import {
  STELLAR_TESTNET, STELLAR_ASSET_USDC, resolveStellarConfig,
  parseStellarUsdc, formatStellarUsdc,
  newStellarLink, formatStellarLink, parseStellarLink, parseAnyLink,
  stellarLinkNote, stellarLinkCommitment,
  localStellarBindingSignals, stellarExtDataHash,
  buildStellarTx, planStellarShield, planStellarPay, planStellarClaim, selectStellarNotes,
  scanStellarEvents, decodeStellarPoolEvent, fetchStellarPoolEvents, EventRetentionError,
  BatinStellarWallet,
  type StellarPoolEvents,
} from "../src/stellar/index.ts";

const POOL = STELLAR_TESTNET.pool;
const alice = deriveKeys(new Uint8Array(32).fill(11));
const bob = deriveKeys(new Uint8Array(32).fill(12));
const binding = localStellarBindingSignals(POOL);

test("stellar config: testnet defaults, refuses non-testnet", () => {
  const cfg = resolveStellarConfig();
  assert.equal(cfg.pool, POOL);
  assert.equal(cfg.deployLedger, 6265134);
  assert.equal(cfg.assets["2"].symbol, "USDC");
  assert.throws(
    () => resolveStellarConfig({ networkPassphrase: StellarSdk.Networks.PUBLIC }),
    /testnet-only/,
  );
  assert.throws(
    () => resolveStellarConfig({ pool: "GDN2NMB3QIJARRLVVGDRYUCZ5T3PR6IWXJOAQHWFHFSLN3IUYD6NMRFE" }),
    /./,
  );
});

test("stellar amounts: 7-decimal parse/format", () => {
  assert.equal(parseStellarUsdc("0.15"), 1_500_000n);
  assert.equal(parseStellarUsdc("1"), 10_000_000n);
  assert.equal(formatStellarUsdc(1_500_000n), "0.15");
  assert.equal(formatStellarUsdc(10_000_000n), "1");
  assert.throws(() => parseStellarUsdc("0.00000001"), /max 7/);
});

test("stellar wallet: same seed -> same keys/address as EVM wallet", () => {
  const seed = new Uint8Array(32).fill(5);
  const wallet = new BatinStellarWallet(seed);
  assert.equal(wallet.address, encodeAddress(deriveKeys(seed)));
  assert.equal(wallet.keys.ownerPub, deriveKeys(seed).ownerPub);
  assert.deepEqual(decodeAddress(encodeAddress(alice)).ownerPub, alice.ownerPub);
  assert.throws(() => decodeAddress("batin1garbage"), /./);
});

test("stellar link: s1 round-trip, same payload/derivation as EVM v1", () => {
  const link = newStellarLink(POOL, STELLAR_ASSET_USDC, 600_000n);
  const url = formatStellarLink(link);
  assert.match(url, /^https:\/\/batin\.online\/c#s1\.stellar-testnet\.C[A-Z2-7]{55}\.[A-Za-z0-9_-]{60}$/);
  const back = parseStellarLink(url);
  assert.equal(back.pool, POOL);
  assert.equal(back.tokenId, STELLAR_ASSET_USDC);
  assert.equal(back.amount, 600_000n);
  assert.deepEqual(back.linkSecret, link.linkSecret);
  assert.equal(stellarLinkCommitment(back), stellarLinkCommitment(link));
  const routed = parseAnyLink(url);
  assert.equal(routed.kind, "stellar");
  // Same 45-byte payload in an EVM v1 link routes as evm, same linkKeys/note.
  const evmUrl = formatLink({
    chainId: 1328n, pool: "0xc0a0d2e64cb30afd4128748a34c767fd5cf1598d",
    tokenId: STELLAR_ASSET_USDC, amount: 600_000n, linkSecret: link.linkSecret,
  });
  assert.equal(evmUrl.split(".").at(-1), url.split(".").at(-1));
  const evmRouted = parseAnyLink(evmUrl);
  assert.equal(evmRouted.kind, "evm");
  if (evmRouted.kind === "evm") assert.deepEqual(evmRouted.link.linkSecret, link.linkSecret);
  assert.throws(() => parseStellarLink(evmUrl), /not an s1/);
  assert.throws(() => parseLink(url), /not a v1/);
  assert.throws(
    () => newStellarLink(POOL, STELLAR_ASSET_USDC, 1n, "stellar-mainnet" as never),
    /unsupported/,
  );
  assert.deepEqual(stellarLinkNote(link),
    linkNote({ chainId: 1328n, pool: "0x" + "00".repeat(20), tokenId: STELLAR_ASSET_USDC, amount: 600_000n, linkSecret: link.linkSecret }));
  void linkKeys;
});

test("stellar note encryption: binding AD separates pools, round-trips", () => {
  const note = { tokenId: 2n, amount: 1_500_000n, ownerPub: alice.ownerPub, blinding: 777n };
  const cm = noteCommitment(note);
  const enc = encryptNoteStellar(
    { kind: KIND_NOTE, tokenId: 2n, amount: 1_500_000n, secret: 777n },
    alice.viewPub, { ...binding, cm },
  );
  assert.equal(enc.output.length, 113);
  const pt = decryptNoteStellar(enc.output, alice.viewKey, { ...binding, cm });
  assert.equal(pt?.amount, 1_500_000n);
  // Wrong pool signal / wrong view key fail closed.
  const other = localStellarBindingSignals(STELLAR_TESTNET.assets["2"].sac);
  assert.equal(decryptNoteStellar(enc.output, alice.viewKey, { ...other, cm }), null);
  assert.equal(decryptNoteStellar(enc.output, bob.viewKey, { ...binding, cm }), null);
  // extDataHash is deterministic and recipient-sensitive.
  const ext = { recipient: null, relayer: null, encryptedOutput0: enc.output, encryptedOutput1: enc.output };
  assert.equal(stellarExtDataHash(ext), stellarExtDataHash(ext));
  assert.notEqual(
    stellarExtDataHash(ext),
    stellarExtDataHash({ ...ext, recipient: "GDN2NMB3QIJARRLVVGDRYUCZ5T3PR6IWXJOAQHWFHFSLN3IUYD6NMRFE" }),
  );
});

function encFor(
  note: { tokenId: bigint; amount: bigint; ownerPub: bigint; blinding: bigint },
  pt: { kind: number; tokenId: bigint; amount: bigint; secret: bigint },
  viewPub: typeof alice.viewPub,
) {
  const cm = noteCommitment(note);
  return {
    cm,
    enc: encryptNoteStellar(pt, viewPub,
      { chainSignal: binding.chainSignal, poolSignal: binding.poolSignal, cm }).output,
  };
}

test("stellar scan: shield deposit + link note + spent detection from synthetic events", () => {
  const shieldNote = { tokenId: 2n, amount: 1_500_000n, ownerPub: alice.ownerPub, blinding: 777n };
  const zeroNote = { tokenId: 2n, amount: 0n, ownerPub: alice.ownerPub, blinding: 778n };
  const s0 = encFor(shieldNote, { kind: KIND_NOTE, tokenId: 2n, amount: 1_500_000n, secret: 777n }, alice.viewPub);
  const s1 = encFor(zeroNote, { kind: KIND_NOTE, tokenId: 2n, amount: 0n, secret: 778n }, alice.viewPub);
  const link = newStellarLink(POOL, STELLAR_ASSET_USDC, 600_000n);
  const change = { tokenId: 2n, amount: 900_000n, ownerPub: alice.ownerPub, blinding: 779n };
  const l0 = encFor(stellarLinkNote(link),
    { kind: KIND_LINK, tokenId: 2n, amount: 600_000n, secret: BigInt("0x" + Buffer.from(link.linkSecret).toString("hex")) },
    alice.viewPub);
  const c1 = encFor(change, { kind: KIND_NOTE, tokenId: 2n, amount: 900_000n, secret: 779n }, alice.viewPub);
  const shieldNf = nullifier(s0.cm, 0n, alice.spendKey);
  const ev: StellarPoolEvents = {
    deposits: [{ id: 0n, depositor: "G...", assetId: 2n, amount: 1_500_000n,
      c0: s0.cm, c1: s1.cm, enc0: s0.enc, enc1: s1.enc, ledger: 1, txHash: "ab" }],
    approved: [{ id: 0n, firstLeafIndex: 0n, ledger: 2, txHash: "cd" }],
    refunded: [],
    commitments: [
      { cm: s0.cm, leafIndex: 0, enc: new Uint8Array(0), ledger: 2, txHash: "cd" },
      { cm: s1.cm, leafIndex: 1, enc: new Uint8Array(0), ledger: 2, txHash: "cd" },
      { cm: l0.cm, leafIndex: 2, enc: l0.enc, ledger: 3, txHash: "ef" },
      { cm: c1.cm, leafIndex: 3, enc: c1.enc, ledger: 3, txHash: "ef" },
    ],
    nullifiers: [shieldNf],
    roots: [], unshields: [], fromLedger: 1, latestLedger: 3, oldestLedger: 1,
  };
  const scan = scanStellarEvents(ev, alice, binding);
  assert.equal(scan.leaves.length, 4);
  assert.equal(scan.root, fullTreeRoot(scan.leaves, TREE_DEPTH));
  assert.equal(scan.balances["2"], 900_000n); // shield spent, change unspent, link excluded
  const linkOwned = scan.notes.find((n) => n.kind === "link");
  assert.equal(linkOwned?.note.amount, 600_000n);
  assert.deepEqual(linkOwned?.linkSecret, link.linkSecret);
  assert.equal(scan.deposits[0].state, "approved");
  assert.equal(scan.deposits[0].mine, true);
  const bobScan = scanStellarEvents(ev, bob, binding);
  assert.equal(bobScan.notes.length, 0);
  assert.deepEqual(bobScan.balances, {});
  assert.throws(
    () => scanStellarEvents({ ...ev, commitments: ev.commitments.slice(1) }, alice, binding),
    /missing leaf 0/,
  );
});

test("stellar planners: shield/pay-link/claim buildStellarTx self-checks, selectNotes", () => {
  const shield = buildStellarTx(planStellarShield(alice, STELLAR_ASSET_USDC, 1_500_000n), alice, [], binding);
  assert.equal(shield.ciphertexts[0].length, 113);
  const leaves = [...shield.witness.commitments];
  const owned = [{
    note: shield.outputNotes[0], spendKey: alice.spendKey, leafIndex: 0,
    commitment: leaves[0], nullifier: 0n, spent: false, kind: "note" as const,
  }];
  assert.equal(selectStellarNotes(owned, STELLAR_ASSET_USDC, 600_000n).length, 1);
  assert.throws(() => selectStellarNotes(owned, STELLAR_ASSET_USDC, 2_000_000n), /insufficient/);
  const link = newStellarLink(POOL, STELLAR_ASSET_USDC, 600_000n);
  const pay = buildStellarTx(
    planStellarPay(alice, owned, STELLAR_ASSET_USDC, 600_000n, { kind: "link", link }),
    alice, leaves, binding);
  assert.equal(pay.witness.commitments[0], stellarLinkCommitment(link));
  assert.equal(pay.outputNotes[1].amount, 900_000n);
  const leaves2 = [...leaves, ...pay.witness.commitments];
  const claim = buildStellarTx(planStellarClaim(bob, link, 2), bob, leaves2, binding);
  assert.equal(claim.outputNotes[0].amount, 600_000n);
  assert.equal(claim.outputNotes[0].ownerPub, bob.ownerPub);
  assert.equal(claim.witness.publicSignals.length, 11);
  assert.equal(claim.witness.publicSignals[8], binding.chainSignal);
  assert.equal(claim.witness.publicSignals[9], binding.poolSignal);
});

test("stellar events: decode + pagination + retention error (mock RPC)", async () => {
  const { xdr, nativeToScVal } = StellarSdk;
  const cm = new Uint8Array(32).fill(7);
  const raw = {
    id: "1", ledger: 6265141, txHash: "ab",
    topic: [nativeToScVal("new_commitment", { type: "symbol" }),
      xdr.ScVal.scvBytes(Buffer.from(cm)), nativeToScVal(3n, { type: "u64" })],
    value: nativeToScVal({ encrypted_output: Buffer.alloc(113, 1) }),
  };
  const dec = decodeStellarPoolEvent(raw);
  assert.equal(dec?.type, "new_commitment");
  if (dec?.type === "new_commitment") {
    assert.equal(dec.leafIndex, 3);
    assert.equal(dec.enc.length, 113);
  }

  const cfg = resolveStellarConfig();
  const page = (events: unknown[], cursor: string, oldest = 1) => ({
    events, cursor, latestLedger: 6266000, oldestLedger: oldest,
  });
  // Soroban cursors are "<toid>-<index>", with the ledger in the toid's high 32 bits.
  const cursorAt = (ledger: number) => `${BigInt(ledger) << 32n}-0`;
  // RPC scans a bounded ledger window per call, so an empty page short of the tip is not the end.
  const pages = [
    page([raw], cursorAt(6265141)),
    page([], cursorAt(6265500)),
    page([{ ...raw, id: "2", ledger: 6265900 }], cursorAt(6266000)),
  ];
  const seenCursors: (string | undefined)[] = [];
  const mockRpc = {
    getEvents: async (req: { cursor?: string }) => {
      seenCursors.push(req.cursor);
      return pages[seenCursors.length - 1] ?? assert.fail("paged past the tip");
    },
  };
  const ev = await fetchStellarPoolEvents(cfg, mockRpc as never, { limit: 1 });
  assert.deepEqual(seenCursors, [undefined, cursorAt(6265141), cursorAt(6265500)]);
  assert.equal(ev.commitments.length, 2);
  const staleRpc = { getEvents: async () => page([], "c", cfg.deployLedger + 1) };
  await assert.rejects(fetchStellarPoolEvents(cfg, staleRpc as never, {}), EventRetentionError);
});

import { verifyAssembledInvokeTx, scAddress, scI128 } from "../src/stellar/pool.ts";

test("assembled invoke tx is verified before signing (hostile RPC auth/fee refused)", () => {
  const kp = StellarSdk.Keypair.random();
  const sac = STELLAR_TESTNET.assets["2"].sac;
  const args = [scAddress(kp.publicKey()), scI128(500n)];
  const build = () => new StellarSdk.TransactionBuilder(new StellarSdk.Account(kp.publicKey(), "100"), {
    fee: "1000000", networkPassphrase: StellarSdk.Networks.TESTNET,
  }).addOperation(StellarSdk.Operation.invokeContractFunction({ contract: POOL, function: "shield", args: args as never }))
    .setTimeout(180).build();
  const inv = (contract: string, fn: string, a: unknown[], subs: unknown[] = []) =>
    new StellarSdk.xdr.SorobanAuthorizedInvocation({
      function: StellarSdk.xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new StellarSdk.xdr.InvokeContractArgs({
          contractAddress: StellarSdk.Address.fromString(contract).toScAddress(), functionName: fn, args: a as never,
        })),
      subInvocations: subs as never,
    });
  const assemble = (entry: unknown, resourceFee = 50_000n) => {
    const data = new StellarSdk.xdr.SorobanTransactionData({
      ext: StellarSdk.xdr.SorobanTransactionDataExt.v0(),
      resources: new StellarSdk.xdr.SorobanResources({
        footprint: new StellarSdk.xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
        instructions: 1_000_000, diskReadBytes: 0, writeBytes: 0,
      }),
      resourceFee,
    });
    const sim = {
      transactionData: data.toXDR("base64"), minResourceFee: resourceFee.toString(),
      results: [{ auth: [(entry as any).toXDR("base64")], xdr: StellarSdk.xdr.ScVal.scvVoid().toXDR("base64") }],
      latestLedger: 1,
    };
    return StellarSdk.rpc.assembleTransaction(build(), sim as never).build();
  };
  const entry = (subs: unknown[]) => new StellarSdk.xdr.SorobanAuthorizationEntry({
    credentials: StellarSdk.xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: inv(POOL, "shield", args, subs),
  });
  const expected = {
    source: kp.publicKey(), contractId: POOL, fn: "shield", args,
    networkPassphrase: StellarSdk.Networks.TESTNET,
  };
  const pullToPool = inv(sac, "transfer", [scAddress(kp.publicKey()), scAddress(POOL), scI128(500n)]);
  // Honest assembly: pool pulls the shield amount from the signer. Accepted.
  verifyAssembledInvokeTx(assemble(entry([pullToPool])), expected);
  // Hostile RPC: auth entry also authorizes a transfer to an attacker.
  const attacker = StellarSdk.Keypair.random().publicKey();
  const drain = inv(sac, "transfer", [scAddress(kp.publicKey()), scAddress(attacker), scI128(999_999n)]);
  assert.throws(() => verifyAssembledInvokeTx(assemble(entry([pullToPool, drain])), expected), /refusing to sign/);
  // Hostile RPC: inflated resource fee drains XLM through the fee.
  assert.throws(() => verifyAssembledInvokeTx(assemble(entry([pullToPool]), 500_000_000n), expected), /fee/);
  // Hostile RPC: root invocation swapped for another contract function.
  const swapped = new StellarSdk.xdr.SorobanAuthorizationEntry({
    credentials: StellarSdk.xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: inv(sac, "transfer", [scAddress(kp.publicKey()), scAddress(attacker), scI128(1n)]),
  });
  assert.throws(() => verifyAssembledInvokeTx(assemble(swapped), expected), /refusing to sign/);
});
