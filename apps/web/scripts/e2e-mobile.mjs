// Headless mobile e2e against a deployed Batin (testnet only). Prints only public data (addresses, tx hashes).
// BASE=https://batin.vercel.app node scripts/e2e-mobile.mjs
// Test secrets (passphrases, backup files) go to SECRETS_DIR, outside the repo.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";

const BASE = process.env.BASE ?? "https://batin.vercel.app";
const OUT = new URL("../e2e-results/", import.meta.url).pathname;
const SHOTS = OUT + "screens/";
const SECRETS = process.env.SECRETS_DIR ?? "/workspace/sei-private-pay-keys/e2e-web/";
const DEPLOYER = readFileSync("/workspace/sei-private-pay-keys/deployer-testnet.address", "utf8").trim();
const ONLY = (process.env.ONLY ?? "").split(",").filter(Boolean);
mkdirSync(SHOTS, { recursive: true }); mkdirSync(SECRETS, { recursive: true, mode: 0o700 });

const UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const results = { base: BASE, startedAt: new Date().toISOString(), viewport: "390x844", steps: [], txs: {}, notes: [] };
const save = () => writeFileSync(OUT + "mobile-e2e.json", JSON.stringify(results, null, 2));
const step = (name, data = {}) => { results.steps.push({ name, at: new Date().toISOString(), ...data }); save(); log("✓", name, JSON.stringify(data)); };
const tx = (k, h) => { if (h) { results.txs[k] = h; save(); } };

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });

async function phone(name, { prf = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA, acceptDownloads: true });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") results.notes.push(`[${name} console] ${m.text().slice(0, 300)}`); });
  page.on("pageerror", (e) => results.notes.push(`[${name} pageerror] ${String(e).slice(0, 300)}`));
  let authenticator = null;
  if (prf) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    try {
      authenticator = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true } });
    } catch (e) {
      results.notes.push(`virtual authenticator with PRF failed: ${e.message}`);
      authenticator = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    }
  }
  return { ctx, page, authenticator };
}

const shot = async (page, n) => { await page.waitForTimeout(250); await page.screenshot({ path: SHOTS + n + ".png" }); };
const btn = (page, name) => page.getByRole("button", { name, exact: false });
const txHashesOnPage = async (page) => (await page.locator('a[href*="/tx/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href").split("/tx/")[1]))).filter(Boolean);

async function waitHeading(page, ok, bad, timeout = 240_000) {
  const okL = page.getByRole("heading", { name: ok });
  const badL = bad ? page.getByRole("heading", { name: bad }) : null;
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await okL.count()) return;
    if (badL && (await badL.count())) {
      const err = await page.locator(".steps [data-s=error] .d, .err, [role=alert]").allInnerTexts().catch(() => []);
      throw new Error(`reached "${bad}": ${err.join(" | ")}`);
    }
    await page.waitForTimeout(500);
  }
  throw new Error(`timeout waiting for "${ok}"`);
}

async function createWallet(page, who, pass, { passkey }) {
  await btn(page, "Create a wallet").click();
  await page.fill("#p1", pass); await page.fill("#p2", pass);
  await shot(page, `${who}-02-passphrase`);
  await btn(page, "Continue").click();
  await page.getByRole("heading", { name: "Unlock with a passkey?" }).waitFor();
  await shot(page, `${who}-03-passkey`);
  if (passkey) await btn(page, "Use a passkey").click(); else await btn(page, "Passphrase only").click();
  await page.getByRole("heading", { name: "Save your backup file now" }).waitFor({ timeout: 60_000 });
  const prfNote = await page.locator(".notice", { hasText: "PRF" }).count();
  await shot(page, `${who}-04-backup`);
  const [dl] = await Promise.all([page.waitForEvent("download"), btn(page, "Save backup file").click()]);
  const path = SECRETS + `${who}-backup.json`;
  await dl.saveAs(path);
  await btn(page, "Yes, it's saved").click();
  return { backup: path, prfFellBack: prfNote > 0 };
}

async function balances(page) {
  const rows = await page.locator(".balance .row").allInnerTexts();
  return rows.map((r) => r.replace(/\s+/g, " ").trim());
}
async function home(page) {
  for (let i = 0; i < 4 && !(await page.getByText("Hidden balance").count()); i++) {
    const back = page.getByRole("button", { name: "Back", exact: true });
    if (await back.count()) { await back.first().click(); await page.waitForTimeout(400); }
    else break;
  }
  if (!(await page.getByText("Hidden balance").count()) && !(await page.getByRole("heading", { name: "Locked." }).count()) && !page.url().endsWith("/app")) await page.goto(BASE + "/app");
  await page.getByText("Hidden balance").first().waitFor({ timeout: 60_000 });
}
async function syncUntil(page, pred, timeout = 120_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const b = await balances(page);
    if (pred(b)) return b;
    const s = page.locator(".syncline button");
    if (await s.isEnabled().catch(() => false)) await s.click().catch(() => {});
    await page.waitForTimeout(4000);
  }
  throw new Error("balance never matched: " + (await balances(page)).join(" / "));
}
function fund(to, sei, usdc) {
  const out = execFileSync("node", [new URL("./fund-testnet.mjs", import.meta.url).pathname, to, sei, usdc], { encoding: "utf8" });
  const hs = [...out.matchAll(/(SEI|USDC) [\d.]+ (0x[0-9a-f]{64})/g)].map((m) => [m[1], m[2]]);
  return Object.fromEntries(hs);
}
async function deposit(page, who, asset, amount, { hold = false, tag }) {
  await home(page);
  await btn(page, "Add").first().click();
  await page.getByRole("group", { name: "Asset" }).getByRole("button", { name: asset }).click();
  await page.fill("#amt", amount);
  if (hold) { await page.locator("summary", { hasText: "Testnet options" }).click(); await page.getByLabel(/Don.t ask for approval yet/).check(); }
  await shot(page, `${who}-${tag}-form`);
  const t0 = Date.now();
  await page.getByRole("button", { name: new RegExp(`^Deposit ${amount.replace(".", "\\.")} ${asset}`) }).click();
  await waitHeading(page, hold ? "Deposit pending" : "In your hidden balance", "Deposit stopped");
  await shot(page, `${who}-${tag}-done`);
  const hs = await txHashesOnPage(page);
  await btn(page, "Done").click();
  return { hash: hs[0], seconds: Math.round((Date.now() - t0) / 1000) };
}

let passA = "alice-" + randomBytes(9).toString("base64url");
const RESUME = process.env.RESUME_DIR;
const passB = RESUME ? JSON.parse(readFileSync(RESUME + "/passphrases.json", "utf8")).bob : "bob-" + randomBytes(9).toString("base64url");
writeFileSync(SECRETS + "passphrases.json", JSON.stringify({ alice: passA, bob: passB }), { mode: 0o600 });

try {
  // ------------------------------------------------------------- Alice: create with passkey (virtual PRF authenticator)
  // Passkey phase (no chain cost): create with a virtual PRF authenticator, lock, unlock with the passkey.
  if (!RESUME) {
    const P = await phone("passkey", { prf: true });
    await P.page.goto(BASE + "/app"); await P.page.getByRole("button", { name: "Create a wallet" }).waitFor();
    await shot(P.page, "app-01-welcome");
    const pk = await createWallet(P.page, "passkey", "pk-" + randomBytes(9).toString("base64url"), { passkey: true });
    await home(P.page);
    await shot(P.page, "app-05-home-empty");
    await P.page.getByRole("button", { name: "Settings" }).click();
    await btn(P.page, "Lock now").click();
    await P.page.getByRole("heading", { name: "Locked." }).waitFor();
    await shot(P.page, "app-06-locked");
    const hasPk = await P.page.getByRole("button", { name: "Unlock with passkey" }).count();
    if (hasPk) await btn(P.page, "Unlock with passkey").click();
    await P.page.getByRole("button", { name: "Lock now" }).waitFor({ timeout: 60_000 });
    await home(P.page);
    step("passkey phone: create with PRF passkey → lock → unlock with passkey", { prfSealed: !pk.prfFellBack, unlockedViaPasskey: hasPk > 0 });
    await P.ctx.close();
  }

  const A = await phone("alice", { prf: true });
  await A.page.goto(BASE + "/app"); await A.page.getByRole("button", { name: "Create a wallet" }).waitFor();
  await shot(A.page, "alice-01-welcome");
  let a;
  if (process.env.ALICE_BACKUP) {
    passA = process.env.ALICE_PASS;
    await btn(A.page, "Restore from a backup file").click();
    await A.page.setInputFiles("#bf", process.env.ALICE_BACKUP);
    await A.page.fill("#rp", passA);
    await btn(A.page, "Restore").last().click();
    a = { backup: process.env.ALICE_BACKUP };
    await home(A.page);
    step("alice: restored existing test wallet from its backup file (reuses its funded funding account)");
  } else {
    a = await createWallet(A.page, "alice", passA, { passkey: true });
    await home(A.page);
    step("alice: wallet created", { passkeyPrf: !a.prfFellBack });
  }
  await shot(A.page, "alice-05-home");

  let B, b, t0;
  if (!process.env.ONLY_FINAL) {
  if (!RESUME) {
  // Funding account
  await btn(A.page, "Add").first().click();
  const entry = (await A.page.locator(".addr").first().innerText()).trim();
  await shot(A.page, "alice-06-add");
  await btn(A.page, "Back").click();
  if (!process.env.ALICE_BACKUP) {
    const f = fund(entry, "0.45", "1.5");
    tx("fund-entry-sei", f.SEI); tx("fund-entry-usdc", f.USDC);
    step("alice: funding account topped up from deployer", { entry, ...f });
  } else step("alice: funding account (funded earlier from the deployer)", { entry });

  // Shield SEI
  const d1 = await deposit(A.page, "alice", "SEI", "0.1", { tag: "07-deposit-sei" });
  tx("shield-sei-0.1", d1.hash); step("alice: shield 0.1 SEI → approved", d1);
  // Shield USDC
  const d2 = await deposit(A.page, "alice", "USDC", "1", { tag: "08-deposit-usdc" });
  tx("shield-usdc-1", d2.hash); step("alice: shield 1 USDC (approve + shield) → approved", d2);
  await home(A.page);
  const bA = await syncUntil(A.page, (b) => b.some((x) => /0\.1\b.*SEI/.test(x)) && b.some((x) => /1(\.0+)?\b.*USDC/.test(x)));
  await shot(A.page, "alice-09-home-balance");
  step("alice: hidden balance", { balances: bA });

  // Refund path: deposit held pending, then refund
  const d3 = await deposit(A.page, "alice", "SEI", "0.05", { hold: true, tag: "10-deposit-held" });
  tx("shield-sei-0.05-held", d3.hash); step("alice: shield 0.05 SEI held pending", d3);
  await home(A.page);
  await btn(A.page, "All activity").click();
  await A.page.getByText("pending", { exact: true }).first().waitFor({ timeout: 90_000 }).catch(async () => { await A.page.getByRole("button", { name: "Sync" }).click(); await A.page.getByText("pending", { exact: true }).first().waitFor({ timeout: 90_000 }); });
  await shot(A.page, "alice-11-activity-pending");
  await btn(A.page, "Refund").first().click();
  await A.page.getByText("refunded", { exact: true }).first().waitFor({ timeout: 120_000 }).catch(async () => { await A.page.getByRole("button", { name: "Sync" }).click(); await A.page.getByText("refunded", { exact: true }).first().waitFor({ timeout: 60_000 }); });
  const refundHash = (await A.page.locator(".list li").filter({ has: A.page.locator(".t", { hasText: /^Refund$/ }) }).locator('a[href*="/tx/"]').first().getAttribute("href", { timeout: 15_000 }).catch(() => null))?.split("/tx/")[1];
  tx("refund-0.05-sei", refundHash);
  await shot(A.page, "alice-12-activity-refunded");
  step("alice: ragequit refund of pending deposit", { hash: refundHash });
  await btn(A.page, "Back").click();

  // Payment link
  await home(A.page);
  await btn(A.page, "Send").first().click();
  await A.page.getByRole("group", { name: "Asset" }).getByRole("button", { name: "USDC" }).click();
  await A.page.fill("#amt", "0.5");
  await shot(A.page, "alice-13-send-link-form");
  t0 = Date.now();
  await btn(A.page, "Make link").click();
  await waitHeading(A.page, "Your link is ready", "Payment stopped");
  const linkHash = (await txHashesOnPage(A.page))[0];
  await shot(A.page, "alice-14-link-ready");
  await btn(A.page, "Copy").click();
  const linkUrl = await A.page.evaluate(() => navigator.clipboard.readText());
  if (!linkUrl.includes("/c#v1.")) throw new Error("copied text is not a link");
  writeFileSync(SECRETS + "link.txt", linkUrl, { mode: 0o600 });
  tx("link-0.5-usdc", linkHash); step("alice: payment link 0.5 USDC (sponsored)", { hash: linkHash, seconds: Math.round((Date.now() - t0) / 1000), linkOrigin: new URL(linkUrl).origin });
  await btn(A.page, "Done").click();

  // ------------------------------------------------------------- Bob: open link, create wallet (passphrase only), auto-claim
  B = await phone("bob");
  await B.page.goto(linkUrl);
  await B.page.getByRole("button", { name: "Create a wallet" }).waitFor();
  const urlAfter = B.page.url();
  if (urlAfter.includes("#")) results.notes.push("link fragment still in URL after open: " + urlAfter.split("#")[0] + "#…");
  await shot(B.page, "bob-01-claim-welcome");
  b = await createWallet(B.page, "bob", passB, { passkey: false });
  t0 = Date.now();
  await B.page.getByText("It's yours, privately.").waitFor({ timeout: 240_000 }).catch(async (e) => { await shot(B.page, "bob-ERR-claim"); throw e; });
  const claimHash = (await txHashesOnPage(B.page))[0];
  await shot(B.page, "bob-02-claimed");
  tx("claim-0.5-usdc", claimHash); step("bob: opened link on fresh phone, created wallet, gasless claim", { hash: claimHash, seconds: Math.round((Date.now() - t0) / 1000), fragmentStripped: !urlAfter.includes("#") });

  // Second open of the same link (race R1: already claimed)
  const C0 = await phone("carol");
  await C0.page.goto(linkUrl);
  await C0.page.getByRole("button", { name: "Create a wallet" }).waitFor();
  await createWallet(C0.page, "carol", "carol-" + randomBytes(9).toString("base64url"), { passkey: false });
  await C0.page.getByText("Already claimed.").waitFor({ timeout: 180_000 });
  await shot(C0.page, "carol-01-already-claimed");
  step("carol: same link again → already claimed, nothing spent");
  await C0.ctx.close();

  await B.page.getByRole("link", { name: "Open your wallet" }).click();
  } else {
    // Resume after an interrupted run: restore Alice (above) and Bob from their saved backup files.
    B = await phone("bob");
    b = { backup: RESUME + "/bob-backup.json" };
    await B.page.goto(BASE + "/app");
    await btn(B.page, "Restore from a backup file").click();
    await B.page.setInputFiles("#bf", b.backup);
    await B.page.fill("#rp", passB);
    await btn(B.page, "Restore").last().click();
    step("resume: restored alice and bob from the interrupted run's backup files", { resumeOf: RESUME.split("/").filter(Boolean).pop() });
  }
  // Bob's address
  await home(B.page);
  await btn(B.page, "Receive").first().click();
  const bobAddr = (await B.page.getByLabel("Batin address").innerText()).replace(/\s+/g, "");
  await shot(B.page, "bob-03-receive");
  step("bob: batin1 address", { address: bobAddr.slice(0, 16) + "…" });
  await btn(B.page, "Back").click();

  // ------------------------------------------------------------- Alice pays Bob's batin1 address privately
  await home(A.page);
  await btn(A.page, "Send").first().click();
  await btn(A.page, "To an address").click();
  await A.page.getByRole("group", { name: "Asset" }).getByRole("button", { name: "USDC" }).click();
  await A.page.fill("#amt", "0.2");
  await A.page.fill("#to", bobAddr);
  t0 = Date.now();
  await btn(A.page, "Send privately").click();
  await waitHeading(A.page, "Sent privately", "Payment stopped");
  const payHash = (await txHashesOnPage(A.page))[0];
  await shot(A.page, "alice-15-sent-address");
  tx("pay-address-0.2-usdc", payHash); step("alice: private payment 0.2 USDC to batin1 (sponsored)", { hash: payHash, seconds: Math.round((Date.now() - t0) / 1000) });
  await btn(A.page, "Done").click();

  // ------------------------------------------------------------- Bob withdraws 0.6 USDC (two notes) to the deployer
  await home(B.page);
  const bB = await syncUntil(B.page, (bb) => bb.some((x) => /0\.7\b.*USDC/.test(x)));
  await shot(B.page, "bob-04-home-balance");
  step("bob: balance after claim + payment", { balances: bB });
  await btn(B.page, "Withdraw").first().click();
  await B.page.getByRole("group", { name: "Asset" }).getByRole("button", { name: "USDC" }).click();
  await B.page.fill("#amt", "0.6");
  await B.page.fill("#wto", DEPLOYER);
  await shot(B.page, "bob-05-withdraw-form");
  t0 = Date.now();
  await btn(B.page, "Withdraw").last().click();
  await waitHeading(B.page, "Withdrawn", "Withdrawal stopped");
  const unHash = (await txHashesOnPage(B.page))[0];
  await shot(B.page, "bob-06-withdrawn");
  tx("unshield-0.6-usdc", unHash); step("bob: unshield 0.6 USDC + 0.05 fee via relayer", { hash: unHash, seconds: Math.round((Date.now() - t0) / 1000) });
  await btn(B.page, "Done").click();

  // ------------------------------------------------------------- Recovery: Bob restores on a new phone from the backup file
  const R = await phone("bob-restored");
  await R.page.goto(BASE + "/app");
  await btn(R.page, "Restore from a backup file").click();
  await R.page.setInputFiles("#bf", b.backup);
  await R.page.fill("#rp", passB);
  await shot(R.page, "restore-01-form");
  t0 = Date.now();
  await btn(R.page, "Restore").last().click();
  await home(R.page);
  const bR = await syncUntil(R.page, (bb) => bb.some((x) => /0\.05\b.*USDC/.test(x)), 180_000);
  await shot(R.page, "restore-02-home");
  step("bob (new phone): restored from backup + scan", { balances: bR, seconds: Math.round((Date.now() - t0) / 1000) });
  await R.ctx.close();

  } // ONLY_FINAL
  // ------------------------------------------------------------- Alice: lock, unlock with passkey, withdraw SEI
  await home(A.page);
  await A.page.getByRole("button", { name: "Settings" }).click();
  await btn(A.page, "Lock now").click();
  await A.page.getByRole("heading", { name: "Locked." }).waitFor();
  await shot(A.page, "alice-16-locked");
  const pk = await A.page.getByRole("button", { name: "Unlock with passkey" }).count();
  let via = "passphrase";
  if (pk) {
    await btn(A.page, "Unlock with passkey").click();
    via = "passkey";
    if (!(await A.page.getByRole("button", { name: "Lock now" }).waitFor({ timeout: 15_000 }).then(() => true).catch(() => false))) {
      results.notes.push("restored wallet: its passkey isn't on this (new) device, app showed 'cancelled or timed out' and offered the passphrase, as designed");
      await shot(A.page, "alice-16b-passkey-missing");
      via = "passphrase (passkey from the backup isn't on this device)";
    }
  }
  if (via !== "passkey") { await A.page.fill("#up", passA); await btn(A.page, "Unlock with passphrase").click(); }
  await A.page.getByRole("button", { name: "Lock now" }).waitFor({ timeout: 60_000 });
  await home(A.page);
  step("alice: lock + unlock", { via });
  await btn(A.page, "Withdraw").first().click();
  await A.page.getByRole("group", { name: "Asset" }).getByRole("button", { name: "SEI" }).click();
  await A.page.fill("#amt", "0.05");
  await A.page.fill("#wto", DEPLOYER);
  t0 = Date.now();
  await btn(A.page, "Withdraw").last().click();
  await waitHeading(A.page, "Withdrawn", "Withdrawal stopped");
  const unA = (await txHashesOnPage(A.page))[0];
  tx("unshield-0.05-sei", unA); step("alice: unshield 0.05 SEI + 0.01 fee via relayer", { hash: unA, seconds: Math.round((Date.now() - t0) / 1000) });
  await btn(A.page, "Done").click();
  await home(A.page);
  await btn(A.page, "All activity").click();
  await shot(A.page, "alice-17-activity");
  results.ok = true;
} catch (e) {
  results.ok = false; results.error = String(e?.message ?? e).slice(0, 800);
  for (const [i, c] of browser.contexts().entries()) for (const [j, pg] of c.pages().entries()) await pg.screenshot({ path: SHOTS + `FAIL-${i}-${j}.png` }).catch(() => {});
  log("FAILED", results.error);
} finally {
  results.finishedAt = new Date().toISOString(); save();
  await browser.close();
}
