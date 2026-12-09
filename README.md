# ECO Transport Digital Twin

A dependency-free, deterministic simulator for a bounded passenger-transport network. It models a fixed loop route, vehicles with different capacities, passenger demand and manifests, road closures, vehicle outages, demand surges, and repeatable multi-step scenarios.

[Open the interactive project overview](https://simoouahbighalinoa.github.io/eco-transport-digital-twin/).

## Run locally

Requires Node.js 20 or newer. No runtime or development dependencies are required.

```powershell
npm ci
npm run lint
npm test
npm run build
npm start
```

The server listens on `http://127.0.0.1:4173`. Set `PORT` to change the port and `ECO_DATA_DIR` to choose where the JSON state file is stored. The default data directory is `.data/`.

## Network model

The seeded network has four stops on a directed loop (`depot → north → market → south → depot`) and two buses with capacities of 18 and 12 passengers. Each simulation step moves each available bus by one edge, services its stop, boards eligible waiting passengers up to capacity, and records a deterministic summary. No wall-clock time, random numbers, external services, or live transit feeds affect the simulation.

Passenger requests have `origin`, `destination`, and a positive integer `count`. An onboard manifest tracks passengers by destination. Vehicle outages and edge closures persist until explicitly resolved; demand-surge incidents add the configured request on each active step. Scenario runs are limited to 100 steps and each individual demand request to 1,000 passengers.

See [the architecture notes](docs/architecture.md) for state transitions, invariants, and scope.

## HTTP API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Liveness response |
| `GET` | `/api/twin` | Current network, fleet, queues, incidents, history, and summary |
| `POST` | `/api/twin/step` | Apply one deterministic step |
| `POST` | `/api/twin/run` | Apply a scenario of up to 100 steps |
| `GET` | `/vehicles` | Backward-compatible vehicle-record listing |
| `POST` | `/vehicles` | Backward-compatible vehicle-record creation |

Example single step:

```powershell
Invoke-RestMethod -Method Post `
  -Uri http://127.0.0.1:4173/api/twin/step `
  -ContentType 'application/json' `
  -Body '{"demand":[{"origin":"north","destination":"market","count":25}]}'
```

Example scenario with demand, an incident, and its resolution:

```json
{
  "steps": [
    { "demand": [{ "origin": "north", "destination": "market", "count": 25 }] },
    {
      "incidentActions": [
        {
          "action": "activate",
          "incident": {
            "id": "roadworks-1",
            "type": "edge_closure",
            "target": "north-loop:north>market"
          }
        }
      ]
    },
    { "incidentActions": [{ "action": "resolve", "id": "roadworks-1" }] }
  ]
}
```

Send that object as the body of `POST /api/twin/run`. Supported incident types are `vehicle_outage` (target is a vehicle id), `edge_closure` (target is a directed route edge id), and `demand_surge` (provide `origin`, `destination`, and `countPerStep`). Invalid actions are rejected without changing persisted state.

## Development

The project uses Node's built-in test runner and assertions. `npm run lint`, `npm test`, and `npm run build` are also run in CI. The test suite checks route progression, capacity limits, passenger boarding/alighting, incident activation and resolution, deterministic scenario replay, API persistence, request validation, and legacy endpoint compatibility.

This is a deterministic planning/demo model, not a live dispatch or safety-critical control system. Its small seeded network intentionally does not model traffic estimation, timetables, fares, or external operational data.
