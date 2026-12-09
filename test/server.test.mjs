import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createApp } from "../src/server.mjs";
import { createInitialState } from "../src/model.mjs";

class MemoryStore {
  constructor() {
    this.database = { version: 1, twinState: createInitialState(), legacyVehicles: [] };
  }

  async read() {
    return structuredClone(this.database);
  }

  async write(database) {
    this.database = structuredClone(database);
  }
}

async function withServer(run) {
  const server = createApp({ store: new MemoryStore() }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

test("API advances and persists bounded multi-step scenarios", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/twin/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        steps: [
          { demand: [{ origin: "north", destination: "market", count: 25 }] },
          { incidentActions: [{ action: "activate", incident: { id: "works", type: "edge_closure", target: "north-loop:north>market" } }] },
        ],
      }),
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.summary.step, 2);
    assert.equal(result.summary.activeIncidents, 1);
    assert.equal(result.state.vehicles[0].location, "north");

    const current = await fetch(`${baseUrl}/api/twin`).then((res) => res.json());
    assert.deepEqual(current, result);
  });
});

test("invalid scenarios return a client error without changing the twin", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/twin/step`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ demand: [{ origin: "unknown", destination: "market", count: 1 }] }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /known stops/);

    const current = await fetch(`${baseUrl}/api/twin`).then((res) => res.json());
    assert.equal(current.summary.step, 0);
    assert.equal(current.summary.waiting, 0);
  });
});

test("legacy vehicle endpoints remain available and reject duplicates", async () => {
  await withServer(async (baseUrl) => {
    const created = await fetch(`${baseUrl}/vehicles`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "fleet-record-1", status: "active" }),
    });
    assert.equal(created.status, 201);

    const duplicate = await fetch(`${baseUrl}/vehicles`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "fleet-record-1", status: "active" }),
    });
    assert.equal(duplicate.status, 409);

    const list = await fetch(`${baseUrl}/vehicles`).then((res) => res.json());
    assert.equal(list.records.length, 1);
  });
});
