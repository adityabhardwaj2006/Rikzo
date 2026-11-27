
function createMinHeap() {
    const heap = [];

    function swap(i, j) {
        [heap[i], heap[j]] = [heap[j], heap[i]];
    }

    // Move a newly inserted element towards the root.
    function siftUp(index) {
        while (index > 0) {
            const parentIndex = Math.floor((index - 1) / 2);

            if (heap[parentIndex].priority <= heap[index].priority) {
                break;
            }

            swap(parentIndex, index);
            index = parentIndex;
        }
    }

    // Move the root down until the heap property is restored.
    function siftDown(index) {
        while (true) {
            const leftIndex = 2 * index + 1;
            const rightIndex = 2 * index + 2;

            let smallestIndex = index;

            if (
                leftIndex < heap.length &&
                heap[leftIndex].priority < heap[smallestIndex].priority
            ) {
                smallestIndex = leftIndex;
            }

            if (
                rightIndex < heap.length &&
                heap[rightIndex].priority < heap[smallestIndex].priority
            ) {
                smallestIndex = rightIndex;
            }

            if (smallestIndex === index) {
                break;
            }

            swap(index, smallestIndex);
            index = smallestIndex;
        }
    }

    function insert(value, priority) {
        if (!Number.isFinite(priority)) {
            throw new TypeError("Priority must be a finite number");
        }

        if (priority < 0) {
            throw new RangeError("Priority cannot be negative");
        }

        heap.push({ value, priority });

        siftUp(heap.length - 1);
    }

    function extractMin() {
        if (heap.length === 0) {
            return null;
        }

        const minimum = heap[0];
        const last = heap.pop();

        if (heap.length > 0) {
            heap[0] = last;
            siftDown(0);
        }

        return { ...minimum };
    }

    function peek() {
        if (heap.length === 0) {
            return null;
        }

        return { ...heap[0] };
    }

    return {
        insert,
        extractMin,
        peek,

        get size() {
            return heap.length;
        },

        get isEmpty() {
            return heap.length === 0;
        }
    };
}

module.exports = { createMinHeap };
