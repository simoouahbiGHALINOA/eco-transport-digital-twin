export const MAX_SCENARIO_STEPS = 100;
export const MAX_DEMAND_PER_REQUEST = 1000;

const stops = [
  { id: "depot", name: "Central Depot" },
  { id: "north", name: "North Exchange" },
  { id: "market", name: "Market Square" },
  { id: "south", name: "South Campus" },
];

const routes = [
  { id: "north-loop", name: "North Loop", stops: ["depot", "north", "market", "south"] },
];

export function createInitialState() {
  return {
    version: 1,
    step: 0,
    network: { stops: structuredClone(stops), routes: structuredClone(routes) },
    vehicles: [
      { id: "bus-01", routeId: "north-loop", capacity: 18, location: "depot", nextStopIndex: 1, manifest: [] },
      { id: "bus-02", routeId: "north-loop", capacity: 12, location: "market", nextStopIndex: 3, manifest: [] },
    ],
    waiting: [],
    incidents: [],
    history: [],
  };
}

function fail(message) {
  throw new Error(message);
}

function routeFor(state, vehicle) {
  return state.network.routes.find((route) => route.id === vehicle.routeId);
}

function edgeId(routeId, from, to) {
  return `${routeId}:${from}>${to}`;
}

function validateDemand(state, request) {
  const stopIds = new Set(state.network.stops.map((stop) => stop.id));
  if (!request || !stopIds.has(request.origin) || !stopIds.has(request.destination)) {
    fail("demand origin and destination must be known stops");
  }
  if (request.origin === request.destination) fail("demand origin and destination must differ");
  if (!Number.isInteger(request.count) || request.count < 1 || request.count > MAX_DEMAND_PER_REQUEST) {
    fail(`demand count must be an integer from 1 to ${MAX_DEMAND_PER_REQUEST}`);
  }
  return { origin: request.origin, destination: request.destination, count: request.count };
}

function applyIncidentActions(state, actions = []) {
  if (!Array.isArray(actions)) fail("incidentActions must be an array");
  for (const action of actions) {
    if (action?.action === "resolve") {
      const index = state.incidents.findIndex((incident) => incident.id === action.id);
      if (index < 0) fail(`incident not found: ${action.id}`);
      state.incidents.splice(index, 1);
      continue;
    }

    const incident = action?.incident;
    if (action?.action !== "activate" || !incident || typeof incident.id !== "string" || !incident.id.trim()) {
      fail("incident action must activate an incident or resolve an incident id");
    }
    if (state.incidents.some((item) => item.id === incident.id)) fail(`incident already active: ${incident.id}`);

    if (incident.type === "vehicle_outage") {
      if (!state.vehicles.some((vehicle) => vehicle.id === incident.target)) fail("outage target must be a known vehicle");
      state.incidents.push({ id: incident.id, type: incident.type, target: incident.target });
    } else if (incident.type === "edge_closure") {
      const validEdges = new Set();
      for (const route of state.network.routes) {
        route.stops.forEach((from, index) => {
          validEdges.add(edgeId(route.id, from, route.stops[(index + 1) % route.stops.length]));
        });
      }
      if (!validEdges.has(incident.target)) fail("closure target must be a directed edge on a known route");
      state.incidents.push({ id: incident.id, type: incident.type, target: incident.target });
    } else if (incident.type === "demand_surge") {
      const request = validateDemand(state, {
        origin: incident.origin,
        destination: incident.destination,
        count: incident.countPerStep,
      });
      state.incidents.push({
        id: incident.id,
        type: incident.type,
        origin: request.origin,
        destination: request.destination,
        countPerStep: request.count,
      });
    } else {
      fail("incident type must be vehicle_outage, edge_closure, or demand_surge");
    }
  }
}

function isAhead(route, origin, destination) {
  let index = route.stops.indexOf(origin);
  while (index >= 0) {
    index = (index + 1) % route.stops.length;
    if (route.stops[index] === destination) return true;
    if (route.stops[index] === origin) return false;
  }
  return false;
}

function serviceStop(state, vehicle, stopId) {
  let alighted = 0;
  vehicle.manifest = vehicle.manifest.filter((passengerGroup) => {
    if (passengerGroup.destination !== stopId) return true;
    alighted += passengerGroup.count;
    return false;
  });

  const route = routeFor(state, vehicle);
  let available = vehicle.capacity - vehicle.manifest.reduce((sum, group) => sum + group.count, 0);
  let boarded = 0;
  const remaining = [];
  for (const request of state.waiting) {
    if (request.origin !== stopId || available === 0 || !isAhead(route, stopId, request.destination)) {
      remaining.push(request);
      continue;
    }
    const count = Math.min(available, request.count);
    const group = vehicle.manifest.find((item) => item.destination === request.destination);
    if (group) group.count += count;
    else vehicle.manifest.push({ destination: request.destination, count });
    available -= count;
    boarded += count;
    if (request.count > count) remaining.push({ ...request, count: request.count - count });
  }
  state.waiting = remaining;
  return { boarded, alighted };
}

function totalOnboard(state) {
  return state.vehicles.reduce((sum, vehicle) => (
    sum + vehicle.manifest.reduce((passengers, group) => passengers + group.count, 0)
  ), 0);
}

export function advanceStep(currentState, actions = {}) {
  if (!actions || typeof actions !== "object" || Array.isArray(actions)) fail("step actions must be an object");
  const state = structuredClone(currentState);
  const demand = actions.demand ?? [];
  if (!Array.isArray(demand)) fail("demand must be an array");
  state.waiting.push(...demand.map((request) => validateDemand(state, request)));
  applyIncidentActions(state, actions.incidentActions ?? []);
  state.step += 1;

  for (const incident of state.incidents) {
    if (incident.type === "demand_surge") {
      state.waiting.push({
        origin: incident.origin,
        destination: incident.destination,
        count: incident.countPerStep,
      });
    }
  }

  const moved = [];
  const delayed = [];
  let boarded = 0;
  let alighted = 0;
  for (const vehicle of state.vehicles) {
    if (state.incidents.some((incident) => incident.type === "vehicle_outage" && incident.target === vehicle.id)) {
      delayed.push({ vehicleId: vehicle.id, reason: "vehicle_outage" });
      continue;
    }
    const route = routeFor(state, vehicle);
    const from = vehicle.location;
    const to = route.stops[vehicle.nextStopIndex];
    const targetEdge = edgeId(route.id, from, to);
    if (state.incidents.some((incident) => incident.type === "edge_closure" && incident.target === targetEdge)) {
      delayed.push({ vehicleId: vehicle.id, reason: "edge_closure", edgeId: targetEdge });
      continue;
    }

    vehicle.location = to;
    vehicle.nextStopIndex = (vehicle.nextStopIndex + 1) % route.stops.length;
    const service = serviceStop(state, vehicle, to);
    boarded += service.boarded;
    alighted += service.alighted;
    moved.push({ vehicleId: vehicle.id, from, to });
  }

  const snapshot = {
    step: state.step,
    moved,
    delayed,
    boarded,
    alighted,
    waiting: state.waiting.reduce((sum, request) => sum + request.count, 0),
    onboard: totalOnboard(state),
  };
  state.history = [...state.history, snapshot].slice(-128);
  return state;
}

export function runScenario(initialState, steps) {
  if (!Array.isArray(steps) || steps.length > MAX_SCENARIO_STEPS) {
    fail(`scenario steps must be an array with at most ${MAX_SCENARIO_STEPS} entries`);
  }
  return steps.reduce((state, actions) => advanceStep(state, actions), structuredClone(initialState));
}

export function summarizeState(state) {
  const totalCapacity = state.vehicles.reduce((sum, vehicle) => sum + vehicle.capacity, 0);
  const onboard = totalOnboard(state);
  return {
    step: state.step,
    vehicles: state.vehicles.length,
    activeIncidents: state.incidents.length,
    waiting: state.waiting.reduce((sum, request) => sum + request.count, 0),
    onboard,
    capacity: totalCapacity,
    utilization: totalCapacity === 0 ? 0 : Number((onboard / totalCapacity).toFixed(3)),
  };
}
