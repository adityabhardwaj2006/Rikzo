# Rikzo

Rikzo is a ride-pooling and dispatch simulation project with H3 spatial search, pooled ride grouping, routing, ETA, assignment, offers, lifecycle simulation, metrics, and benchmarks.

## Phase 6 backend

A separate durable backend lives in [`backend/`](backend/). It uses Express, MongoDB/Mongoose, JWT, bcrypt, and Socket.IO, and orchestrates the existing CommonJS grouping, H3 search, eligibility, ranking, batch assignment, offer, trip lifecycle, and metrics modules. MongoDB transactions remain authoritative for cross-process claims; the simulation engine at the repository root remains intact.

```bash
npm run backend:install
npm run backend
npm run backend:test
npm run backend:test:integration
```

Before running the backend, copy `backend/.env.example` to `backend/.env` and configure an authorized MongoDB Atlas cluster and JWT secret. See [`backend/README.md`](backend/README.md) for the beginner Atlas guide, endpoints, sockets, concurrency, and recovery design.
