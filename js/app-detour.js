/* Drawsio v6.1 - the way of an angled line around the shapes that stand between its ends
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
Object.assign(DrawingApp.prototype, {
    // Whether a horizontal or vertical piece runs through a box that is grown by some margin
    pieceHits([x1, y1], [x2, y2], box, margin) {
        return Math.max(x1, x2) > box.x - margin && Math.min(x1, x2) < box.x + box.width + margin &&
            Math.max(y1, y2) > box.y - margin && Math.min(y1, y2) < box.y + box.height + margin;
    },

    // The boxes a line has to go around. Not labels, they are often written on a line, and nothing that
    // touches one of its ends: a frame around a shape, or a small picture on it.
    obstaclesFor(line, first, last) {
        const touch = (a, b) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
        return this.elements
            .filter(element => element.type !== 'text' && this.canHoldLines(element) &&
                element.id !== line.startId && element.id !== line.endId)
            .map(element => this.getElementBounds(element))
            .filter(box => !touch(box, first) && !touch(box, last));
    },

    // Corners in world coordinates for a line that is in the way of nothing, or null when its own way is
    // free or there is no other. first and last are the boxes of its ends. needed: it has no way of its own,
    // because an end is on a fixed point that looks elsewhere.
    findDetour(line, from, to, first, last, needed = false) {
        const obstacles = this.obstaclesFor(line, first, last);
        const hitBy = (points) => obstacles.filter(box => points.some((point, i) => i && this.pieceHits(points[i - 1], point, box, DETOUR_TOUCH)));
        const hit = needed ? [] : hitBy(this.linePoints(line).map(([x, y]) => [line.x + x, line.y + y]));
        if (!hit.length && !needed) return null;

        // Lines between the same two shapes share one way, seen from the same end, and lie side by side on it
        const lines = from && to ? this.linesBetween(line, from, to) : [line];
        const side = lines.length > 1 ? this.sideDistance(line, from, to) : 0;
        const spread = lines.length > 1 ? Math.abs(this.sideDistance(lines[0], from, to)) : 0;
        const turned = lines.length > 1 && from.id > to.id;
        const ends = [{ shape: from, box: first, side: line.startSide }, { shape: to, box: last, side: line.endSide }];
        if (turned) ends.reverse();

        const scale = line.scale || 1;
        for (const wanted of DETOUR_MARGINS) {
            const margin = wanted * scale + spread;
            const [starts, goals] = ends.map(end => this.detourExits(line, end, margin));
            const own = ends.filter(end => end.shape).map(end => end.box);
            let walls = hit;
            // Only shapes that turn out to be in the way are looked at, so a crowded drawing stays quick
            for (let tries = 0; tries < DETOUR_TRIES; tries++) {
                const points = this.shortestWay(starts, goals, walls, own, margin, DETOUR_BEND_COST * scale);
                if (!points) break;
                const more = hitBy(points).filter(box => !walls.includes(box));
                if (!more.length) {
                    const beside = side ? this.besideWay(line, points, ends, side) : points;
                    return turned ? beside.reverse() : beside;
                }
                walls = [...walls, ...more];
            }
        }
        if (!needed) return null;
        // No room: at least the ends are where they belong
        const [starts, goals] = ends.map(end => this.detourExits(line, end, DETOUR_MARGINS[0] * scale));
        return this.shortestWay(starts, goals, [], [], 0, DETOUR_BEND_COST * scale);
    },

    // Where a line can leave a shape: on each side from the outline (dock) straight to a point beside it (exit)
    detourExits(line, { shape, box, side }, margin) {
        if (!shape) return [{ dock: [box.x, box.y], exit: [box.x, box.y], direction: -1 }];
        const { x, y } = this.shapeCenter(box);
        return DETOUR_DIRECTIONS.map(([dx, dy], direction) => {
            const distance = this.outlineDistance(shape, dx, dy, line);
            return {
                direction,
                dock: [round(x + dx * distance), round(y + dy * distance)],
                exit: [round(x + dx * (box.width / 2 + margin)), round(y + dy * (box.height / 2 + margin))]
            };
        }).filter(({ direction }) => !side || CONNECTION_SIDES[direction] === side);
    },

    // The same way, moved sideways by some distance
    besideWay(line, points, ends, side) {
        const directions = points.slice(1).map(([x, y], i) => [Math.sign(x - points[i][0]), Math.sign(y - points[i][1])]);
        const shift = ([dx, dy]) => [-dy * side, dx * side];
        const dock = ({ shape, box }, dx, dy, [x, y]) => {
            const center = this.shapeCenter(box);
            const distance = this.outlineDistance(shape, dx, dy, line, { x, y });
            return [round(center.x + x + dx * distance), round(center.y + y + dy * distance)];
        };
        return points.map(([x, y], i) => {
            const before = directions[i - 1];
            const after = directions[i];
            if (!before) return dock(ends[0], after[0], after[1], shift(after));
            if (!after) return dock(ends[1], -before[0], -before[1], shift(before));
            const [a, b] = [shift(before), shift(after)];
            return [round(x + a[0] + b[0]), round(y + a[1] + b[1])];
        });
    },

    // The A* algorithm on the lines along all walls: the shortest way, where every bend counts as some
    // extra length. ends are the two shapes themselves, the way must not lead through them either.
    shortestWay(starts, goals, walls, ends, margin, bendCost) {
        const blocks = [...walls, ...ends].map(box => ({
            left: round(box.x - margin), right: round(box.x + box.width + margin),
            top: round(box.y - margin), bottom: round(box.y + box.height + margin)
        }));
        const sorted = (values) => [...new Set(values)].sort((a, b) => a - b);
        const exits = [...starts, ...goals].map(({ exit }) => exit);
        const xs = sorted([...blocks.flatMap(block => [block.left, block.right]), ...exits.map(([x]) => x)]);
        const ys = sorted([...blocks.flatMap(block => [block.top, block.bottom]), ...exits.map(([, y]) => y)]);
        const inside = (x, y) => blocks.some(block => x > block.left && x < block.right && y > block.top && y < block.bottom);
        // The pieces of the grid that lead through a block: [to the right, downwards] from each crossing
        const closed = [0, 1].map(() => new Uint8Array(xs.length * ys.length));
        for (const block of blocks) {
            const [left, right] = [xs.indexOf(block.left), xs.indexOf(block.right)];
            const [top, bottom] = [ys.indexOf(block.top), ys.indexOf(block.bottom)];
            for (let xi = left; xi < right; xi++) {
                for (let yi = top; yi < bottom; yi++) {
                    if (yi > top) closed[0][xi * ys.length + yi] = 1;
                    if (xi > left) closed[1][xi * ys.length + yi] = 1;
                }
            }
        }
        const reachable = ({ dock, exit }) => !inside(...exit) && !walls.some(box => this.pieceHits(dock, exit, box, DETOUR_TOUCH));
        const length = ([x1, y1], [x2, y2]) => Math.abs(x2 - x1) + Math.abs(y2 - y1);

        // A state is a crossing of the grid and the direction it was reached in
        const heap = [];
        const open = goals.filter(reachable);
        const push = (state) => {
            // total: with at least the way that is still left
            state.total = state.cost + (state.goal ? 0 : Math.min(...open.map(goal => length([xs[state.xi], ys[state.yi]], goal.exit))));
            let i = heap.push(state) - 1;
            while (i) {
                const parent = (i - 1) >> 1;
                if (heap[parent].total <= state.total) break;
                heap[i] = heap[parent];
                i = parent;
            }
            heap[i] = state;
        };
        const pop = () => {
            const top = heap[0];
            const moved = heap.pop();
            if (!heap.length) return top;
            let i = 0;
            for (;;) {
                let child = i * 2 + 1;
                if (child >= heap.length) break;
                if (child + 1 < heap.length && heap[child + 1].total < heap[child].total) child++;
                if (heap[child].total >= moved.total) break;
                heap[i] = heap[child];
                i = child;
            }
            heap[i] = moved;
            return top;
        };

        for (const start of starts.filter(reachable)) {
            const directions = start.direction < 0 ? [0, 1, 2, 3] : [start.direction];
            for (const direction of directions) {
                push({ xi: xs.indexOf(start.exit[0]), yi: ys.indexOf(start.exit[1]), direction, cost: length(start.dock, start.exit), before: null, start });
            }
        }
        const done = new Uint8Array(xs.length * ys.length * 4);
        while (heap.length) {
            const state = pop();
            const { xi, yi, direction, cost } = state;
            if (state.goal) return this.wayPoints(state, xs, ys);
            const key = (xi * ys.length + yi) * 4 + direction;
            if (done[key]) continue;
            done[key] = 1;

            for (const goal of open) {
                if (goal.exit[0] !== xs[xi] || goal.exit[1] !== ys[yi]) continue;
                // The opposite of the side it leaves by; directions are numbered so that this is the next but one
                const into = goal.direction < 0 ? direction : (goal.direction + 2) % 4;
                if ((into + 2) % 4 === direction) continue;
                push({ xi, yi, direction, goal, before: state, cost: cost + length(goal.exit, goal.dock) + (into === direction ? 0 : bendCost) });
            }
            DETOUR_DIRECTIONS.forEach(([dx, dy], next) => {
                if ((next + 2) % 4 === direction) return;           // never straight back
                const nextX = xi + dx;
                const nextY = yi + dy;
                if (nextX < 0 || nextY < 0 || nextX >= xs.length || nextY >= ys.length) return;
                if (closed[dx ? 0 : 1][Math.min(xi, nextX) * ys.length + Math.min(yi, nextY)]) return;
                if (done[(nextX * ys.length + nextY) * 4 + next]) return;
                push({
                    xi: nextX, yi: nextY, direction: next, before: state,
                    cost: cost + length([xs[xi], ys[yi]], [xs[nextX], ys[nextY]]) + (next === direction ? 0 : bendCost)
                });
            });
        }
        return null;
    },

    // From the last state back to the start, without the points that lie on a straight piece
    wayPoints(last, xs, ys) {
        const points = [last.goal.dock];
        let state = last;
        for (; state.before; state = state.before) points.push([xs[state.before.xi], ys[state.before.yi]]);
        points.push(state.start.dock);
        points.reverse();
        const corners = [];
        for (const point of points) {
            const [a, b] = corners.slice(-2);
            const newest = corners[corners.length - 1];
            if (newest && newest[0] === point[0] && newest[1] === point[1]) continue;
            if (b && ((a[0] === b[0] && b[0] === point[0]) || (a[1] === b[1] && b[1] === point[1]))) corners.pop();
            corners.push(point);
        }
        return corners;
    }
});
