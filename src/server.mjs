import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  advanceStep,
  createInitialState,
  MAX_SCENARIO_STEPS,
  runScenario,
  summarizeState,
} from "./model.mjs";

const port = Number(process.env.PORT ?? 4173);
const dataDirectory = path.resolve(process.env.ECO_DATA_DIR ?? ".data");
const dataFile = path.join(dataDirectory, "transport-digital-twin.json");
const MAX_BODY_BYTES = 32 * 1024;

function newDatabase() {
  return { version: 1, twinState: createInitialState(), legacyVehicles: [] };
}

const fileStore = {
  async read() {
    await mkdir(dataDirectory, { recursive: true });
    try {
      const stored = JSON.parse(await readFile(dataFile, "utf8"));
      if (Array.isArray(stored)) {
        return { ...newDatabase(), legacyVehicles: stored };
      }
      if (!stored || typeof stored !== "object") throw new Error("stored database is invalid");
      return {
        version: 1,
        twinState: stored.twinState ?? createInitialState(),
        legacyVehicles: Array.isArray(stored.legacyVehicles) ? stored.legacyVehicles : [],
      };
    } catch (error) {
      if (error.code === "ENOENT") return newDatabase();
      throw error;
    }
  },
  async write(database) {
    await mkdir(dataDirectory, { recursive: true });
    const temporaryFile = `${dataFile}.tmp`;
    await writeFile(temporaryFile, JSON.stringify(database, null, 2), "utf8");
    await rename(temporaryFile, dataFile);
  },
};

function send(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      const error = new Error(`request body exceeds ${MAX_BODY_BYTES} bytes`);
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (bytes === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("request body must be valid JSON");
    error.statusCode = 400;
    throw error;
  }
}

function validateLegacyVehicle(value) {
  if (!value || typeof value.id !== "string" || !value.id.trim()) {
    throw new Error("id is required");
  }
  if (typeof value.status !== "string" || !value.status.trim()) {
    throw new Error("status is required");
  }
  return {
    ...value,
    id: value.id.trim(),
    status: value.status.trim(),
    createdAt: new Date().toISOString(),
  };
}

export function createApp({ store = fileStore } = {}) {
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/health") {
        return send(response, 200, { status: "ok", service: "eco-transport-digital-twin" });
      }
      if (url.pathname === "/vehicles") {
        const database = await store.read();
        if (request.method === "GET") return send(response, 200, { records: database.legacyVehicles });
        if (request.method === "POST") {
          const record = validateLegacyVehicle(await readBody(request));
          if (database.legacyVehicles.some((item) => item.id === record.id)) {
            return send(response, 409, { error: "id already exists" });
          }
          database.legacyVehicles.push(record);
          await store.write(database);
          return send(response, 201, record);
        }
      }
      if (url.pathname === "/api/twin" && request.method === "GET") {
        const database = await store.read();
        return send(response, 200, { state: database.twinState, summary: summarizeState(database.twinState) });
      }
      if (url.pathname === "/api/twin/step" && request.method === "POST") {
        const actions = await readBody(request);
        const database = await store.read();
        database.twinState = advanceStep(database.twinState, actions);
        await store.write(database);
        return send(response, 200, { state: database.twinState, summary: summarizeState(database.twinState) });
      }
      if (url.pathname === "/api/twin/run" && request.method === "POST") {
        const body = await readBody(request);
        if (!Array.isArray(body.steps) || body.steps.length > MAX_SCENARIO_STEPS) {
          return send(response, 400, { error: `steps must be an array with at most ${MAX_SCENARIO_STEPS} entries` });
        }
        const database = await store.read();
        database.twinState = runScenario(database.twinState, body.steps);
        await store.write(database);
        return send(response, 200, { state: database.twinState, summary: summarizeState(database.twinState) });
      }
      return send(response, 404, { error: "not found" });
    } catch (error) {
      return send(response, error.statusCode ?? 400, {
        error: error instanceof Error ? error.message : "invalid request",
      });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  createApp().listen(port, "127.0.0.1", () => {
    console.log(`eco-transport-digital-twin listening on http://127.0.0.1:${port}`);
  });
}
