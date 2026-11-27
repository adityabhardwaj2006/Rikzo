const test = require("node:test");
const assert = require("node:assert/strict");

const { assignMinimumCost } = require("../src/batch-assignment.js");

function bruteForce(costMatrix) {
    let best = {
        matches: -1,
        cost: Infinity
    };

    function search(rowIndex, usedColumns, matches, cost) {
        if (rowIndex === costMatrix.length) {
            if (
                matches > best.matches ||
                (matches === best.matches && cost < best.cost)
            ) {
                best = { matches, cost };
            }
            return;
        }

        search(rowIndex + 1, usedColumns, matches, cost);

        for (let column = 0; column < costMatrix[rowIndex].length; column++) {
            const edgeCost = costMatrix[rowIndex][column];
            if (edgeCost === null || usedColumns.has(column)) {
                continue;
            }

            usedColumns.add(column);
            search(
                rowIndex + 1,
                usedColumns,
                matches + 1,
                cost + edgeCost
            );
            usedColumns.delete(column);
        }
    }

    search(0, new Set(), 0, 0);
    return best;
}

test("finds the globally optimal eligible assignment", () => {
    const costs = [
        [1, 2],
        [1.1, 100]
    ];

    assert.deepEqual(
        assignMinimumCost(costs).map(({ rowIndex, columnIndex }) => [
            rowIndex,
            columnIndex
        ]),
        [[0, 1], [1, 0]]
    );
});

test("maximizes eligible matches before minimizing cost", () => {
    const costs = [
        [1, null],
        [2, 3],
        [null, 4]
    ];

    assert.equal(assignMinimumCost(costs).length, 2);
    assert.deepEqual(
        assignMinimumCost(costs).map(({ rowIndex, columnIndex }) => [
            rowIndex,
            columnIndex
        ]),
        [[0, 0], [1, 1]]
    );
});

test("handles more groups than drivers with ineligible pairs", () => {
    const assignments = assignMinimumCost([
        [null],
        [4],
        [1]
    ]);

    assert.deepEqual(assignments.map(({ rowIndex, columnIndex }) => [
        rowIndex,
        columnIndex
    ]), [[2, 0]]);
});

test("handles more drivers than groups and chooses the least-cost eligible driver", () => {
    const assignments = assignMinimumCost([
        [null, 8, 2, 5]
    ]);

    assert.deepEqual(assignments.map(({ rowIndex, columnIndex }) => [
        rowIndex,
        columnIndex
    ]), [[0, 2]]);
});

test("matches brute force for generated matrices through size seven", () => {
    let randomState = 1729;
    const random = () => {
        randomState = (randomState * 48271) % 2147483647;
        return randomState / 2147483647;
    };

    for (let size = 1; size <= 7; size++) {
        for (let sample = 0; sample < 3; sample++) {
            const columns = 1 + Math.floor(random() * 7);
            const costs = Array.from({ length: size }, () =>
                Array.from({ length: columns }, () =>
                    random() < 0.2
                        ? null
                        : Math.floor(random() * 200) - 100
                )
            );

            const actual = assignMinimumCost(costs);
            const expected = bruteForce(costs);

            assert.equal(actual.length, expected.matches);
            assert.equal(
                actual.reduce((total, assignment) =>
                    total + assignment.cost,
                0),
                expected.cost
            );
        }
    }
});

test("rejects malformed cost matrices", () => {
    assert.throws(() => assignMinimumCost([[1], [1, 2]]), TypeError);
    assert.throws(() => assignMinimumCost([[Infinity]]), TypeError);
});
