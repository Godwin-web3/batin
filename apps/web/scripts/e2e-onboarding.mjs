// Phone-size e2e for the one-tap onboarding (testnet only). Prints only public data (addresses, tx hashes).
// BASE=https://batin.vercel.app node scripts/e2e-onboarding.mjs        (PHASES=nonprf,passkey,restore to pick)
// Secrets (backup files, passphrases) go to SECRETS_DIR, outside the repo.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";

const BASE = process.env.BASE ?? "https://batin.vercel.app";
const OUT = new URL("../e2e-results/onboarding/", import.meta.url).pathname;
const SECRETS = process.env.SECRETS_DIR ?? "/workspace/sei-private-pay-keys/e2e-onboarding/";
const PHASES = (process.env.PHASES ?? "nonprf,passkey,restore").split(",");
const FUND_SEI = process.env.FUND_SEI ?? "0.15";
const FUND_USDC = process.env.FUND_USDC ?? "0.5";
mkdirSync(OUT, { recursive: true }); mkdirSync(SECRETS, { recursive: true, mode: 0o700 });

const UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const results = { base: BASE, startedAt: new Date().toISOString(), viewport: "390x844", steps: [], txs: {}, notes: [] };
const save = () => writeFileSync(OUT + "onboarding-e2e.json", JSON.stringify(results, null, 2));
const step = (name, data = {}) => { results.steps.push({ name, at: new Date().toISOString(), ...data }); save(); log("✓", name, JSON.stringify(data)); };
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });

async function phone(name, { authenticator } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: UA, acceptDownloads: true });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") results.notes.push(`[${name} console] ${m.text().slice(0, 300)}`); });
  page.on("pageerror", (e) => results.notes.push(`[${name} pageerror] ${String(e).slice(0, 300)}`));
  if (authenticator) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: authenticator === "prf" } });
  }
  return { ctx, page };
}
const shot = async (page, n) => { await page.waitForTimeout(300); const p = OUT + n + ".png"; await page.screenshot({ path: p }); return p; };
const btn = (page, name) => page.getByRole("button", { name, exact: false });
async function waitText(page, re, timeout = 300_000, bad) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.getByText(re).count()) return Date.now() - t0;
    if (bad && (await page.getByText(bad).count())) throw new Error("reached failure: " + (await page.locator("[role=alert]").allInnerTexts()).join(" | "));
    await page.waitForTimeout(500);
  }
  throw new Error(`timeout waiting for ${re}`);
}
function fund(to, sei, usdc) {
  const out = execFileSync("node", [new URL("./fund-testnet.mjs", import.meta.url).pathname, to, sei, usdc], { encoding: "utf8" });
  return Object.fromEntries([...out.matchAll(/(SEI|USDC) [\d.]+ (0x[0-9a-f]{64})/g)].map((m) => [m[1], m[2]]));
}
const depositHash = async (page) => (await page.locator('.fund .notice a[href*="/tx/"]').first().getAttribute("href"))?.split("/tx/")[1];
const balances = async (page) => (await page.locator(".balance .row").allInnerTexts()).map((r) => r.replace(/\s+/g, " ").trim());

// a restore-only run reuses the saved backup and its passphrase; a new wallet gets a new one
const passBackup = PHASES.includes("passkey") ? "ada-" + randomBytes(9).toString("base64url") : JSON.parse(readFileSync(SECRETS + "passphrases.json", "utf8")).ada;
if (PHASES.includes("passkey")) {
  if (existsSync(SECRETS + "ada-backup.json")) throw new Error("SECRETS_DIR already holds a backup; use a fresh SECRETS_DIR so funded wallets are never overwritten");
  writeFileSync(SECRETS + "passphrases.json", JSON.stringify({ ada: passBackup }), { mode: 0o600 });
}
let backupPath = null;

try {
  if (PHASES.includes("nonprf")) {
    // A browser whose passkey has no PRF: Start must fall back to a passphrase with plain copy. No chain cost.
    const N = await phone("nonprf", { authenticator: "noprf" });
    await N.page.goto(BASE + "/app");
    await btn(N.page, "Start").click();
    const r = await Promise.race([
      N.page.getByRole("heading", { name: "Lock it with a passphrase" }).waitFor({ timeout: 60_000 }).then(() => "pass"),
      N.page.getByRole("heading", { name: "One more tap." }).waitFor({ timeout: 60_000 }).then(() => "tap"),
    ]);
    if (r === "tap") { await shot(N.page, "nonprf-01-one-more-tap"); await btn(N.page, "Finish with passkey").click(); await N.page.getByRole("heading", { name: "Lock it with a passphrase" }).waitFor({ timeout: 60_000 }); }
    const copy = (await N.page.locator(".notice").first().innerText()).replace(/\s+/g, " ");
    await shot(N.page, "nonprf-02-passphrase-fallback");
    const p = "np-" + randomBytes(9).toString("base64url");
    await N.page.fill("#p1", p); await N.page.fill("#p2", p);
    const t0 = Date.now();
    await btn(N.page, "Make my wallet").click();
    await N.page.getByText("Hidden balance").first().waitFor({ timeout: 90_000 });
    step("no-PRF passkey falls back to passphrase, wallet ready", { path: r === "tap" ? "create -> one more tap -> no PRF -> passphrase" : "create -> no PRF -> passphrase", copy, seconds: Math.round((Date.now() - t0) / 1000) });
    await N.ctx.close();
  }

  let A;
  if (PHASES.includes("passkey")) {
    A = await phone("ada", { authenticator: "prf" });
    const t0 = Date.now();
    await A.page.goto(BASE + "/app");
    await btn(A.page, "Start").waitFor();
    await shot(A.page, "ada-01-welcome");
    const tStart = Date.now();
    await btn(A.page, "Start").click();
    const r = await Promise.race([
      A.page.getByText("Hidden balance").first().waitFor({ timeout: 90_000 }).then(() => "home"),
      A.page.getByRole("heading", { name: "One more tap." }).waitFor({ timeout: 90_000 }).then(() => "tap"),
    ]);
    if (r === "tap") { await shot(A.page, "ada-02-one-more-tap"); await btn(A.page, "Finish with passkey").click(); await A.page.getByText("Hidden balance").first().waitFor({ timeout: 90_000 }); }
    const funding = (await A.page.getByTestId("funding-address").innerText()).trim();
    await A.page.waitForTimeout(1500);
    await shot(A.page, "ada-03-home-new");
    step("one-tap start: Start -> passkey -> wallet ready", { taps: r === "tap" ? 2 : 1, msFromTap: Date.now() - tStart, msFromLoad: Date.now() - t0, funding });

    // SEI arrives at the funding address -> moves to the private balance on its own
    const f1 = fund(funding, FUND_SEI, "0");
    step("sent SEI to the funding address (plain transfer, from the deployer)", { amount: FUND_SEI, hash: f1.SEI });
    const tm = Date.now();
    await waitText(A.page, /Moving to your private balance/, 90_000);
    await A.page.waitForTimeout(2500);
    await shot(A.page, "ada-04-moving");
    await waitText(A.page, /is now private\./, 300_000, /didn.t finish/);
    const h1 = await depositHash(A.page);
    results.txs.autoDepositSEI = h1;
    await shot(A.page, "ada-05-private");
    step("auto-deposit SEI: received -> moving -> private", { hash: h1, seconds: Math.round((Date.now() - tm) / 1000), balances: await balances(A.page) });

    // backup nudge after the first deposit
    await A.page.getByText("Your wallet has money in it now. Save a backup.").waitFor({ timeout: 30_000 });
    await A.page.getByRole("region", { name: "Back up your wallet" }).scrollIntoViewIfNeeded();
    await shot(A.page, "ada-06-backup-nudge");
    await btn(A.page, "Not now").click();
    const goneAfterDismiss = (await A.page.getByText("Save a backup.").count()) === 0;
    await A.page.reload();
    await btn(A.page, "Unlock with passkey").click();
    await A.page.getByText("Hidden balance").first().waitFor({ timeout: 60_000 });
    await A.page.waitForTimeout(1500);
    const stillHiddenSameSession = (await A.page.getByText("Save a backup.").count()) === 0;
    step("passkey unlock after reload (same phone)", {});
    // a new session (sessionStorage cleared, as when the browser restarts) shows it again
    await A.page.evaluate(() => sessionStorage.clear());
    await A.page.reload();
    await btn(A.page, "Unlock with passkey").click();
    await A.page.getByText("Hidden balance").first().waitFor({ timeout: 60_000 });
    await A.page.getByText("Save a backup.").first().waitFor({ timeout: 30_000 });
    step("backup nudge: shown after first deposit, dismissible, back next session", { goneAfterDismiss, stillHiddenSameSession, backInNewSession: true });

    // save the backup from the nudge now, so no later failure can strand the test funds
    await btn(A.page, "Back up now").first().click();
    await A.page.fill("#bp1", passBackup); await A.page.fill("#bp2", passBackup);
    await shot(A.page, "ada-07-backup-passphrase");
    await btn(A.page, "Seal backup").click();
    await btn(A.page, "Save backup file").waitFor({ timeout: 60_000 });
    const [dl] = await Promise.all([A.page.waitForEvent("download"), btn(A.page, "Save backup file").click()]);
    backupPath = SECRETS + "ada-backup.json";
    await dl.saveAs(backupPath);
    await btn(A.page, "Yes, it's saved").click();
    await A.page.waitForTimeout(500);
    step("backup saved from the nudge (passphrase added, file exported via share sheet / download)", { nudgeGone: (await A.page.getByText("Save a backup.").count()) === 0 });

    // USDC arrives with too little SEI for gas -> sponsored gas -> private (before the backup, so the nudge reappears)
    const f2 = fund(funding, "0", FUND_USDC);
    step("sent USDC only to the funding address", { amount: FUND_USDC, hash: f2.USDC });
    const tu = Date.now();
    const sawGas = await waitText(A.page, /testnet sponsor|Moving to your private balance/, 120_000).then(async () => (await A.page.getByText(/testnet sponsor/).count()) > 0);
    if (sawGas) await shot(A.page, "ada-08-sponsored-gas");
    await waitText(A.page, /USDC is now private\./, 360_000, /didn.t finish|sponsor is out|sponsored gas\./);
    const h2 = await depositHash(A.page);
    results.txs.autoDepositUSDC = h2;
    await shot(A.page, "ada-09-usdc-private");
    step("auto-deposit USDC with sponsored gas", { sawSponsorStep: sawGas, hash: h2, seconds: Math.round((Date.now() - tu) / 1000), balances: await balances(A.page) });

  }

  if (PHASES.includes("restore")) {
    if (!backupPath) backupPath = SECRETS + "ada-backup.json";
    // a different phone: no passkey for this wallet at all
    const B = await phone("ada-phone2", { authenticator: "prf" });
    await B.page.goto(BASE + "/app");
    await btn(B.page, "I have a backup file").click();
    await B.page.setInputFiles("#bf", backupPath);
    await B.page.fill("#rp", passBackup);
    await btn(B.page, "Restore").last().click();
    await B.page.getByText("Hidden balance").first().waitFor({ timeout: 90_000 });
    const t0 = Date.now();
    let bal = await balances(B.page);
    while (Date.now() - t0 < 120_000 && bal.every((x) => /^(0|—) /.test(x))) { await B.page.waitForTimeout(3000); bal = await balances(B.page); }
    const offer = (await B.page.getByText("Unlock with Face ID or your fingerprint?").count()) > 0;
    await shot(B.page, "phone2-01-restored");
    step("restore on a phone without the passkey: balance found by scan", { balances: bal, offersPasskeySetup: offer });
    // lock, then try the missing passkey
    await B.page.getByRole("button", { name: "Settings" }).click();
    await btn(B.page, "Lock now").click();
    await B.page.getByRole("heading", { name: "Locked." }).waitFor();
    await btn(B.page, "Try the passkey from your backup").click();
    await B.page.locator(".notice[role=alert]").first().waitFor({ timeout: 60_000 });
    const msg = (await B.page.locator(".notice[role=alert]").first().innerText()).replace(/\s+/g, " ");
    await shot(B.page, "phone2-02-missing-passkey");
    step("missing passkey: plain message and next step", { message: msg });
    await B.page.fill("#up", passBackup);
    await btn(B.page, "Unlock with passphrase").click();
    await B.page.getByText("Hidden balance").first().waitFor({ timeout: 60_000 });
    // set up a passkey on this phone, lock, unlock with it
    await btn(B.page, "Set up a passkey on this phone").first().click();
    const more = B.page.getByRole("button", { name: "One more tap to finish" });
    await B.page.waitForTimeout(1500);
    if (await more.count()) await more.first().click();
    await B.page.getByText("Passkey set up.").waitFor({ timeout: 30_000 });
    await B.page.getByRole("button", { name: "Settings" }).click();
    await btn(B.page, "Lock now").click();
    await btn(B.page, "Unlock with passkey").click();
    await B.page.getByText("Hidden balance").first().waitFor({ timeout: 60_000 });
    step("set up a passkey on the new phone, then one-tap unlock", {});
    await B.ctx.close();
  }
  results.ok = true;
} catch (e) {
  results.ok = false; results.error = String(e?.stack ?? e).slice(0, 1200);
  log("✗", results.error);
  for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: OUT + `fail-${Date.now()}.png` }).catch(() => {});
} finally {
  results.finishedAt = new Date().toISOString(); save();
  await browser.close();
}
