// BabyJubJub (EIP-2494) helpers for note encryption (Spec v2.1 section 8.1).
// Curve arithmetic comes from @zk-kit/baby-jubjub (MIT). Packing/unpacking is implemented here
// so that every rejection rule in the spec is explicit: y < r, x recoverable, sign bit canonical,
// on the curve, in the prime-order subgroup, and not the identity.
import { Base8, inCurve, subOrder } from "@zk-kit/baby-jubjub";
import { FIELD } from "./constants.ts";
import { toLE, fromLE } from "./bytes.ts";

export type Point = [bigint, bigint];
export const B8: Point = [Base8[0], Base8[1]];
/** Prime subgroup order l. */
export const SUBORDER: bigint = subOrder;
export const IDENTITY: Point = [0n, 1n];
const A = 168700n;
const D = 168696n;
const p = FIELD;

const mod = (x: bigint) => ((x % p) + p) % p;
function powmod(b: bigint, e: bigint): bigint {
  let r = 1n;
  b = mod(b);
  while (e > 0n) {
    if (e & 1n) r = (r * b) % p;
    b = (b * b) % p;
    e >>= 1n;
  }
  return r;
}
const inv = (x: bigint) => powmod(x, p - 2n);

/** Tonelli-Shanks square root mod r, or null if x is a non-residue. */
function sqrt(x: bigint): bigint | null {
  x = mod(x);
  if (x === 0n) return 0n;
  if (powmod(x, (p - 1n) / 2n) !== 1n) return null;
  let q = p - 1n;
  let s = 0n;
  while ((q & 1n) === 0n) (q >>= 1n), s++;
  let z = 2n;
  while (powmod(z, (p - 1n) / 2n) !== p - 1n) z++;
  let m = s;
  let c = powmod(z, q);
  let t = powmod(x, q);
  let r = powmod(x, (q + 1n) / 2n);
  while (t !== 1n) {
    let i = 0n;
    let t2 = t;
    while (t2 !== 1n) (t2 = (t2 * t2) % p), i++;
    const b = powmod(c, 1n << (m - i - 1n));
    m = i;
    c = (b * b) % p;
    t = (t * c) % p;
    r = (r * b) % p;
  }
  return r;
}

export const isNegative = (x: bigint) => x > (p - 1n) / 2n; // circomlib/ffjavascript convention

// Extended twisted-Edwards coordinates (Hisil et al.): no field inversion per
// addition. The affine library path inverted on every add (~65ms per scalar
// mul measured on the build VM; trial decryption crawled on cheap phones).
// Same curve arithmetic; cross-checked against @zk-kit in tests.
type Ext = [bigint, bigint, bigint, bigint]; // X,Y,Z,T: x=X/Z, y=Y/Z, T=XY/Z
const toExt = (P: Point): Ext => [P[0], P[1], 1n, mod(P[0] * P[1])];
const fromExt = (P: Ext): Point => {
  const zi = inv(P[2]);
  return [mod(P[0] * zi), mod(P[1] * zi)];
};
function extAdd(P: Ext, Q: Ext): Ext {
  const xx = mod(P[0] * Q[0]);
  const yy = mod(P[1] * Q[1]);
  const ct = mod(D * P[3] * Q[3]);
  const zz = mod(P[2] * Q[2]);
  const e = mod((P[0] + P[1]) * (Q[0] + Q[1]) - xx - yy);
  const f = mod(zz - ct);
  const g = mod(zz + ct);
  const h = mod(yy - A * xx);
  return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
}
function extDouble(P: Ext): Ext {
  const xx = mod(P[0] * P[0]);
  const yy = mod(P[1] * P[1]);
  const c = mod(2n * P[2] * P[2]);
  const dd = mod(A * xx);
  const e = mod((P[0] + P[1]) * (P[0] + P[1]) - xx - yy);
  const g = mod(dd + yy);
  const f = mod(g - c);
  const h = mod(dd - yy);
  return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
}
export function mul(P: Point, k: bigint): Point {
  if (k < 0n) throw new RangeError("negative scalar");
  let R: Ext = [0n, 1n, 1n, 0n];
  let Q = toExt(P);
  let n = k;
  while (n > 0n) {
    if (n & 1n) R = extAdd(R, Q);
    Q = extDouble(Q);
    n >>= 1n;
  }
  return fromExt(R);
}
export function add(P: Point, Q: Point): Point {
  return fromExt(extAdd(toExt(P), toExt(Q)));
}
export const eqPoint = (P: Point, Q: Point) => P[0] === Q[0] && P[1] === Q[1];

const primeOrderCache = new Set<string>();
/**
 * Object-form point validation (Dave #8): coordinates must be canonical field
 * elements, on the curve, non-identity, and in the prime-order subgroup.
 * Without this, an off-curve / small-subgroup viewPub confines the ECDH
 * shared secret to a tiny set an attacker can brute-force, and the note is
 * burned for the intended receiver. String addresses already enforce this
 * via unpackPoint; object-form {ownerPub, viewPub} inputs must too.
 */
export function isPrimeOrderPoint(P: unknown): P is Point {
  if (!Array.isArray(P) || P.length !== 2) return false;
  const [x, y] = P;
  if (typeof x !== "bigint" || typeof y !== "bigint") return false;
  if (x < 0n || x >= p || y < 0n || y >= p) return false;
  const key = x + ":" + y;
  if (primeOrderCache.has(key)) return true;
  const x2 = (x * x) % p, y2 = (y * y) % p;
  if (mod(A * x2 + y2) !== mod(1n + D * x2 * y2)) return false; // off-curve
  if (eqPoint([x, y], IDENTITY)) return false;
  if (!eqPoint(mul([x, y], SUBORDER), IDENTITY)) return false; // small subgroup / cofactor component
  if (primeOrderCache.size >= 8192) primeOrderCache.clear();
  primeOrderCache.add(key);
  return true;
}

/** 32 bytes: y little-endian, top bit = sign of x (circomlib packPoint format). */
export function packPoint(P: Point): Uint8Array {
  const b = toLE(P[1], 32);
  if (isNegative(P[0])) b[31] |= 0x80;
  return b;
}

/** Strict unpack: returns null for anything that isn't a canonical, non-identity, prime-order point. */
const unpackCache = new Map<string, Point | null>();

export function unpackPoint(b: Uint8Array): Point | null {
  if (b.length !== 32) return null;
  // Trial decryption unpacks the same ephemeral points repeatedly (every scan,
  // every quote). Unpacking includes a subgroup check (a full scalar mul), so
  // cache by the public packed bytes; results are immutable.
  const cacheKey = Buffer.from(b).toString("hex");
  const hit = unpackCache.get(cacheKey);
  if (hit !== undefined) return hit;
  const result = unpackPointUncached(b);
  if (unpackCache.size >= 8192) unpackCache.clear();
  unpackCache.set(cacheKey, result);
  return result;
}

function unpackPointUncached(b: Uint8Array): Point | null {
  const c = Uint8Array.from(b);
  const sign = (c[31] & 0x80) !== 0;
  c[31] &= 0x7f;
  const y = fromLE(c);
  if (y >= p) return null;
  const y2 = (y * y) % p;
  const den = mod(A - D * y2);
  if (den === 0n) return null;
  let x = sqrt(mod(1n - y2) * inv(den));
  if (x === null) return null;
  if (x === 0n && sign) return null; // non-canonical sign
  if (isNegative(x) !== sign) x = mod(-x);
  const P: Point = [x, y];
  if (!inCurve(P)) return null;
  if (eqPoint(P, IDENTITY)) return null;
  if (!eqPoint(mul(P, SUBORDER), IDENTITY)) return null;
  return P;
}

/** Uniform scalar in [1, l): 48 random bytes mod l, retry on 0. */
export function randomScalar(): bigint {
  for (;;) {
    const b = new Uint8Array(48);
    crypto.getRandomValues(b);
    const k = fromLE(b) % SUBORDER;
    if (k !== 0n) return k;
  }
}
