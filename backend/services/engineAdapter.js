function toEngineRequest(request) {
  const value = request.toObject ? request.toObject() : request;
  return {
    id: String(value._id || value.id),
    pickup: { lat: value.pickup.lat, lng: value.pickup.lng },
    dropoff: { lat: value.dropoff.lat, lng: value.dropoff.lng },
    passengers: value.passengers,
    requestedAt: new Date(value.createdAt || value.requestedAt || Date.now()).getTime()
  };
}

function serializeRoute(route) {
  return {
    pickupOrderIds: route.pickupOrder.map(rider => rider.id),
    orderIds: route.order.map(rider => rider.id),
    totalDistance: route.totalDistance
  };
}

function restoreRoute(route, riders) {
  if (!route || !Array.isArray(route.pickupOrderIds) || !Array.isArray(route.orderIds)) return null;
  const byId = new Map(riders.map(rider => [rider.id, rider]));
  const pickupOrder = route.pickupOrderIds.map(id => byId.get(id));
  const order = route.orderIds.map(id => byId.get(id));
  if (pickupOrder.some(rider => !rider) || order.some(rider => !rider)) return null;
  return { pickupOrder, order, totalDistance: route.totalDistance };
}

module.exports = { toEngineRequest, serializeRoute, restoreRoute };
