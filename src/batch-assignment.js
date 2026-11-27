function assignMinimumCost(costMatrix) {
    if (!Array.isArray(costMatrix)) {
        throw new TypeError("Cost matrix must be an array");
    }

    if (costMatrix.length === 0) {
        return [];
    }

    const columnCount = Array.isArray(costMatrix[0])
        ? costMatrix[0].length
        : -1;

    if (columnCount < 0 || costMatrix.some(row =>
        !Array.isArray(row) ||
        row.length !== columnCount ||
        row.some(cost =>
            cost !== null &&
            (!Number.isFinite(cost) ||
                Math.abs(cost) > Number.MAX_SAFE_INTEGER / 1000)
        )
    )) {
        throw new TypeError("Invalid assignment cost matrix");
    }

    if (columnCount === 0) {
        return [];
    }

    const rowCount = costMatrix.length;
    const maxMatches = Math.min(rowCount, columnCount);
    const maxAbsCost = costMatrix
        .flat()
        .reduce(
            (maximum, cost) => cost === null
                ? maximum
                : Math.max(maximum, Math.abs(cost)),
            0
        );
    const matchBonus = (2 * maxMatches + 1) * (maxAbsCost + 1);
    const forbiddenCost =
        (rowCount + 1) * (matchBonus + maxAbsCost + 1);
    const columnTotal = columnCount + rowCount;

    const costs = costMatrix.map(row => [
        ...row.map(cost => cost === null
            ? forbiddenCost
            : cost - matchBonus),
        ...Array(rowCount).fill(0)
    ]);

    const rowPotential = Array(rowCount + 1).fill(0);
    const columnPotential = Array(columnTotal + 1).fill(0);
    const assignedRow = Array(columnTotal + 1).fill(0);
    const previousColumn = Array(columnTotal + 1).fill(0);

    for (let row = 1; row <= rowCount; row++) {
        assignedRow[0] = row;
        let currentColumn = 0;
        const minimumReducedCost = Array(columnTotal + 1).fill(Infinity);
        const usedColumns = Array(columnTotal + 1).fill(false);

        do {
            usedColumns[currentColumn] = true;
            const currentRow = assignedRow[currentColumn];
            let delta = Infinity;
            let nextColumn = 0;

            for (let column = 1; column <= columnTotal; column++) {
                if (usedColumns[column]) {
                    continue;
                }

                const reducedCost =
                    costs[currentRow - 1][column - 1] -
                    rowPotential[currentRow] -
                    columnPotential[column];

                if (reducedCost < minimumReducedCost[column]) {
                    minimumReducedCost[column] = reducedCost;
                    previousColumn[column] = currentColumn;
                }

                if (minimumReducedCost[column] < delta) {
                    delta = minimumReducedCost[column];
                    nextColumn = column;
                }
            }

            for (let column = 0; column <= columnTotal; column++) {
                if (usedColumns[column]) {
                    rowPotential[assignedRow[column]] += delta;
                    columnPotential[column] -= delta;
                } else {
                    minimumReducedCost[column] -= delta;
                }
            }

            currentColumn = nextColumn;
        } while (assignedRow[currentColumn] !== 0);

        do {
            const nextColumn = previousColumn[currentColumn];
            assignedRow[currentColumn] = assignedRow[nextColumn];
            currentColumn = nextColumn;
        } while (currentColumn !== 0);
    }

    const assignments = [];

    for (let column = 1; column <= columnCount; column++) {
        const row = assignedRow[column] - 1;

        if (row >= 0 && costMatrix[row][column - 1] !== null) {
            assignments.push({
                rowIndex: row,
                columnIndex: column - 1,
                cost: costMatrix[row][column - 1]
            });
        }
    }

    return assignments.sort((a, b) => a.rowIndex - b.rowIndex);
}

module.exports = { assignMinimumCost };
