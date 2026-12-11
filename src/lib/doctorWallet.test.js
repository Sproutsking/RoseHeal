import test from "node:test";
import assert from "node:assert/strict";
import { maxWithdrawableBalance } from "./doctorWallet.js";

test("leaves the configured standby reserve in the wallet", () => {
  assert.equal(maxWithdrawableBalance(100000, 1600), 98400);
});

test("returns zero when the wallet cannot cover the reserve", () => {
  assert.equal(maxWithdrawableBalance(1500, 1600), 0);
});

test("returns zero for invalid values", () => {
  assert.equal(maxWithdrawableBalance("invalid", 1600), 0);
});
