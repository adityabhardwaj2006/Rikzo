const { H3DriverIndex } = require("../src/h3-driver-index.js");
const { GeohashSpatialIndex } = require("../src/geohash-index.js");
const { SpatialGridIndex } = require("../src/spatial-grid.js");
const { RBushSpatialIndex } =
    require("../scripts/run-spatial-index-benchmarks.js");
const {
    registerSpatialIndexContractSuite
} = require("./helpers/spatial-index-contract.js");

registerSpatialIndexContractSuite("spatial grid", () =>
    new SpatialGridIndex()
);
registerSpatialIndexContractSuite("geohash", () =>
    new GeohashSpatialIndex()
);
registerSpatialIndexContractSuite("H3", () =>
    new H3DriverIndex()
);
registerSpatialIndexContractSuite("RBush", async () => {
    const { default: RBush } = await import("rbush");
    return new RBushSpatialIndex(RBush);
});
