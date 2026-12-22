// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {BatinPool, IJoinSplitVerifier} from "../src/BatinPool.sol";
import {MockUSDC, AcceptAllVerifier} from "./mocks/Mocks.sol";
import {TreeBatchHarness} from "./TreeHarness.sol";
import {PoolParams} from "./PoolParams.sol";

/// @dev Drives the pool with an accept-all verifier and only ever submits value-conserving
///      join-splits (what a sound circuit permits). It keeps a ghost ledger of notes, so the
///      invariant checks the POOL's money movements: per asset, the pool's balance must equal
///      the unspent approved notes plus the pending deposits. Circuit soundness is Gate 3's job.
contract PoolHandler is Test {
    uint256 constant R = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    BatinPool public pool;
    MockUSDC public usdc;
    MockUSDC public usdg;
    address public asp;
    address[3] public users;
    address public constant OUT = address(0xBEEF);

    struct Note {
        uint256 asset;
        uint256 amount;
        bytes32 nf;
        bool spent;
    }

    struct Pending {
        uint256 id;
        uint256 asset;
        uint256 amount;
        address depositor;
        bytes32[2] cms;
        Note[2] notes;
        uint256 outputCount;
        bool open;
    }

    Note[] public notes;
    Pending[] internal pendings;
    uint256 internal salt;

    mapping(uint256 => uint256) public ghostUnspent;
    mapping(uint256 => uint256) public ghostPending;
    mapping(uint256 => uint256) public ghostDonated;
    uint256 public ghostLeaves;
    uint256 public calls;

    constructor(BatinPool p, MockUSDC u, MockUSDC g, address a) {
        pool = p;
        usdc = u;
        usdg = g;
        asp = a;
        users = [makeAddr("u0"), makeAddr("u1"), makeAddr("u2")];
        for (uint256 i; i < 3; ++i) {
            vm.deal(users[i], 1_000_000 ether);
            usdc.mint(users[i], 1e15);
            usdg.mint(users[i], 1e15);
            vm.prank(users[i]);
            usdc.approve(address(p), type(uint256).max);
            vm.prank(users[i]);
            usdg.approve(address(p), type(uint256).max);
        }
    }

    function _token(uint256 asset) internal view returns (MockUSDC) {
        return asset == 3 ? usdg : usdc;
    }

    function _f() internal returns (bytes32) {
        return bytes32(uint256(keccak256(abi.encode(++salt, "batin-fuzz"))) % R);
    }

    function _args(uint256 asset, int256 ext, uint256 fee) internal returns (BatinPool.TxArgs memory a) {
        a.root = pool.currentRoot();
        a.nullifiers = [_f(), _f()];
        a.commitments = [_f(), _f()];
        a.extAmount = ext;
        a.fee = fee;
        a.publicAssetId = asset;
        a.outputCount = 2;
    }

    function _ext(address recipient, address relayer) internal pure returns (BatinPool.ExtData memory) {
        bytes memory ct = new bytes(113);
        ct[0] = 0x01;
        return BatinPool.ExtData(recipient, relayer, ct, ct);
    }

    BatinPool.Proof internal proof;

    // ------------------------------------------------------------------ actions
    function shield(uint256 assetSeed, uint256 amount, uint256 userSeed) external {
        uint256 asset = 1 + (assetSeed % 3); // native, USDC, USDG share one tree
        amount = bound(amount, 1, asset == 1 ? 100 ether : 500e6);
        uint256 cap = asset == 1 ? 10_000 ether : 25_000e6;
        // Cap is on internal backing, not raw balance (donations excluded).
        if (pool.backingTotal(asset) + amount > cap) return;
        address u = users[userSeed % 3];
        BatinPool.TxArgs memory a = _args(asset, int256(amount), 0);
        a.outputCount = 1 + (userSeed % 2); // variable insertion: skip dummy leaf half the time
        vm.prank(u);
        uint256 id = pool.shield{value: asset == 1 ? amount : 0}(proof, a, _ext(address(0), address(0)));
        Pending storage p = pendings.push();
        p.id = id;
        p.asset = asset;
        p.amount = amount;
        p.depositor = u;
        p.cms = a.commitments;
        p.notes[0] = Note(asset, amount, _f(), false);
        p.notes[1] = Note(asset, 0, _f(), false);
        p.outputCount = a.outputCount;
        p.open = true;
        ghostUnspent[asset] += amount; ghostLeaves += a.outputCount; notes.push(p.notes[0]); if (a.outputCount == 2) notes.push(p.notes[1]); p.open = false;
        ++calls;
    }

    /// @dev Donations / forced sends: raw balance grows, backing and cap
    ///      headroom must not move.
    function donate(uint256 assetSeed, uint256 amount) external {
        uint256 asset = 1 + (assetSeed % 3);
        amount = bound(amount, 1, asset == 1 ? 10 ether : 1_000e6);
        if (asset == 1) {
            vm.deal(address(pool), address(pool).balance + amount);
        } else {
            _token(asset).mint(address(pool), amount);
        }
        ghostDonated[asset] += amount;
        ++calls;
    }

    function approve(uint256, uint256) external { ++calls; } // ASP removed: shield is instant

    function refund(uint256) external { ++calls; } // no pending deposits to refund

    function _pickUnspent(uint256 seed, uint256 asset, uint256 skip) internal view returns (bool, uint256) {
        for (uint256 k; k < notes.length; ++k) {
            uint256 i = (seed % notes.length + k) % notes.length;
            if (i != skip && !notes[i].spent && (asset == 0 || notes[i].asset == asset)) return (true, i);
        }
        return (false, 0);
    }

    struct Plan {
        uint256 i0;
        uint256 i1;
        uint256 asset;
        uint256 total;
        uint256 ext;
        uint256 fee;
        uint256 keep;
        uint256 o0;
        address relayer;
    }

    uint256 constant NONE = type(uint256).max;

    /// @dev Spends one or two notes of one asset; outputs conserve value minus |ext| and fee.
    function transact(uint256 seed, bool two, uint256 outSeed, uint256 extSeed, uint256 feeSeed, bool unshield)
        external
    {
        if (notes.length == 0) return;
        Plan memory q;
        bool ok;
        (ok, q.i0) = _pickUnspent(seed, 0, NONE);
        if (!ok) return;
        q.asset = notes[q.i0].asset;
        q.total = notes[q.i0].amount;
        q.i1 = NONE;
        if (two) {
            (bool ok1, uint256 j) = _pickUnspent(seed / 7, q.asset, q.i0);
            if (ok1) {
                q.i1 = j;
                q.total += notes[j].amount;
            }
        }
        if (unshield && q.total > 0) {
            q.ext = bound(extSeed, 1, q.total);
            q.fee = bound(feeSeed, 0, q.total - q.ext);
        }
        q.keep = q.total - q.ext - q.fee;
        q.o0 = bound(outSeed, 0, q.keep);
        q.relayer = q.fee > 0 ? address(this) : address(0);
        // Variable insertion: exact unshield (keep 0, ext > 0) exits with no
        // leaves; a zero second output may be skipped (count 1) or padded (2).
        uint256 count;
        if (q.ext > 0 && q.keep == 0) count = 0;
        else if (q.keep - q.o0 == 0 && (outSeed & 1) == 0) count = 1;
        else count = 2;
        _submit(q, seed, count);

        notes[q.i0].spent = true;
        if (q.i1 != NONE) notes[q.i1].spent = true;
        ghostUnspent[q.asset] -= q.ext + q.fee; // fee goes to this handler: it leaves the pool too
        if (count >= 1) notes.push(Note(q.asset, q.o0, _f(), false));
        if (count == 2) notes.push(Note(q.asset, q.keep - q.o0, _f(), false));
        ghostLeaves += count;
        ++calls;
    }

    function _submit(Plan memory q, uint256 seed, uint256 count) internal {
        BatinPool.TxArgs memory a = _args(q.ext == 0 ? 0 : q.asset, -int256(q.ext), q.ext == 0 ? 0 : q.fee);
        a.outputCount = count;
        a.nullifiers[0] = notes[q.i0].nf;
        if (q.i1 != NONE) a.nullifiers[1] = notes[q.i1].nf;
        vm.prank(q.relayer == address(0) ? users[seed % 3] : q.relayer);
        if (count == 0) {
            pool.emergencyExit(proof, a, _ext(OUT, q.relayer));
        } else {
            pool.transact(proof, a, _ext(q.ext == 0 ? address(0) : OUT, q.relayer));
        }
    }

    /// @dev Replays a spent nullifier: must always revert.
    function doubleSpend(uint256 seed) external {
        for (uint256 k; k < notes.length; ++k) {
            uint256 i = (seed % notes.length + k) % notes.length;
            if (!notes[i].spent) continue;
            BatinPool.TxArgs memory a = _args(0, 0, 0);
            a.nullifiers[0] = notes[i].nf;
            vm.expectRevert(BatinPool.NullifierSpent.selector);
            pool.transact(proof, a, _ext(address(0), address(0)));
            return;
        }
    }

    function unspentSum(uint256 asset) external view returns (uint256 s) {
        for (uint256 i; i < notes.length; ++i) {
            if (!notes[i].spent && notes[i].asset == asset) s += notes[i].amount;
        }
    }

    receive() external payable {}
}

contract BatinPoolInvariantTest is StdInvariant, Test, PoolParams {
    BatinPool pool;
    MockUSDC usdc;
    MockUSDC usdg;
    PoolHandler handler;
    address asp = makeAddr("asp");

    function setUp() public {
        usdc = new MockUSDC();
        usdg = new MockUSDC(); // 6dp stand-in for USDG (id 3)
        BatinPool.AssetConfig[] memory assets = new BatinPool.AssetConfig[](3);
        assets[0] = BatinPool.AssetConfig(1, address(0), 100 ether, 10_000 ether, 0);
        assets[1] = BatinPool.AssetConfig(2, address(usdc), 500e6, 25_000e6, 0);
        assets[2] = BatinPool.AssetConfig(3, address(usdg), 500e6, 25_000e6, 0);
        pool = new BatinPool(BatinPool.Params(IJoinSplitVerifier(address(new AcceptAllVerifier())), 20, assets, 0, 0, "testnet unaudited"));
        handler = new PoolHandler(pool, usdc, usdg, asp);
        targetContract(address(handler));
        bytes4[] memory sel = new bytes4[](6);
        sel[0] = PoolHandler.shield.selector;
        sel[1] = PoolHandler.approve.selector;
        sel[2] = PoolHandler.refund.selector;
        sel[3] = PoolHandler.transact.selector;
        sel[4] = PoolHandler.doubleSpend.selector;
        sel[5] = PoolHandler.donate.selector;
        targetSelector(FuzzSelector(address(handler), sel));
    }

    /// Per asset: backing == unspent approved notes + pending deposits, and
    /// raw balance == backing + donations (leaf fee is off in this harness).
    function invariant_balanceEqualsUnspentPlusPending() public view {
        assertEq(pool.backingTotal(1), handler.unspentSum(1), "backing native");
        assertEq(pool.backingTotal(2), handler.unspentSum(2), "backing USDC");
        assertEq(pool.backingTotal(3), handler.unspentSum(3), "backing USDG");
        assertEq(address(pool).balance, pool.backingTotal(1) + handler.ghostDonated(1), "balance SEI");
        assertEq(usdc.balanceOf(address(pool)), pool.backingTotal(2) + handler.ghostDonated(2), "balance USDC");
        assertEq(usdg.balanceOf(address(pool)), pool.backingTotal(3) + handler.ghostDonated(3), "balance USDG");
    }

    function invariant_ghostLedgerMatchesPool() public view {
        assertEq(handler.unspentSum(1), handler.ghostUnspent(1));
        assertEq(handler.unspentSum(2), handler.ghostUnspent(2));
        assertEq(handler.unspentSum(3), handler.ghostUnspent(3));
        assertEq(pool.nextIndex(), handler.ghostLeaves());
    }

    function invariant_currentRootAlwaysKnown() public view {
        assertTrue(pool.isKnownRoot(pool.currentRoot()));
        assertFalse(pool.isKnownRoot(bytes32(0)));
    }

    function invariant_callSummary() public view {
        // keeps the call counter in the report; no assertion
        handler.calls();
    }
}

contract BatinFuzzTest is Test, PoolParams {
    uint256 constant R = 21888242871839275222246405745257275088548364400416034343698204186575808495617;

    /// Batch approval root == root after the same pairs inserted one call at a time.
    function testFuzz_insertPairsMatchesSequential(uint256 seed, uint8 nRaw, uint8 preRaw) public {
        uint256 n = bound(nRaw, 1, 6);
        uint256 pre = bound(preRaw, 0, 5);
        TreeBatchHarness a = new TreeBatchHarness(20);
        TreeBatchHarness b = new TreeBatchHarness(20);
        for (uint256 i; i < pre; ++i) {
            bytes32 l = bytes32(uint256(keccak256(abi.encode(seed, "pre", i))) % R);
            a.insertPair(l, l);
            b.insertPair(l, l);
        }
        bytes32[2][] memory pairs = new bytes32[2][](n);
        for (uint256 i; i < n; ++i) {
            pairs[i][0] = bytes32(uint256(keccak256(abi.encode(seed, i, 0))) % R);
            pairs[i][1] = bytes32(uint256(keccak256(abi.encode(seed, i, 1))) % R);
            a.insertPair(pairs[i][0], pairs[i][1]);
        }
        b.insertPairs(pairs);
        assertEq(a.currentRoot(), b.currentRoot());
        assertEq(a.nextIndex(), b.nextIndex());
    }

    /// Shield amount limits: anything above the per-deposit cap reverts before the verifier runs.
    function testFuzz_shieldCapAndKind(uint256 amount, int256 ext) public {
        MockUSDC u = new MockUSDC();
        BatinPool p = new BatinPool(_poolParams(IJoinSplitVerifier(address(new AcceptAllVerifier())), address(u), 20, _defaultCaps(), 0, 0));
        BatinPool.Proof memory pr;
        BatinPool.TxArgs memory a;
        a.root = p.currentRoot();
        a.nullifiers = [bytes32(uint256(1)), bytes32(uint256(2))];
        a.commitments = [bytes32(uint256(3)), bytes32(uint256(4))];
        a.publicAssetId = 2;
        a.outputCount = 1;
        BatinPool.ExtData memory e = BatinPool.ExtData(address(0), address(0), new bytes(113), new bytes(113));
        amount = bound(amount, 500e6 + 1, type(uint96).max);
        a.extAmount = int256(amount);
        vm.expectRevert(BatinPool.CapExceeded.selector);
        p.shield(pr, a, e);
        ext = bound(ext, type(int96).min, 0);
        a.extAmount = ext;
        vm.expectRevert(BatinPool.BadKind.selector);
        p.shield(pr, a, e);
    }

    /// Unshield amounts outside (-2^96, 0) are rejected.
    function testFuzz_extAmountRange(int256 ext) public {
        MockUSDC u = new MockUSDC();
        BatinPool p = new BatinPool(_poolParams(IJoinSplitVerifier(address(new AcceptAllVerifier())), address(u), 20, _defaultCaps(), 0, 0));
        vm.assume(ext <= -int256(1 << 96));
        BatinPool.Proof memory pr;
        BatinPool.TxArgs memory a;
        a.root = p.currentRoot();
        a.nullifiers = [bytes32(uint256(1)), bytes32(uint256(2))];
        a.commitments = [bytes32(uint256(3)), bytes32(uint256(4))];
        a.publicAssetId = 2;
        a.outputCount = 1;
        a.extAmount = ext;
        BatinPool.ExtData memory e = BatinPool.ExtData(address(1), address(0), new bytes(113), new bytes(113));
        vm.expectRevert(BatinPool.BadAmount.selector);
        p.transact(pr, a, e);
    }
}
