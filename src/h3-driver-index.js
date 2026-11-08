const h3 = require("h3-js")

const {
    assertValidLatLng
} = require("./geo.js")

class H3DriverIndex{

    constructor(resolution = 9){
        if(!Number.isInteger(resolution)||resolution<0||resolution>15){
            throw new RangeError("Invalid H3 resolution ")
        }

        this.resolution = resolution
        this.cellToDrivers = new Map()
        this.driverToCell = new Map()

    }

    //Convert the GPS coordinates into h3 cell
    cellOf(lat,lng){
        assertValidLatLng(lat,lng)

        return h3.latLngToCell(lat,lng,this.resolution)

    }

    insert(driver){
        if(!driver||
            typeof(driver)!=="object"||
            typeof(driver.id)!=="string"||
            !driver.id.trim()
        ){
            throw new TypeError("Invalid driver")
        }

        if(this.driverToCell.has(driver.id)){
            throw new Error("Driver already exists in H3 index")
        }

        const cell = this.cellOf(driver.lat,driver.lng)
        

        //If cell dont exist create the cell
        if(!this.cellToDrivers.has(cell)){
            this.cellToDrivers.set(cell,new Set())
        }

        //Add driver Id to the cell
        this.cellToDrivers.get(cell).add(driver.id)

        //Remember which cell contains this id
        this.driverToCell.set(driver.id,cell)

        return cell


    }

    remove(id){
        const oldCell = this.driverToCell.get(id)

        if(oldCell==undefined){
            return false;
        }

        //We will delete the id from old cell
        const drivers = this.cellToDrivers.get(oldCell)

        drivers.delete(id)

        if(drivers.size==0){
            this.cellToDrivers.delete(oldCell)
        }

        this.driverToCell.delete(id);

        return true;


    }

    //Move a driver to new GPS location
    move(id,lat,lng){
        const oldCell = this.driverToCell.get(id)

        if(oldCell==undefined)throw new Error("Driver not found in H3 index")

        const newCell = this.cellOf(lat,lng)

        if(oldCell==newCell){
            //Nothing to do if they are same cell
            return false;
        }
        //We retrive all the drivers from the old cell
        const oldDrivers = this.cellToDrivers.get(oldCell);

        oldDrivers.delete(id)
        //If now old cell doen't have any driver we will remove that cell
        if(oldDrivers.size==0){
            this.cellToDrivers.delete(oldCell)
        }

        //Add driver to the new cell
        if(!this.cellToDrivers.has(newCell)){
            //If the new cell didn't exist
            this.cellToDrivers.set(newCell,new Set())
        }

        this.cellToDrivers.get(newCell).add(id)

        //Update the mapping of driver to cell
        this.driverToCell.set(id,newCell);

        return true;
        
    }


    // Find potential nearby drivers using surrounding H3 cells.
    candidateIds(lat, lng, radiusKm) {

        assertValidLatLng(lat, lng);

        if (!Number.isFinite(radiusKm) || radiusKm < 0) {
            throw new RangeError("Invalid search radius");
        }

        // Find the H3 cell containing the passenger.
        const originCell = this.cellOf(lat, lng);

        // Get the average edge length for this resolution.
        const edgeLengthM = h3.getHexagonEdgeLengthAvg(
            this.resolution,
            "m"
        );

        // Convert radius into metres.
        const radiusM = radiusKm * 1000;

        // Estimate how many H3 rings we need.
        const k = Math.ceil(
            radiusM / (1.5 * edgeLengthM)
        ) + 2;

        // Get surrounding H3 cells.
        const nearbyCells = h3.gridDisk(originCell, k);

        // Collect driver IDs from those cells.
        const candidates = new Set();

        for (const cell of nearbyCells) {

            const drivers = this.cellToDrivers.get(cell);

            if (!drivers) {
                continue;
            }

            for (const driverId of drivers) {
                candidates.add(driverId);
            }
        }

        // Return deterministic results.
        return Array.from(candidates).sort();
    }

        
}

module.exports = {
    H3DriverIndex
};