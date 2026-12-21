import { test } from "node:test";
import assert from "node:assert/strict";
import { hatOf, landingFor, TOP_OF } from "./hats.ts";

test("each screen belongs to one hat, shared screens to none", () => {
  for (const v of TOP_OF.business) assert.equal(hatOf(v), "business");
  for (const v of ["home", "pay", "send", "withdraw", "split", "request", "cash"]) assert.equal(hatOf(v), "personal");
  for (const v of ["settings", "handle", "phone", "more"]) assert.equal(hatOf(v), null);
});

test("switching lands where you were in that hat", () => {
  assert.equal(landingFor("business", "merchant"), "merchant");
  assert.equal(landingFor("personal", "activity"), "activity");
});

test("switching never lands on a screen from the other hat or a sub-screen", () => {
  assert.equal(landingFor("business", "home"), "pos");
  assert.equal(landingFor("personal", "send"), "home");
  assert.equal(landingFor("personal", null), "home");
  assert.equal(landingFor("business", "garbage"), "pos");
});

test("pay several people stays in the personal wallet, payroll in business", () => {
  assert.equal(hatOf("split"), "personal");
  assert.equal(hatOf("payroll"), "business");
});
