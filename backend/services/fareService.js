function roundCurrency(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function readRate(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a non-negative number`);
  }
  return value;
}

function calculateFareSummaries(requests, distanceKm) {
  if (!Array.isArray(requests) || requests.length === 0) {
    throw new TypeError("Fare calculation requires at least one ride request");
  }
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new RangeError("Fare distance must be a non-negative number");
  }

  const baseRate = readRate("RIKZO_BASE_FARE_INR", 25);
  const perKmRate = readRate("RIKZO_PER_KM_FARE_INR", 12);
  const totalSeats = requests.reduce((total, request) => {
    if (!Number.isInteger(request.passengers) || request.passengers < 1) {
      throw new TypeError("Fare calculation received an invalid passenger count");
    }
    return total + request.passengers;
  }, 0);

  return requests.map(request => {
    const requestId = String(request._id || request.id);
    const seats = request.passengers;
    const allocatedDistanceKm = roundCurrency(distanceKm * seats / totalSeats);
    const baseFare = roundCurrency(baseRate * seats);
    const distanceFare = roundCurrency(allocatedDistanceKm * perKmRate);
    const subtotal = roundCurrency(baseFare + distanceFare);
    const promoCode = request.promoCode || null;
    const discountRate = promoCode === "BOOKNEW" ? 0.2 : 0;
    const discountAmount = roundCurrency(subtotal * discountRate);

    return {
      requestId,
      currency: "INR",
      distanceKm: allocatedDistanceKm,
      baseFare,
      perKmRate,
      distanceFare,
      subtotal,
      promoCode,
      discountRate,
      discountAmount,
      totalFare: roundCurrency(subtotal - discountAmount)
    };
  });
}

module.exports = { calculateFareSummaries };
