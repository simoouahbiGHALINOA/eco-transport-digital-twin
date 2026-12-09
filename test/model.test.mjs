import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { advanceStep, createInitialState, runScenario, summarizeState } from "../src/model.mjs";

test("the Pages demo uses the same model implementation", async () => {
  const runtime = await readFile(new URL("../src/model.mjs", import.meta.url), "utf8");
  const browser = await readFile(new URL("../docs/src/model.mjs", import.meta.url), "utf8");
  assert.equal(browser, runtime);
});

test("vehicles move on the fixed route and board only up to capacity", () => {
  const initial = createInitialState();
  const next = advanceStep(initial, {
    demand: [{ origin: "north", destination: "market", count: 25 }],
  });

  assert.equal(next.vehicles[0].location, "north");
  assert.deepEqual(next.vehicles[0].manifest, [{ destination: "market", count: 18 }]);
  assert.deepEqual(next.waiting, [{ origin: "north", destination: "market", count: 7 }]);
  assert.equal(next.history[0].boarded, 18);
  assert.equal(initial.step, 0);
});

test("edge closures delay vehicles until a scenario explicitly resolves them", () => {
  const first = advanceStep(createInitialState(), {
    demand: [{ origin: "north", destination: "market", count: 5 }],
  });
  const second = advanceStep(first, {
    incidentActions: [{
      action: "activate",
      incident: { id: "roadworks", type: "edge_closure", target: "north-loop:north>market" },
    }],
  });

  assert.equal(second.vehicles[0].location, "north");
  assert.deepEqual(second.history[1].delayed, [{
    vehicleId: "bus-01",
    reason: "edge_closure",
    edgeId: "north-loop:north>market",
  }]);

  const third = advanceStep(second, { incidentActions: [{ action: "resolve", id: "roadworks" }] });
  assert.equal(third.vehicles[0].location, "market");
  assert.equal(third.history[2].alighted, 5);
  assert.equal(third.incidents.length, 0);
});

test("vehicle outages and demand surges have deterministic step effects", () => {
  const initial = createInitialState();
  const state = advanceStep(initial, {
    incidentActions: [
      { action: "activate", incident: { id: "bus-repair", type: "vehicle_outage", target: "bus-01" } },
      {
        action: "activate",
        incident: {
          id: "event-crowd",
          type: "demand_surge",
          origin: "north",
          destination: "market",
          countPerStep: 4,
        },
      },
    ],
  });

  assert.equal(state.vehicles[0].location, "depot");
  assert.equal(state.waiting.reduce((sum, request) => sum + request.count, 0), 4);
  assert.equal(state.history[0].delayed[0].reason, "vehicle_outage");
});

test("scenario replay is deterministic and rejects unbounded plans", () => {
  const scenario = [
    { demand: [{ origin: "north", destination: "market", count: 25 }] },
    { incidentActions: [{ action: "activate", incident: { id: "closure", type: "edge_closure", target: "north-loop:north>market" } }] },
    { incidentActions: [{ action: "resolve", id: "closure" }] },
  ];
  const first = runScenario(createInitialState(), scenario);
  const second = runScenario(createInitialState(), scenario);

  assert.deepEqual(first, second);
  assert.equal(summarizeState(first).capacity, 30);
  assert.throws(() => runScenario(createInitialState(), Array(101).fill({})), /at most 100/);
  assert.throws(
    () => advanceStep(createInitialState(), { demand: [{ origin: "depot", destination: "north", count: 1001 }] }),
    /demand count/,
  );
});
