import assert from "node:assert/strict";
import { advanceStep, createInitialState, summarizeState } from "../src/model.mjs";

const state = advanceStep(createInitialState(), {
  demand: [{ origin: "north", destination: "market", count: 25 }],
});
const summary = summarizeState(state);

assert.equal(summary.step, 1);
assert.equal(summary.waiting, 7);
assert.equal(state.history[0].boarded, 18);
console.log("Transport network build smoke check passed.");
