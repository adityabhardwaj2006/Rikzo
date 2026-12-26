# Rikzo Backend API Contract — Android Integration

This reference reflects the current Express routes, controllers, middleware, models, and Socket.IO handlers. It documents the current wire contract, including known limitations; it does not imply behavior that is not implemented.

## 1. Server and base URL

The backend listens on `PORT`, default `4000`. Startup requires a configured MongoDB connection and JWT secret. The server connects to MongoDB, runs recovery and passenger-group lease reconciliation, and only then begins listening.

| Environment variable | Required | Current behavior |
|---|---:|---|
| `MONGODB_URI` | Yes | Mongoose connection string |
| `JWT_SECRET` | Yes | Signs and verifies JWTs; issued tokens expire after 12 hours |
| `PORT` | No | HTTP port; defaults to `4000` |
| `CORS_ORIGIN` | No | Socket.IO CORS origin; defaults to `*`. Express REST routes do not install CORS middleware. |
| `NODE_ENV` | No | Passed through to Node dependencies; no backend-specific default is set |
| `TEST_MONGODB_URI` | No | Exposed by environment validation but not used by the current test scripts |

For local setup, copy `backend/.env.example` to `backend/.env`, replace the MongoDB and JWT placeholders with your own values, then run `npm install --prefix backend` and `npm start --prefix backend`. The backend `.gitignore` excludes `.env`; do not commit it.

Development base URL on the host computer:

```text
http://localhost:4000
```

The health routes are public:

- `GET /health`
- `GET /api/health`

Both return HTTP `200` with:

```json
{ "http": "running", "mongodb": "connected" }
```

The `mongodb` value can be `"disconnected"` if the HTTP app is reachable while the Mongoose connection is down. In normal startup, the server waits for the initial MongoDB connection before listening.

Use HTTPS/WSS through a production reverse proxy. The development server itself does not configure TLS.

## 2. Authentication

All authenticated REST requests use:

```http
Authorization: Bearer <JWT>
Content-Type: application/json
```

Tokens contain the user ID (`sub`) and role, and expire after 12 hours. The `role` is `passenger` or `driver`. Do not store credentials or print bearer tokens in logs.

### Register — `POST /api/auth/register`

Public endpoint.

Passenger body (`role` may be omitted; it defaults to `passenger`):

```json
{
  "name": "<name>",
  "email": "<email>",
  "password": "<password>",
  "role": "passenger"
}
```

Driver body:

```json
{
  "name": "<name>",
  "email": "<email>",
  "password": "<password>",
  "role": "driver",
  "vehicleNumber": "<vehicle-number>",
  "capacity": 4
}
```

Driver `capacity` is checked as an integer by the controller and has a Mongoose range of 1 through 12. The controller does not impose a password-strength or email-format rule beyond the Mongoose model's required/unique fields. An out-of-range capacity passes the controller check but currently becomes a generic `500` Mongoose validation error.

Success: HTTP `201`:

```json
{
  "token": "<JWT>",
  "user": {
    "id": "<ObjectId>",
    "name": "<name>",
    "email": "<email>",
    "role": "passenger|driver"
  }
}
```

Errors: `400 {"error":"Invalid registration"}` for missing required registration data or an invalid role; `400 {"error":"Driver vehicle details required"}` for missing driver vehicle fields; `409 {"error":"Duplicate resource"}` for a duplicate unique field; otherwise the global `500` response applies.

### Login — `POST /api/auth/login`

Public endpoint.

```json
{ "email": "<email>", "password": "<password>" }
```

Success: HTTP `200`, same response structure as registration. Invalid credentials: HTTP `401 {"error":"Invalid credentials"}`.

## 3. Passenger endpoints

All passenger endpoints require a passenger JWT. A passenger may only read or modify their own requests and trips.

### Create ride request — `POST /api/requests`

Required header:

```http
Idempotency-Key: <client-generated-key>
```

Body:

```json
{
  "pickup": { "lat": "<number>", "lng": "<number>", "address": "<optional string>" },
  "dropoff": { "lat": "<number>", "lng": "<number>", "address": "<optional string>" },
  "passengers": 1,
  "share": false,
  "fallbackChoice": "wait",
  "promoCode": "BOOKNEW"
}
```

`passengers` is converted to a number and must resolve to an integer from 1 through 4; it defaults to `1`. `share` defaults to `false` and should be sent as a JSON boolean. `fallbackChoice` defaults to `"wait"`; model values are `"wait"`, `"solo"`, and `"cancel"`. `promoCode` is optional and currently accepts `BOOKNEW` (case-insensitive), which applies a 20% discount to this booking's fare. Coordinates must be numeric values in latitude `[-90, 90]` and longitude `[-180, 180]`. The request's passenger and idempotency key are scoped together.

When request simulation is enabled, a shared ride request seeds simulation-only nearby riders and drivers to exercise matching, dispatch, and trip creation. These entities are associated with the source request and marked as simulation data. Request simulation is enabled by default only outside test and production environments; set `RIKZO_SIMULATION_ENABLED=true` to opt in elsewhere. This is separate from the isolated, in-memory location simulation endpoints in section 10. In development, automatic dispatch is enabled by default; set `RIKZO_AUTO_DISPATCH_ENABLED=false` to use the manual driver-trigger workflow, where the request waits for `POST /api/drivers/groups/form`. Test and production environments default to manual dispatch.

When automatic dispatch is enabled, express requests (`share: false`) and full-capacity shared requests (`share: true`, `passengers: 4`) create a dedicated formed group and immediately dispatch to nearby drivers. The group records `seatsOccupied: 4`; a direct request occupies the full vehicle even when its passenger count is one.

Success: HTTP `201` with a RideRequest document. Replaying the same key for the same passenger returns HTTP `200` with the original document, not a second ride.

RideRequest document fields are `_id`, `passenger`, `pickup`, `dropoff`, `passengers`, `share`, `promoCode`, `fallbackChoice`, `state`, `matchingAttempts`, `lastMatchingAttemptAt`, `group`, `trip`, `idempotencyKey`, optional `cancelledAt`, `createdAt`, `updatedAt`, and Mongoose `__v`. `pickup`/`dropoff` contain `lat`, `lng`, and optional `address`; `group` and `trip` are ObjectId references or `null`.

Errors:

- `400 {"error":"Idempotency-Key header required"}`
- `400 {"error":"Invalid coordinates"}`
- `400 {"error":"Invalid passenger count"}`
- `400 {"error":"Invalid promo code"}`
- `401` authentication error
- `403 {"error":"Forbidden"}` for a non-passenger role
- `409 {"error":"Duplicate resource"}` is the generic duplicate-key fallback; normal same-passenger idempotency replays return the original request with `200`
- Other unhandled errors return the global `500` response

### Read request status — `GET /api/requests/:id`

Success: HTTP `200` with the RideRequest document described above. A missing request or a request belonging to another passenger returns `404 {"error":"Request not found"}`.

The schema allows these request states: `pending`, `grouped`, `offered`, `accepted`, `started`, `completed`, `cancelled`, `expired`. In the current assignment flow, grouping sets `grouped`, acceptance sets `accepted`, and trip start/completion set `started`/`completed`; `offered` is in the schema but the current offer creation path does not set it.

### Read matching progress — `GET /api/requests/:id/matching`

Returns an owner-scoped summary for the rider's “finding a ride” screen. Poll while the request is pending (for example, every 3–5 seconds); the ordinary request endpoint remains available for the persisted request state.

```json
{
  "requestId": "<ObjectId>",
  "requestState": "pending",
  "phase": "searching_for_group",
  "explanation": "The matching engine has checked the pending rider pool; no group has been formed yet.",
  "dispatchMode": "automatic",
  "matchingAttempts": 2,
  "lastMatchingAttemptAt": "<ISO date>",
  "simulation": {
    "enabled": true,
    "seeded": true,
    "dummyRidersCreated": 2,
    "availableNearbyDrivers": 4,
    "availableNearbySimulatedDrivers": 4
  },
  "candidatePool": {
    "pendingSharedRequests": 3,
    "compatiblePendingRequests": 2
  },
  "group": null,
  "offer": null,
  "trip": null
}
```

`phase` can be `engine_unavailable`, `awaiting_driver_dispatch`, `dispatching_driver`, `queued_for_matching`, `searching_for_group`, `group_formed`, `driver_offer_pending`, `driver_assigned`, `trip_in_progress`, `completed`, `cancelled`, or `expired`. The response also includes group, offer, and live trip summaries when they exist. A missing request or one owned by another passenger returns `404 {"error":"Request not found"}`.

### Cancel request — `POST /api/requests/:id/cancel`

No body is required.

Success: HTTP `200` with the updated RideRequest document. Cancellation is allowed only in `pending`, `grouped`, or `offered`; invalid state returns HTTP `409 {"error":"Request cannot be cancelled in its current state"}`. Missing or non-owned request returns `404 {"error":"Request not found"}`.

Canceling a grouped request dissolves the pre-trip group and returns the other eligible members to pending. A passenger cannot use this endpoint to cancel an accepted or started trip.

### Read group membership — `GET /api/requests/:id/group`

Success: HTTP `200` with a Group document whose `requests` array is populated with RideRequest documents. The group has `_id`, `requests`, `state`, `driver`, `dispatchedAt`, `pickup`, `dropoff`, `route`, `dissolveReason`, `createdAt`, `updatedAt`, and `__v`. `state` is `forming`, `offering`, `claimed`, `trip`, `dissolved`, or `completed`. The persisted engine route is `null` or `{ pickupOrderIds, orderIds, totalDistance }`.

Populated member requests include only the fields needed for group display; another passenger's promo code and idempotency key are not returned.

Errors: `404 {"error":"Request not found"}` or `404 {"error":"Request is not in a group"}`.

### Read passenger trip — `GET /api/requests/trips/:id`

`:id` is a Trip ObjectId, not a group ID.

Success: HTTP `200` with the Trip document described in the driver trip section, plus `fareSummary` for this passenger's request. The passenger response omits other group members' fare summaries. Errors: `404 {"error":"Trip not found"}` or `403 {"error":"Forbidden"}` when the trip exists but is not linked to one of the passenger's requests.

## 4. Driver endpoints

All `/api/drivers` endpoints require a driver JWT. The driver profile is found from the authenticated user; endpoints do not accept a client-supplied driver ID for ownership.

### Set availability — `PUT /api/drivers/availability`

Body:

```json
{ "status": "available" }
```

The only allowed API transition is `offline` → `available`. The API does not provide an offline transition. Success: HTTP `200` with the Driver document. Invalid status value: HTTP `400 {"error":"Invalid availability status"}`. Any other transition, including repeating `available`, returns HTTP `409` with an `error` string describing the current and requested state.

Driver document fields are `_id`, `user`, `vehicleNumber`, `capacity`, `status`, `reservationGroupId`, `location`, `lastTripEndAt`, `chargePercent`, `createdAt`, `updatedAt`, and `__v`. `status` is `offline`, `available`, `reserved`, or `on_trip`; `location` contains `lat`, `lng`, and `heartbeatAt`.

### Update location — `PUT /api/drivers/location`

Body:

```json
{ "lat": "<number>", "lng": "<number>" }
```

Success: HTTP `200`:

Response shape (types):

```text
{
  location: { lat: number, lng: number, heartbeatAt: ISO-8601 string },
  status: "offline" | "available" | "reserved" | "on_trip"
}
```

Errors include `400 {"error":"Invalid coordinates"}`, `400 {"error":"Impossible location jump"}` for speeds over 250 km/h, and `409` if the durable location changed concurrently and the update must be retried. HTTP location updates are validated but are not rate-throttled by the REST controller.

### List offers — `GET /api/drivers/offers`

Success: HTTP `200` with an array of up to 50 Offer documents, newest first. An Offer document contains `_id`, `group`, `driver`, `state`, `expiresAt`, optional `respondedAt`, `createdAt`, `updatedAt`, and `__v`. `state` is `pending`, `accepted`, `rejected`, `expired`, or `cancelled`.

### Accept offer — `POST /api/drivers/offers/:id/accept`

No body is required. The offer must belong to this driver, still be pending and unexpired, and the vehicle must hold the reservation for that offer's group.

Success: HTTP `200` with the updated Offer document (`state: "accepted"` and `respondedAt` set). Errors: `404 {"error":"Offer not found"}`; `409` with an `error` string if the offer is not pending, expired, or its reservation/assignment no longer matches. Repeating acceptance returns `409`.

### Reject offer — `POST /api/drivers/offers/:id/reject`

No body is required.

Success: HTTP `200` with the updated Offer document (`state: "rejected"`). The reservation is released and the group can be dispatched again. Errors: `404 {"error":"Offer not found"}` and `409` with an `error` string for non-pending or changed offers. Repeating rejection returns `409`.

### Read active trip — `GET /api/drivers/trips/active`

Success: HTTP `200` with this driver's newest Trip in `assigned`, `started`, or `in_progress`. If there is no active trip: `404 {"error":"No active trip"}`.

A Trip document has `_id`, `group`, `driver`, `requests`, `state`, `startedAt`, `expectedEndAt`, `lastUpdatedAt`, `completedAt`, `startLocation`, `lastLocation`, `waypoints`, `totalDistanceKm`, `speedKmh`, `estimatedDurationMs`, `passengerCount`, `emptyDistanceKm`, `distanceTravelledKm`, `fareSummaries`, `cancelReason`, `createdAt`, `updatedAt`, and `__v`. `state` is `assigned`, `started`, `in_progress`, `completed`, `cancelled`, or `orphaned`. Coordinates use `{lat, lng}` objects; references are ObjectId strings.

Each fare summary has `requestId`, `currency` (`INR`), allocated `distanceKm`, `baseFare`, `perKmRate`, `distanceFare`, `subtotal`, `promoCode`, `discountRate`, `discountAmount`, and `totalFare`. The default rates are ₹25 per booked seat plus ₹12/km, configurable using `RIKZO_BASE_FARE_INR` and `RIKZO_PER_KM_FARE_INR`. `BOOKNEW` discounts that booking's subtotal by 20%. Trip fare is divided across bookings according to their seat counts.

### Start trip — `POST /api/drivers/trips/:id/start`

Despite the route parameter name, `:id` is the **Group ObjectId**. The authenticated driver must be the reserved driver for a group whose offer has been accepted.

Success: HTTP `200` with the created Trip document. Repeating start for the same driver/group can return the existing started, in-progress, or completed Trip. A malformed group ID returns `409 {"error":"Invalid group state"}`; missing driver profile returns `404 {"error":"Driver profile not found"}`; incompatible group/driver state returns `409` with an `error` string.

### Complete trip — `POST /api/drivers/trips/:id/complete`

Here `:id` is a **Trip ObjectId**. No body is required. Completion is accepted only when the simulated expected end time has been reached.

Success: HTTP `200` with the completed Trip document. Errors: `404 {"error":"Trip not found"}` or `409` for an invalid state. If called before the expected end, the response is HTTP `409` with this shape:

```text
{
  error: "Trip has not reached its expected completion time",
  trip: {
    status: "in_progress",
    tripId: ObjectId string,
    lastLocation: { lat: number, lng: number },
    distanceTravelledKm: number,
    remainingDistanceKm: number
  }
}
```

### Cancel trip — `POST /api/drivers/trips/:id/cancel`

`:id` is a Trip ObjectId. Send JSON, even when using the default reason:

```json
{ "reason": "driver_cancelled" }
```

`reason` is optional when a JSON object is present; the controller defaults it to `"driver_cancelled"`. Success: HTTP `200` with the updated Trip document (`state: "cancelled"`). Errors include `404 {"error":"Trip not found"}` and `409` with an `error` string for inactive/changed trip state.

### Trigger pending grouping/dispatch — `POST /api/drivers/groups/form`

No body is required. This is a global engine trigger, not a per-driver action. In manual-dispatch mode, the Android driver's one-tap dispatch control should call this endpoint after the driver has sent a location and become available.

Success: HTTP `200`:

```text
{ offersCreated: number }
```

If the engine service was not injected: HTTP `503 {"error":"Engine service is unavailable"}`.

### Dissolve group — `POST /api/drivers/groups/:id/dissolve`

Send a JSON body such as `{}` or `{"reason":"manual_dissolve"}`. Success: HTTP `200` with the Group document. A non-dissolvable state returns `409` with an `error` string.

**Not suitable for Android exposure as currently implemented:** the route requires a driver role but does not verify that this driver owns the group. Do not call it from an untrusted client until resource-level authorization is added.

### Global metrics — `GET /api/metrics`

Driver role required. Success: HTTP `200` with the metrics object:

`fillRate`, `averageWaitMinutes`, `p95WaitMinutes`, `averageGroupSize`, `averageDetourKm`, `averageDetourRatio`, `dispatchedGroups`, `dispatchedRiders`, `soloFallbackCount`, `cancellationCount`, `groupSizeDistribution`, `servedRiders`, `unservedRiders`, `p50WaitMinutes`, `p90WaitMinutes`, `p99WaitMinutes`, `maxWaitMinutes`, `totalOffers`, `averageOffersPerGroup`, `groupsNeedingThreePlusOffers`, `shareGroupsNeedingThreePlusOffers`, `completedTrips`, `seatUtilisation`, `totalEmptyKm`, `servedPercentage`, `driverTripGini`, and `driverTripCounts`.

This is global simulation/service data, not a driver's personal dashboard; it is probably not an end-user Android screen endpoint. If engine service is unavailable, response is HTTP `503 {"error":"Engine service is unavailable"}`.

## 5. Common REST error contract

For handled application errors, JSON error bodies use:

```json
{ "error": "<message>" }
```

One completion-before-deadline response is the exception and includes both `error` and `trip`, documented above.

| HTTP | Current use |
|---:|---|
| `400` | Invalid request fields, coordinates, passenger count, idempotency header, or availability value |
| `401` | Missing/invalid/expired JWT; invalid login credentials |
| `403` | Authenticated role/resource restriction |
| `404` | Missing or non-owned resource, depending on endpoint |
| `409` | Invalid lifecycle transition, duplicate key, expired/replayed offer, or concurrent durable-state conflict |
| `503` | Engine service unavailable on group-form/metrics handlers |
| `500` | Unhandled errors; body is `{"error":"Internal server error"}` |

Unknown paths currently fall through to Express's default 404 response; there is no JSON catch-all 404 handler. Mongoose validation errors not explicitly mapped by a controller currently become generic `500` errors. Android clients should not depend on specific validation-error text beyond the explicitly documented cases.

## 6. Socket.IO contract

Connect to the same host and port as REST using a Socket.IO client (not a raw WebSocket URL). Authentication is supplied in the Socket.IO handshake auth object:

```json
{ "auth": { "token": "<JWT>" } }
```

The server verifies the JWT and reloads the User. Invalid/missing authentication rejects the connection with an `Unauthorized` Socket.IO connection error. Socket.IO accepts its configured CORS origin from `CORS_ORIGIN` (default `*`); CORS does not apply to native Android HTTP clients in the same way it applies to browsers.

### Rooms and authorization

Use the room string in the `join` event:

| Room | Who may join |
|---|---|
| `request:<requestId>` | Passenger who owns that request |
| `group:<groupId>` | Passenger with a request in the group, or the driver assigned to the group |
| `vehicle:<driverId>` | Only that vehicle's authenticated driver |
| `trip:<tripId>` | Passenger with a request linked to the trip, or the driver assigned to the trip |

Successful join emits `room_joined` with `{ "room": "<room>" }`. Unauthorized join emits `error` with `{ "message": "Forbidden room" }`. Non-string room values are ignored.

Client events:

- `join`: `{ "room": "request:<requestId>" }` (or an authorized room above)
- `leave`: `{ "room": "<room>" }`
- `driver:location` (driver only): `{ "lat": "<number>", "lng": "<number>" }`

Driver socket location updates validate coordinates, are throttled to one update per second per socket and against the durable heartbeat across processes, and reject impossible jumps over 250 km/h. Failures emit `error` with `{ "message": "<message>" }`; current messages include `Forbidden`, `Location update throttled`, `Driver not found`, `Invalid coordinates`, `Impossible location jump`, and a retry message for a concurrent location change.

Server events and payloads:

| Event | Payload |
|---|---|
| `room_joined` | `{ room }` |
| `group:formed` | `{ groupId, requestIds }` |
| `request:cancelled` | `{ requestId, reason }` (fallback timeout cancellation) |
| `offer:created` | `{ groupId, driverId, offerId, expiresAt }` |
| `offer:received` | `{ offerId, groupId, expiresAt }` |
| `offer:accepted` | Group/request rooms: `{ offerId, groupId, driverId }`; vehicle room: `{ offerId, groupId }` |
| `offer:rejected` | `{ offerId, groupId, driverId }` |
| `offer:expired` | `{ offerId, groupId }` |
| `driver:location` | `{ driverId, lat, lng, tripId?, speedKmh? }`; scheduled trip ticks publish simulated movement |
| `trip:started` | Group/request rooms: `{ tripId, groupId, driverId }`; trip room: Trip document without fare summaries |
| `trip:updated` | `{ status, state, tripId, groupId, driverId, lastLocation, speedKmh, totalDistanceKm, distanceTravelledKm, remainingDistanceKm, expectedEndAt }`; request room also receives its own `fareSummary` |
| `trip:completed` | Completion event with final progress; request room also receives its own `fareSummary` |
| `trip:cancelled` | `{ tripId, state: "cancelled" }` to group/request/vehicle/trip rooms |
| `error` | `{ message }` |

Events are notifications, not the source of truth; recover state with the REST GET endpoints.

## 7. Recommended Android workflows

### Passenger

1. Register with `POST /api/auth/register` or log in with `POST /api/auth/login`; retain the JWT securely.
2. Create a request with `POST /api/requests`, a fresh `Idempotency-Key`, valid coordinates, and a JSON boolean for `share`.
3. Join `request:<requestId>` for notifications. Call `GET /api/requests/:id` after connecting and whenever reconnecting, because events can be missed.
4. When a group is available, retrieve it with `GET /api/requests/:id/group`.
5. Once the ride is accepted/started, retrieve the trip via `GET /api/requests/trips/:tripId`. The trip ID is set on the request at trip start.
6. Cancel only while the request is in a supported pre-trip state using `POST /api/requests/:id/cancel`.

### Driver

1. Register with driver fields or log in; retain the JWT securely.
2. Send current coordinates with `PUT /api/drivers/location`.
3. Transition from offline to available with `PUT /api/drivers/availability` and `{"status":"available"}`.
4. Join `vehicle:<driverId>` and recover offers with `GET /api/drivers/offers`; the GET endpoint is authoritative after reconnect.
5. Accept or reject a pending offer using its offer ID. Acceptance is valid only for the reserved vehicle.
6. Start with `POST /api/drivers/trips/:groupId/start` using the **group ID**.
7. Recover the active trip with `GET /api/drivers/trips/active`. Complete with the **trip ID** when its expected end time is reached, or cancel with the trip ID and a JSON reason.

## 8. Android emulator networking

For the standard Android Studio emulator, `localhost` refers to the emulator itself. Use:

```text
http://10.0.2.2:4000
```

For a physical Android device, use the development computer's LAN IP and ensure the device and computer share a network and the host firewall allows port `4000`.

The app needs the Android `INTERNET` permission. This backend's development URL is plain HTTP, so Android builds targeting modern API levels may require a **debug-only** cleartext network security setting. Do not enable cleartext traffic globally for release builds; deploy HTTPS and use an HTTPS/WSS URL for production. The REST base URL and Socket.IO URL use the same host and port.

## 9. Android integration limitations

- `POST /api/drivers/groups/:id/dissolve` lacks driver-to-group ownership validation; do not expose it in the Android client.
- Driver registration creates the User before creating the Driver profile, without a shared transaction. A duplicate vehicle number can return `409` after the User record has already been created.
- `GET /api/metrics` is global and driver-role protected, not scoped to the requesting driver.
- `GET /api/drivers/offers` does not populate the group or rider details, and there is no driver-owned group/trip-detail GET endpoint for an accepted offer before trip start. The current driver app cannot recover a full passenger manifest from the offer response alone.
- There is no API to transition a driver back to offline.
- Passenger cancellation is limited to pending/grouped/offered states; accepted/started trips cannot be passenger-cancelled through that route.
- Socket.IO rooms are process-local; there is no cross-process Socket.IO adapter. Clients may miss events when connected to a different backend process and must use GET endpoints for recovery.
- The trip lifecycle follows the existing geometric simulation model; graph ETA is used for ranking, but road-by-road trip waypoints are not returned.
- Unknown API paths and some Mongoose validation failures do not have a stable JSON error contract.
- `TEST_MONGODB_URI` is not currently consumed by the test scripts. The integration suite uses a disposable in-memory replica set; do not point development or tests at production data.
- This contract documents implementation behavior, not a guarantee of backward compatibility. Keep Android tolerant of added response fields and unknown enum values.

## 10. Location-based simulation

These public development/demo endpoints create simulation-only entities in process memory. They do not authenticate users or create MongoDB `User`, `Driver`, or `RideRequest` documents. The simulation uses the existing synthetic generators, H3 registry, grouping, dispatch, Hungarian assignment, OSM coordinate snapper, and Dijkstra road graph. All generated locations are snapped accessible OSM nodes within `radiusKm`; passenger journeys and returned assignment routes must be found on the graph. Straight-line routes are never returned as a fallback.

Simulations expire after 30 minutes without a start, restart, or snapshot read. At most 20 are retained per backend process; least recently accessed simulations are evicted first. Restarting or replacing the backend process loses its simulations. HTTP `404` with `{"error":"Simulation not found or expired"}` is returned for missing, evicted, or expired IDs.

### Start — `POST /api/simulation/start`

Request:

```json
{
  "userLocation": { "lat": 28.6139, "lng": 77.209 },
  "driverCount": 10,
  "passengerCount": 15,
  "radiusKm": 3,
  "seed": 42
}
```

`userLocation` must contain numeric latitude and longitude values in their valid geographic ranges. `driverCount` and `passengerCount` default to `12` and `8`, and each accepts `0` through `100`. `radiusKm` defaults to `3` and accepts `0.1` through `10`. `seed` is an optional unsigned 32-bit integer.

Success: HTTP `201`, with the complete in-memory snapshot:

The following valid JSON example shows one representative item in each non-empty array; an actual response includes every generated driver and passenger for the requested counts. Coordinate values are illustrative; actual responses contain exact OSM node coordinates.

```json
{
  "success": true,
  "simulationId": "sim_7f03d119-2e78-4a14-9a38-195707700010",
  "userLocation": { "lat": 28.6139, "lng": 77.209 },
  "config": {
    "driverCount": 10,
    "passengerCount": 15,
    "radiusKm": 3,
    "seed": 42
  },
  "createdAt": "2026-12-09T00:00:00.000Z",
  "updatedAt": "2026-12-09T00:00:00.000Z",
  "expiresAt": "2026-12-09T00:30:00.000Z",
  "drivers": [{
    "id": "sim_7f03d119-2e78-4a14-9a38-195707700010_driver_001",
    "name": "Simulated Driver 1",
    "location": { "lat": 28.614, "lng": 77.209 },
    "status": "available",
    "capacity": 4,
    "headingDeg": 120,
    "speedKmh": 24,
    "lastHeartbeatAt": "2026-12-09T00:00:00.000Z"
  }],
  "passengers": [{
    "id": "sim_7f03d119-2e78-4a14-9a38-195707700010_passenger_001",
    "requestId": "sim_7f03d119-2e78-4a14-9a38-195707700010_request_001",
    "name": "Simulated Passenger 1",
    "pickup": { "lat": 28.614, "lng": 77.209 },
    "destination": { "lat": 28.62, "lng": 77.215 },
    "passengerCount": 1,
    "requestTimestamp": "2026-12-09T00:00:00.000Z",
    "sharePreference": true,
    "requestStatus": "assigned"
  }],
  "assignments": [{
    "driverId": "sim_7f03d119-2e78-4a14-9a38-195707700010_driver_001",
    "passengerIds": ["sim_7f03d119-2e78-4a14-9a38-195707700010_passenger_001"],
    "passengerRequestIds": ["sim_7f03d119-2e78-4a14-9a38-195707700010_request_001"],
    "totalPassengers": 1,
    "etaSec": 420,
    "routeId": "sim_7f03d119-2e78-4a14-9a38-195707700010_driver_001_route"
  }],
  "routes": [{
    "id": "sim_7f03d119-2e78-4a14-9a38-195707700010_driver_001_route",
    "driverId": "sim_7f03d119-2e78-4a14-9a38-195707700010_driver_001",
    "passengerIds": ["sim_7f03d119-2e78-4a14-9a38-195707700010_passenger_001"],
    "coordinates": [
      { "lat": 28.614, "lng": 77.209 },
      { "lat": 28.615, "lng": 77.21 }
    ],
    "stops": [{
      "type": "pickup",
      "passengerId": "sim_7f03d119-2e78-4a14-9a38-195707700010_passenger_001",
      "location": { "lat": 28.615, "lng": 77.21 }
    }, {
      "type": "dropoff",
      "passengerId": "sim_7f03d119-2e78-4a14-9a38-195707700010_passenger_001",
      "location": { "lat": 28.62, "lng": 77.215 }
    }],
    "distanceKm": 2.4,
    "etaSec": 420
  }]
}
```

Driver statuses are `available`, `offline`, or `on_trip`; passenger counts are `1` or `2`. Unassigned passengers have `requestStatus: "unmatched"`. Each route contains ordered OSM node coordinates, stops, road distance, and ETA.

Errors:

- HTTP `400`: invalid request body, coordinates, counts, radius, or seed.
- HTTP `422`: no valid snapped population, passenger road journey, or assignment road route could be generated.
- HTTP `503`: the configured local OSM graph is unavailable.
- HTTP `500`: unexpected internal error.

Set `RIKZO_OSM_FILE` to a local extract if the default `data/osm/delhi-bounded.osm.gz` does not cover the requested location. No external routing service is used.

### Read snapshot — `GET /api/simulation/:simulationId`

Returns HTTP `200` with the same snapshot structure as start. A successful read refreshes the 30-minute inactivity expiry and returns the updated `expiresAt`.

### Restart — `POST /api/simulation/:simulationId/restart`

Replaces the existing population instead of appending entities. An empty JSON object reuses the saved center, counts, radius, and seed. Request fields can override those values. Success is HTTP `200` with the same snapshot structure; missing or expired IDs return HTTP `404`.

Postman requests are in [Rikzo-Simulation.postman_collection.json](./postman/Rikzo-Simulation.postman_collection.json).

