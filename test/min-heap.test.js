
const test = require("node:test");
const assert = require("node:assert/strict");

const { createMinHeap } = require("../src/routing/min-heap.js");

test("creates an empty heap", () => {
    const heap = createMinHeap();

    assert.equal(heap.size, 0);
    assert.equal(heap.isEmpty, true);
    assert.equal(heap.peek(), null);
    assert.equal(heap.extractMin(), null);
});

test("inserts an element", () => {
    const heap = createMinHeap();

    heap.insert("A", 10);

    assert.equal(heap.size, 1);
    assert.equal(heap.isEmpty, false);
    assert.deepEqual(heap.peek(), {
        value: "A",
        priority: 10
    });
});

test("extracts elements in ascending priority order", () => {
    const heap = createMinHeap();

    heap.insert("A", 12);
    heap.insert("B", 5);
    heap.insert("C", 19);
    heap.insert("D", 8);

    assert.deepEqual(
        [
            heap.extractMin(),
            heap.extractMin(),
            heap.extractMin(),
            heap.extractMin()
        ].map(item => item.value),
        ["B", "D", "A", "C"]
    );

    assert.equal(heap.isEmpty, true);
});

test("sifts a newly inserted element up multiple levels", () => {
    const heap = createMinHeap();

    heap.insert("A", 5);
    heap.insert("B", 8);
    heap.insert("C", 12);
    heap.insert("D", 15);
    heap.insert("E", 19);

    heap.insert("F", 3);

    assert.deepEqual(heap.extractMin(), {
        value: "F",
        priority: 3
    });
});

test("sifts the root down after extraction", () => {
    const heap = createMinHeap();

    [3, 8, 5, 15, 19, 12].forEach((priority, index) => {
        heap.insert(`N${index}`, priority);
    });

    assert.equal(heap.extractMin().priority, 3);
    assert.equal(heap.peek().priority, 5);
});

test("peek does not remove the minimum element", () => {
    const heap = createMinHeap();

    heap.insert("A", 10);
    heap.insert("B", 5);

    assert.equal(heap.peek().priority, 5);
    assert.equal(heap.peek().priority, 5);
    assert.equal(heap.size, 2);
});

test("handles duplicate priorities", () => {
    const heap = createMinHeap();

    heap.insert("A", 5);
    heap.insert("B", 5);
    heap.insert("C", 2);

    assert.equal(heap.extractMin().priority, 2);
    assert.equal(heap.extractMin().priority, 5);
    assert.equal(heap.extractMin().priority, 5);
});

test("rejects non-finite priorities", () => {
    const heap = createMinHeap();

    assert.throws(() => heap.insert("A", NaN), TypeError);
    assert.throws(() => heap.insert("A", Infinity), TypeError);
    assert.throws(() => heap.insert("A", -Infinity), TypeError);
});

test("rejects negative priorities", () => {
    const heap = createMinHeap();

    assert.throws(
        () => heap.insert("A", -5),
        RangeError
    );
});

test("does not expose internal heap entries", () => {
    const heap = createMinHeap();

    heap.insert("A", 10);

    const item = heap.peek();
    item.priority = 1;

    assert.equal(heap.peek().priority, 10);
});
