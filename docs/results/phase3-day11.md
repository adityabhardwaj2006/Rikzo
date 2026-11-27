# Phase 3 Day 11 — Routing Algorithms

## Implemented
- Dijkstra for fastest-time and shortest-distance objectives.
- A* using Haversine distance divided by maximum graph edge speed.
- Bellman-Ford as a correctness oracle.
- Binary-min-heap stale-entry handling and predecessor reconstruction.
- 200 seeded Dijkstra/Bellman-Ford comparisons and 500 A*/Dijkstra comparisons.

## Architecture
Routing remains independent of Graph data-source implementation. The graph exposes directed edges and geographic node coordinates.

## Validation
The routing tests pass, including disconnected nodes, source=destination, one-way and bidirectional synthetic roads, duplicate priorities, valid route reconstruction, and randomized directed graphs.

## Complexity
- Dijkstra/A*: O((V+E) log V) with the binary heap.
- Bellman-Ford: O(VE) and early-exits when no relaxation occurs.

## Limitation
Synthetic graph experiments do not establish real-world route accuracy.
