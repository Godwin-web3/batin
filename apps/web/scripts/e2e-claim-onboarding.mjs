// Claim-link onboarding on a phone with no wallet: open link -> Start -> passkey -> wallet -> claim attempt.
// Uses an ALREADY-CLAIMED test link (LINK_FILE), so it spends no gas: the expected end is "Already claimed."
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const BASE = process.env.BASE ?? "https://batin.vercel.app";
const OUT = new URL("../e2e-results/onboarding/", import.meta.url).pathname; mkdirSync(OUT, { recursive: true });
const link = readFileSync(process.env.LINK_FILE ?? "/workspace/sei-private-pay-keys/e2e-web/link.txt", "utf8").trim();
const url = BASE + "/c" + link.slice(link.indexOf("#"));
const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page); await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true } });
const res = { at: new Date().toISOString() };
await page.goto(url);
await page.getByRole("button", { name: "Start" }).waitFor({ timeout: 60_000 });
res.hashStripped = !page.url().includes("#");
await page.screenshot({ path: OUT + "claim-01-start.png" });
await page.getByRole("button", { name: "Start" }).click();
await page.getByText(/Already claimed\.|It.s yours, privately\.|Not in the pool yet\./).first().waitFor({ timeout: 180_000 });
res.outcome = (await page.locator(".result .big").first().innerText()).trim();
await page.screenshot({ path: OUT + "claim-02-result.png" });
writeFileSync(OUT + "claim-onboarding.json", JSON.stringify(res, null, 2));
console.log(JSON.stringify(res));
await b.close();
