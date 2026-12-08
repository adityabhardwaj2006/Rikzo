# Rikzo Phase 6 Backend

## Architecture

The backend is a separate Node.js application in `backend/`. It uses Express for HTTP APIs, Mongoose for durable MongoDB state, JWT for authentication, bcrypt for password hashes, and Socket.IO for notifications and live driver location delivery.

MongoDB is the durable authority for requests, groups, offers, assignments, and trips. Driver locations are persisted on API/socket updates and copied into each process's in-memory `DriverRegistry` for spatial lookup. Each dispatch refreshes its registry from MongoDB; all final group, driver, and passenger claims are conditional updates inside MongoDB transactions. The process-local registry and its coalescing scheduler are performance aids only, never cross-process locks or assignment authority.

Location writes compare-and-set against the previously observed coordinates and heartbeat. Socket updates also enforce a one-second minimum using the durable heartbeat, so throttling is shared across processes. Before reserving a driver, dispatch compares the database location and heartbeat with the exact snapshot used for engine ranking; if another process updated that driver's location meanwhile, the assignment transaction rolls back and the next dispatch refreshes/retries.

The backend imports the existing CommonJS engine modules directly; it does not copy their core algorithms:

| Backend operation | Existing Rikzo module used |
|---|---|
| Driver state and spatial candidates | `src/driver-registery.js`, `src/h3-driver-index.js` |
| Passenger compatibility and pooling | `src/grouping.js` (`groupCompatible`, `formGroup`) |
| Pickup/drop-off ordering | `src/route-order.js` (`bestDropRoute`) |
| Eligibility, candidate expansion, ranking | `src/dispatch.js` and its `dispatch-search.js`, `eligibility.js`, `ranking.js` dependencies |
| Road-network ETA during ranking | `src/routing/osm-import.js`, `src/routing/graph-eta.js` when the bundled OSM file is available |
| Cross-group driver assignment | `src/batch-assignment.js` (`assignMinimumCost`) |
| Offer decisions | `src/offer-response.js` |
| Trip waypoints, simulation, completion, cancellation | `src/trip-lifecycle.js` |
| Aggregate service metrics | `src/metrics.js` |

`backend/services/engineAdapter.js` maps Mongoose documents to the existing engine request/route format. `backend/services/engineService.js` is the orchestration/persistence seam; `backend/services/assignmentService.js` wraps engine decisions in durable transactions.

## Folder structure

```text
backend/
  config/       environment and database setup
  models/       Mongoose persistence models
  routes/       Express route definitions
  controllers/  HTTP request handlers
  services/     engine orchestration, mapping, assignment and recovery
  middleware/   authentication and error handling
  sockets/      Socket.IO authentication and rooms
  registry/     adapter over the root engine registry and H3 index
  utilities/    coordinate and geo helpers
  tests/        unit/API tests
  integration/  two child server processes and shared replica-set tests
```

## MongoDB Atlas setup

1. Go to `https://cloud.mongodb.com` and create or sign in to a MongoDB Atlas account.
2. Choose **Build a Database**, select **Shared** or **M0 Free**, select a nearby cloud region, and create the cluster.
3. When prompted, create a database user under **Database Access**. Choose password authentication and use a strong password. Save this password securely.
4. Under **Network Access**, add `0.0.0.0/0` only for temporary development, or add the exact public IP(s) of your machines/servers for tighter security.
5. Open **Database**, choose **Connect**, **Drivers**, and copy the Node.js connection string.
6. Replace `<username>`, `<password>`, and `<cluster-host>` in the URI. Atlas often appends a database name; use `rikzo` or choose your own. Example: `mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/rikzo?retryWrites=true&w=majority`.
7. From this repository:

```bash
cp backend/.env.example backend/.env
```

Put the real URI in `backend/.env` as `MONGODB_URI`. Put a long random JWT secret in `JWT_SECRET`. Never commit `backend/.env`.

MongoDB creates the Rikzo database and collections lazily when the backend inserts the first documents. You can also create a database and collection by name in Atlas **Browse Collections**, but this is optional.

Test the connection:

```bash
npm run backend
curl http://localhost:4000/health
```

The server exits with a clear configuration error if `MONGODB_URI` or `JWT_SECRET` is missing or the URI still contains placeholders.

## Required environment variables

| Variable | Required | Purpose |
|---|---|---|
| `MONGODB_URI` | Yes | Atlas or test MongoDB connection string |
| `JWT_SECRET` | Yes | JWT signing and socket authentication secret |
| `PORT` | No | HTTP port, default `4000` |
| `NODE_ENV` | No | `development`, `test`, or `production` |
| `CORS_ORIGIN` | No | Socket CORS origin |
| `RIKZO_SIMULATION_ENABLED` | No | Enable nearby dummy riders and drivers; defaults on outside test/production |
| `RIKZO_AUTO_DISPATCH_ENABLED` | No | Automatically dispatch on scheduler/API updates; defaults on in development and off in test/production. Set `false` for the manual driver-trigger workflow |
| `RIKZO_BASE_FARE_INR` | No | Fare base per booked seat; default `25` |
| `RIKZO_PER_KM_FARE_INR` | No | Fare rate per kilometre; default `12` |
| `TEST_MONGODB_URI` | No | Reserved real-MongoDB integration test URI |

Generate a JWT secret with `openssl rand -base64 48`. Do not reuse a sample or commit it.

## Installation and running

```bash
npm run backend:install
npm run backend
# or development watch mode:
npm run dev --prefix backend
```

## Local rider and driver simulation

Simulation and automatic dispatch are enabled by default in development and disabled by default in test and production. Set `RIKZO_SIMULATION_ENABLED=false` to disable the dummy population. Set `RIKZO_AUTO_DISPATCH_ENABLED=false` to use the manual driver-trigger workflow; `POST /api/drivers/groups/form` then runs grouping and assignment when a driver taps the trigger.

Each new request seeds four simulated drivers: two 0.2–0.9 km from the pickup and two 1.25–3.5 km away. For shared requests, it creates one or two simulated bookings, each with one or two passengers. The first booking is nearby and sized so the real request plus that booking meets the existing three-passenger minimum; an optional second booking is farther away but follows a similar route. The existing grouping pipeline considers these alongside real rider requests; H3 locates drivers and normal dispatch scoring selects one. A simulated driver's offer is accepted automatically and its trip starts, while real-driver offers require driver acceptance.

Simulated driver records are reused and moved near new requests when available. Unmatched simulated rider requests use the existing fallback timeout and are cancelled by the scheduler.

### Standalone location simulation API

`POST /api/simulation/start` creates a process-local nearby world without MongoDB accounts or requests. It uses the existing `src/synthetic.js` generators, `DriverRegistry`/H3 index, `formGroup`, `dispatchGroup`, and `assignMinimumCost`. Coordinates are snapped with the local OSM coordinate snapper, and matched routes are returned as ordered Dijkstra road paths. Configure `RIKZO_OSM_FILE` with a local extract when the default Delhi extract does not cover the requested coordinates.

Example:

```json
{
  "userLocation": { "lat": 28.6139, "lng": 77.209 },
  "driverCount": 12,
  "passengerCount": 8,
  "radiusKm": 3,
  "seed": 42
}
```

Use `POST /api/simulation/:simulationId/restart` to replace the current in-memory population; an empty body reuses the original configuration and seed. Request fields, response schema, and Postman examples are documented in [ANDROID_API_CONTRACT.md](./ANDROID_API_CONTRACT.md#10-location-based-simulation) and [Rikzo-Simulation.postman_collection.json](./postman/Rikzo-Simulation.postman_collection.json). Restarting the backend clears all standalone simulation state.

When real drivers have eligible offers for a group, dispatch considers them before simulated drivers; simulated drivers are the fallback. `BOOKNEW` gives a 20% discount. Trip responses include a fare summary per booking, splitting trip distance by passenger seats; `GET /api/requests/trips/:id` returns only the authenticated passenger's summary. Demo rates are configurable using `RIKZO_BASE_FARE_INR` and `RIKZO_PER_KM_FARE_INR`.

## Authentication

Send JWTs as `Authorization: Bearer <token>`. Passenger and driver registration share `/api/auth/register`; role controls authorization.

Only `offline -> available` is accepted through the availability API. Attempts to set `offline`, repeat `available`, or transition from any other state return `409` (invalid status values return `400`).

## HTTP endpoints

| Method | Endpoint | Authorization | Purpose |
|---|---|---|---|
| POST | `/api/auth/register` | Public | Register passenger or driver |
| POST | `/api/auth/login` | Public | Login |
| POST | `/api/requests` | Passenger | Create request; requires `Idempotency-Key` |
| GET | `/api/requests/:id` | Passenger | Request status |
| GET | `/api/requests/:id/matching` | Passenger | Matching phase, attempt history, nearby simulated agents, group/offer/trip summary |
| POST | `/api/requests/:id/cancel` | Passenger | Cancel eligible request |
| GET | `/api/requests/:id/group` | Passenger | Group membership |
| GET | `/api/requests/trips/:id` | Passenger | Trip details |
| PUT | `/api/drivers/availability` | Driver | Offline/available transition |
| PUT | `/api/drivers/location` | Driver | Location snapshot |
| GET | `/api/drivers/offers` | Driver | Driver offers |
| POST | `/api/drivers/offers/:id/accept` | Driver | Atomically claim reserved offer |
| POST | `/api/drivers/offers/:id/reject` | Driver | Reject offer and release |
| GET | `/api/drivers/trips/active` | Driver | Active trip recovery |
| POST | `/api/drivers/trips/:id/start` | Driver | Start trip for a claimed group |
| POST | `/api/drivers/trips/:id/complete` | Driver | Complete trip |
| POST | `/api/drivers/groups/form` | Driver | Form pending share groups |
| POST | `/api/drivers/groups/:id/dissolve` | Driver | Dissolve/re-form eligible group |

Invalid coordinates return `400`. Invalid lifecycle changes return `409`.

## Socket.IO

Use JWT as `socket.handshake.auth.token`.

Rooms:

- `request:<requestId>`
- `group:<groupId>`
- `vehicle:<vehicleOrDriverId>`
- `trip:<tripId>`

Client-to-server:

- `join { room }`
- `leave { room }`
- `driver:location { lat, lng }`

Server-to-client:

- `group:formed`
- `offer:created`, `offer:received`, `offer:accepted`, `offer:rejected`, `offer:expired`
- `driver:location { driverId, lat, lng }`
- `trip:started`, `trip:updated`, `trip:completed`, `trip:cancelled`
- `error { message }`

Room names and resource ownership are checked for every join. Location updates are allowed only for authenticated drivers, throttled to one second using durable heartbeat state across processes, and reject jumps over 250 km/h. Socket events are notifications only. GET endpoints are authoritative after reconnect or missed events.

## Atomic assignment and recovery

Assignment uses MongoDB conditional updates:

- A group changes to `claimed` only when it is `offering` and unclaimed.
- A driver changes to `reserved` only when it is `available` and not already reserved.
- Driver and rider active-assignment uniqueness is enforced by request/group state checks and conditional writes.
- Partial claims roll back with MongoDB transactions.
- Offer acceptance additionally checks that the offer is pending and unexpired.
- Group dissolution releases its driver and returns eligible riders to `pending`.
- Startup marks assigned-but-not-started orphan trips as recovered, releases their riders/drivers, and dissolves their groups. Valid started/in-progress trips remain active.

Passenger documents also contain an `activeGroupId` lease. Group formation atomically claims every passenger as well as each pending request; this prevents separate backend processes from putting concurrent requests from the same passenger into different active groups. Group dissolution, cancellation, completion, and orphan cleanup release that lease transactionally.

Startup reconciles these leases from durable active groups before opening the HTTP listener. It fails clearly if existing data already places one passenger in multiple active groups, rather than silently choosing one assignment.

This design works across processes and deployments without process-local locks. Atlas shared clusters are replica sets and support transactions; verify the selected Atlas tier supports transactions before deployment. Tests use disposable one-node in-memory replica sets, not production data or Atlas.

## Testing

Run repository tests:

```bash
npm test
npm run backend:test
npm run backend:test:integration
```

Run Mongo-backed tests only against a disposable database, never production:

```bash
MONGODB_URI='mongodb+srv://...' NODE_ENV=test npm test --prefix backend
```

The integration test starts two real child server processes against one real replica-set database, sends 300 concurrent ride requests, verifies one active group per passenger, concurrently dispatches groups with two drivers, tests duplicate idempotency and simultaneous offer acceptance, terminates a process, starts a replacement, and verifies seeded orphan-trip cleanup while retaining a valid in-progress trip.

The restart test seeds a durable `assigned` trip plus its claimed group and reserved driver before terminating a process; this exercises recovery of a persisted partial lifecycle state. It does not kill a process during an actual MongoDB transaction, so arbitrary transaction interruption is not verified. MongoDB transaction atomicity is separately covered by rollback tests.

## Passenger and driver workflows

Passenger: register/login → `POST /api/requests` with an `Idempotency-Key` → poll the authoritative request/group/trip GET endpoints or join authorized Socket.IO rooms → cancel while the request is in an allowed pre-trip state.

Driver: register/login → send a validated location → transition offline to available → receive a reserved offer → accept/reject → start the group trip → complete it when the simulated expected end is reached, or cancel it.

## Known limitations

- Atlas credentials are intentionally not included.
- Group compatibility and route ordering use the existing simulation's geometric route model. Group feasibility checks against road-graph routes are disabled; the optional Delhi OSM graph is used for ETA-based driver ranking, not road-by-road trip waypoints. The trip lifecycle intentionally follows the existing simulator's straight-line waypoint model.
- Dispatch uses the existing ranking to generate candidate offers and the Hungarian solver to pick one driver per group in a dispatch batch. Rejected/expired offers trigger a later search; this is not a parallel multi-driver offer cascade.
- The optional road ETA graph requires `data/osm/delhi-bounded.osm.gz` or a valid `RIKZO_OSM_FILE`. If absent, existing simulator ETA fallback behavior is used.
- Socket.IO events are notifications; Mongo-backed GET routes remain authoritative. Location snapshots are persisted on updates and each process refreshes its registry before dispatch, so other processes observe updates on their next refresh, not instantaneously.
- Socket.IO rooms are process-local; this backend does not configure a cross-process Socket.IO adapter. A client connected to another process may miss an event and must recover from the GET endpoints. Add a shared adapter before relying on guaranteed event fan-out across replicas.
