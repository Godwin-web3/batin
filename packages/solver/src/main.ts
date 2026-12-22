// Starts the cross-chain claim solver. See README.md for env vars.
// TESTNET ONLY. Unaudited. Batin-operated solver (not trustless).
import { randomBytes } from "node:crypto";
import { loadConfig } from "./config.ts";
import { assertKeySeparation } from "./keys.ts";
import { buildSolver, rolesInUse, buildBaseRelay, buildElysiumRelay, buildBnbRelay, buildCeloRelay, buildRobinhoodRelay, buildStellarRelay, buildShieldRequester, buildShieldAddresses, createSolverServer } from "./server.ts";

const config = loadConfig();
if (!config.hmacSecret) {
  if (!config.demoMode) {
    console.error("SOLVER_HMAC_SECRET is required outside demo mode. Set it in the environment.");
    process.exit(1);
  }
  config.hmacSecret = randomBytes(32).toString("hex");
  console.warn("DEMO MODE: generated an ephemeral SOLVER_HMAC_SECRET. Quotes will not verify after a restart.");
}

assertKeySeparation(config.keys, rolesInUse(config)); // full gate incl. sweeper, before anything starts
const solver = await buildSolver(config);
solver.startWorker();
const baseRelay = buildBaseRelay(config);
const elysiumRelay = buildElysiumRelay(config);
const bnbRelay = buildBnbRelay(config);
const celoRelay = buildCeloRelay(config);
const robinhoodRelay = buildRobinhoodRelay(config);
const server = createSolverServer({
  config, solver,
  baseRelay, elysiumRelay, bnbRelay, celoRelay, robinhoodRelay,
  stellarRelay: buildStellarRelay(config), // null unless PRIVATE_STELLAR=1
  shieldRequester: buildShieldRequester(config),
  shieldAddresses: buildShieldAddresses(config, { base: baseRelay, elysium: elysiumRelay, bnb: bnbRelay, celo: celoRelay, robinhood: robinhoodRelay }),
});
server.listen(config.port, config.host, () => {
  console.log(
    `Batin cross-chain solver listening on http://${config.host}:${config.port} ` +
      `(demoMode=${config.demoMode}, payoutMode=${config.payoutMode}, watcherMode=${config.watcherMode})`,
  );
  console.log("Testnet only. Unaudited. Batin-operated solver; not trustless.");
});
