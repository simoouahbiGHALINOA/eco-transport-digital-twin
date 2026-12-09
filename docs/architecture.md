# Architecture

## Components

- `src/model.mjs` contains the pure simulation model: seeded network and fleet, action validation, deterministic transitions, passenger manifests, bounded scenario replay, and summary calculations.
- `src/server.mjs` exposes the model over HTTP and persists the versioned state as JSON with an atomic temporary-file rename. A stored array from the original `/vehicles` API is read as legacy vehicle records.
- `docs/index.html` is a static project overview. `docs/src/model.mjs` is a byte-for-byte browser-accessible copy of the pure model; the Pages workflow refreshes it from `src/model.mjs`, and a test checks that the checked-in copies match.
- `test/` exercises model rules and the HTTP interface with an in-memory store.

## State and transition

```text
scenario step
    │
    ├─ validate and add passenger requests
    ├─ activate or resolve incidents
    ├─ generate demand from active demand-surge incidents
    ├─ visit vehicles in stable fleet order
    │    ├─ hold an out-of-service vehicle
    │    ├─ hold a vehicle facing a closed directed edge
    │    └─ otherwise move one edge, alight, then board
    └─ append a deterministic snapshot (retain the latest 128)
```

Passenger requests are queued by origin and destination. Buses move clockwise around the directed route loop. At a stop, passengers for that stop alight before available capacity is assigned to waiting requests. A request can be boarded only if its destination is ahead on the vehicle's route. If a bus fills part of a request, the remaining passengers stay queued.

## Invariants and limits

- Network stops, directed route edges, and fleet identifiers are seeded and validated; callers cannot mutate the topology through the API.
- Manifest counts never exceed a vehicle's capacity, and waiting demand is never silently discarded.
- Vehicle outages and edge closures remain active until resolved by incident id.
- Simulation time is an integer step counter. No nondeterministic clock or random input is used in the domain model.
- One scenario request may contain at most 100 steps; an individual demand or demand-surge count is between 1 and 1,000.
- HTTP request bodies are capped at 32 KiB. State history retains only the most recent 128 step snapshots.

The bounded seed makes examples and replays reproducible. The model intentionally does not claim to emulate real traffic, service schedules, passenger choice, or live vehicle telemetry.
