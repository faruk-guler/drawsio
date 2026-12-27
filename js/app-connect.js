/* Drawsio v6.1 - connectors: lines that hold on to shapes and follow them
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
// Only lines with connector: true do this, a plain line or arrow stays where it was drawn.
// A line stores the ids of its shapes as startId and endId; its position is stored as for any other
// line, so exports and older versions need to know nothing about this. The id of a shape that was
// deleted stays: that end is simply free, and holds on again when undo brings the shape back.
Object.assign(DrawingApp.prototype, {
    canHoldLines(element) {
        return !this.isLinear(element) && element.type !== 'pen';
    },

    // property is 'startId' or 'endId'
    connectedShape(line, property) {
        const id = line[property];
        return (id && this.elements.find(element => element.id === id && this.canHoldLines(element))) || null;
    },

    // side is one of CONNECTION_SIDES when the end stays on that point of the shape, otherwise the line
    // chooses for itself where to end
    setConnection(line, property, id, side) {
        if (id) line[property] = id;
        else delete line[property];
        const sideProperty = property === 'startId' ? 'startSide' : 'endSide';
        if (id && side) line[sideProperty] = side;
        else delete line[sideProperty];
    },

    isPinned(line) {
        return Boolean((line.startSide && this.connectedShape(line, 'startId')) || (line.endSide && this.connectedShape(line, 'endId')));
    },

    // A fixed point in the middle of a side, on the outline or as far from it as the end of a line stays
    sidePoint(shape, side, line, onOutline = false) {
        const [dx, dy] = DETOUR_DIRECTIONS[CONNECTION_SIDES.indexOf(side)];
        const center = this.shapeCenter(this.getElementBounds(shape));
        const distance = this.outlineDistance(shape, dx, dy, line) - (onOutline ? CONNECTION_GAP * (line.scale || 1) : 0);
        return { x: center.x + dx * distance, y: center.y + dy * distance };
    },

    // The fixed point of a shape that is meant by a place on the canvas
    sideAt(point, shape) {
        const box = this.getElementBounds(shape);
        const reach = Math.min(CONNECTION_POINT_REACH / this.zoomLevel, Math.min(box.width, box.height) / 4);
        if (point.x < box.x - reach || point.x > box.x + box.width + reach ||
            point.y < box.y - reach || point.y > box.y + box.height + reach) return undefined;
        return CONNECTION_SIDES.find(side => {
            const { x, y } = this.sidePoint(shape, side, {}, true);
            return Math.hypot(point.x - x, point.y - y) <= reach;
        });
    },

    shapeCenter(shape) {
        return { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 };
    },

    // The shape an end holds on to when it is dropped at point, as { shape, side }. Not one the line starts inside of:
    // a line within a shape, or from a box to the frame around it, was meant the way it was drawn.
    // A label that lies on a shape stands for that shape. What a filled shape covers cannot be meant.
    connectTarget(point, otherEnd, taken = null) {
        let label = null;
        let gapped = null;      // a person or bulb, pointed at between its parts: what is seen there goes first
        for (let i = this.elements.length - 1; i >= 0; i--) {
            const shape = this.elements[i];
            if (!this.canHoldLines(shape)) continue;
            const side = this.sideAt(point, shape);
            if (!side && !this.isPointInElement(point.x, point.y, shape)) continue;
            // A frame around other shapes is only meant near its edge, and what a person or bulb stands on
            // not in the gaps of that one
            if (shape === taken || (!side && gapped && this.encloses(shape, gapped.shape)) ||
                (otherEnd && this.isPointInElement(otherEnd.x, otherEnd.y, shape, false, -this.hitTolerance(false))) ||
                (!side && this.isInHollow(point.x, point.y, { ...shape, fillColor: 'transparent' }) && this.surroundsShapes(shape))) {
                if (this.coversPoint(shape, point)) break;
                continue;
            }
            if (!side && !label && this.isInGap(point.x, point.y, shape)) {
                gapped = gapped || { shape, side };
                continue;
            }
            if (shape.type === 'text') {
                label = label || { shape, side };
                continue;
            }
            if (!label) return { shape, side };
            const middle = this.shapeCenter(label.shape);
            return this.isPointInElement(middle.x, middle.y, shape) ? { shape, side } : label;
        }
        return label || gapped;
    },

    // Only shapes that can be seen: a filled frame lies below them
    surroundsShapes(shape) {
        const outer = this.getElementBounds(shape);
        const from = shape.fillColor === 'transparent' ? 0 : this.elements.indexOf(shape);
        return this.elements.slice(from).some(element => {
            if (element === shape || element.type === 'text' || !this.canHoldLines(element)) return false;
            const box = this.getElementBounds(element);
            return box.x > outer.x && box.x + box.width < outer.x + outer.width &&
                box.y > outer.y && box.y + box.height < outer.y + outer.height;
        });
    },

    // A line that is being drawn from start to end
    placeLine(line, start, end, freely) {
        line.x = start.x;
        line.y = start.y;
        line.width = end.x - start.x;
        line.height = end.y - start.y;
        const free = freely || !line.connector;
        const from = free ? null : this.connectTarget(start, end);
        const to = free ? null : this.connectTarget(end, start, from && from.shape);
        this.setConnection(line, 'startId', from && from.shape.id, from && from.side);
        this.setConnection(line, 'endId', to && to.shape.id, to && to.side);
        this.routeLine(line);
    },

    // One end of a finished line was dragged to where it is now
    placeLineEnd(line, property, freely) {
        const start = { x: line.x, y: line.y };
        const end = { x: line.x + line.width, y: line.y + line.height };
        const [point, otherPoint, otherProperty] = property === 'startId' ? [start, end, 'endId'] : [end, start, 'startId'];
        const other = this.connectedShape(line, otherProperty);
        const target = freely || !line.connector ? null : this.connectTarget(point, other ? this.shapeCenter(other) : otherPoint, other);
        this.setConnection(line, property, target && target.shape.id, target && target.side);
        this.routeLine(line);
    },

    // The corners of a line, seen from its start. An angled one runs along one axis, crosses over at
    // bend and goes on along the same axis.
    linePoints(line) {
        const { width, height, vertical } = line;
        if (line.route) return line.route;
        const straight = [[0, 0], [width, height]];
        if (!line.elbow || Math.abs(vertical ? width : height) < 0.01) return straight;
        const bend = line.bend === undefined ? (vertical ? height : width) / 2 : line.bend;
        const points = vertical
            ? [[0, 0], [0, bend], [width, bend], [width, height]]
            : [[0, 0], [bend, 0], [bend, height], [width, height]];
        return points.filter(([x, y], i) => !i || Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) > 0.01);
    },

    // The directions in which a line leaves its start and arrives at its end
    lineAngles(line) {
        const points = this.linePoints(line);
        const angle = ([x1, y1], [x2, y2]) => Math.atan2(y2 - y1, x2 - x1);
        return [angle(points[0], points[1]), angle(points[points.length - 2], points[points.length - 1])];
    },

    // The length an arrow head is measured by: the whole shaft, or twice the short piece an angled one ends with
    headRoom(line) {
        const points = this.linePoints(line);
        const piece = (i) => Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
        if (points.length === 2) return piece(1);
        return 2 * Math.min(piece(points.length - 1), line.bothEnds ? piece(1) : Infinity);
    },

    // An angled line leaves and reaches its shapes at a right angle, on the sides that have the most room between them
    routeElbow(line) {
        const from = this.connectedShape(line, 'startId');
        const to = this.connectedShape(line, 'endId');
        const boxOf = (shape, x, y) => (shape ? this.getElementBounds(shape) : { x, y, width: 0, height: 0 });
        const first = boxOf(from, line.x, line.y);
        const last = boxOf(to, line.x + line.width, line.y + line.height);
        const gap = (at, size) => Math.max(last[at] - first[at] - first[size], first[at] - last[at] - last[size]);
        const startSide = from && line.startSide;
        const endSide = to && line.endSide;
        const vertical = startSide && endSide
            ? ['top', 'bottom'].includes(startSide)
            : gap('y', 'height') > gap('x', 'width');
        const [along, across] = vertical ? ['y', 'x'] : ['x', 'y'];
        const a = this.shapeCenter(first);
        const b = this.shapeCenter(last);
        const direction = Math.sign(b[along] - a[along]) || 1;
        // Ends on fixed points that do not face each other need a way of their own
        let facing = true;
        if (startSide || endSide) {
            const sides = vertical ? ['bottom', 'top'] : ['right', 'left'];
            if (direction < 0) sides.reverse();
            facing = (!startSide || startSide === sides[0]) && (!endSide || endSide === sides[1]) &&
                gap(along, vertical ? 'height' : 'width') >= ELBOW_END_ROOM * 2 * (line.scale || 1);
        }

        let side = 0;
        if (from && to) {
            const beside = this.sideOffset(line, from, to);
            side = Math.hypot(beside.x, beside.y) * Math.sign(beside[across] || beside[along]);
        }
        let startAcross = a[across] + side;
        let endAcross = b[across] + side;
        const startFixed = !from || startSide;
        const endFixed = !to || endSide;
        if (!(startFixed && endFixed) && Math.abs(startAcross - endAcross) < ELBOW_STRAIGHTEN * (line.scale || 1)) {
            const level = startFixed ? startAcross : (endFixed ? endAcross : (startAcross + endAcross) / 2);
            startAcross = endAcross = level;
        }
        const reach = (shape, center, towards, level) => (shape
            ? this.outlineDistance(shape, vertical ? 0 : towards, vertical ? towards : 0, line, { [along]: 0, [across]: level - center[across] })
            : 0);
        let startAlong = a[along] + direction * reach(from, a, direction, startAcross);
        let endAlong = b[along] - direction * reach(to, b, -direction, endAcross);
        // Shapes that touch or overlap leave no room between them
        if ((from || to) && (endAlong - startAlong) * direction < 1) [startAlong, endAlong] = [a[along], b[along]];

        const tidy = (shape, value) => (shape ? round(value) : value);
        const start = { [along]: tidy(from, startAlong), [across]: tidy(from, startAcross) };
        const end = { [along]: tidy(to, endAlong), [across]: tidy(to, endAcross) };
        Object.assign(line, { x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y });
        // Lines side by side cross over one after the other, in the order that keeps them apart
        const span = end[along] - start[along];
        const room = Math.abs(span) * 0.3;
        const shift = -side * direction * Math.sign(end[across] - start[across]);
        line.bend = round(line.bendRatio ? span * line.bendRatio : span / 2 + Math.max(-room, Math.min(room, shift)));
        if (vertical) line.vertical = true;
        else delete line.vertical;

        // A bend that was moved by hand is where it was wanted
        delete line.route;
        if ((facing && line.bendRatio) || !(from || to)) return;
        const points = this.findDetour(line, from, to, first, last, !facing);
        if (!points) return;
        const [[x, y]] = points;
        const [endX, endY] = points[points.length - 1];
        Object.assign(line, { x, y, width: endX - x, height: endY - y });
        line.route = points.map(([px, py]) => [px - x, py - y]);
    },

    // The middle piece was dragged to this distance from the start. It is kept as a part of the length, so
    // that it stays between the shapes when they move. Near its usual place it goes back there for good.
    placeBend(line, distance, freely) {
        delete line.bendRatio;
        this.routeLine(line);
        if (!freely && Math.abs(distance - line.bend) <= SNAP_REACH / this.zoomLevel) return;
        const span = line.vertical ? line.height : line.width;
        const length = Math.abs(span);
        const room = Math.min(ELBOW_END_ROOM * (line.scale || 1), length / 2);
        line.bendRatio = Math.max(room, Math.min(length - room, distance * Math.sign(span))) / length;
        this.routeLine(line);
    },

    // A connected end points to the centre of its shape and stops at the outline
    routeLine(line) {
        if (line.elbow) {
            this.routeElbow(line);
            return;
        }
        delete line.bend;
        delete line.bendRatio;
        delete line.vertical;
        delete line.route;
        const from = this.connectedShape(line, 'startId');
        const to = this.connectedShape(line, 'endId');
        if (!from && !to) return;
        const startSide = from && line.startSide;
        const endSide = to && line.endSide;
        const endAt = (shape, side) => (side ? this.sidePoint(shape, side, line) : this.shapeCenter(shape));
        const start = from ? endAt(from, startSide) : { x: line.x, y: line.y };
        const end = to ? endAt(to, endSide) : { x: line.x + line.width, y: line.y + line.height };
        const beside = from && to ? this.sideOffset(line, from, to) : { x: 0, y: 0 };
        for (const point of [start, end]) {
            point.x += beside.x;
            point.y += beside.y;
        }
        const length = Math.hypot(end.x - start.x, end.y - start.y);
        if (length < 1) return;             // one on top of the other: there is no direction

        const dx = (end.x - start.x) / length;
        const dy = (end.y - start.y) / length;
        let first = from && !startSide ? this.outlineDistance(from, dx, dy, line, beside) : 0;
        let last = length - (to && !endSide ? this.outlineDistance(to, -dx, -dy, line, beside) : 0);
        // Shapes that touch or overlap leave no room between them
        if (last - first < 1) [first, last] = [0, length];

        // Rounded, so that the same place always gives the same numbers and no empty undo step
        const x1 = from ? round(start.x + dx * first) : start.x;
        const y1 = from ? round(start.y + dy * first) : start.y;
        const x2 = to ? round(start.x + dx * last) : end.x;
        const y2 = to ? round(start.y + dy * last) : end.y;
        Object.assign(line, { x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
    },

    // Those that share the room between two shapes; a line on a fixed point keeps its place
    linesBetween(line, from, to) {
        if (this.isPinned(line)) return [line];
        const lines = this.elements.filter(other => this.isLinear(other) && !this.isPinned(other) &&
            ((other.startId === from.id && other.endId === to.id) || (other.startId === to.id && other.endId === from.id)));
        if (!lines.includes(line)) lines.push(line);        // it is still being drawn
        return lines;
    },

    // Lines between the same two shapes lie side by side, in whichever direction each of them points
    sideOffset(line, from, to) {
        const offset = this.sideDistance(line, from, to);
        if (!offset) return { x: 0, y: 0 };
        const [a, b] = (from.id < to.id ? [from, to] : [to, from]).map(shape => this.shapeCenter(shape));
        const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return { x: -(b.y - a.y) / length * offset, y: (b.x - a.x) / length * offset };
    },

    // How far a line is moved to the side, seen from the shape with the lower id
    sideDistance(line, from, to) {
        const lines = this.linesBetween(line, from, to);
        if (lines.length < 2) return 0;
        const wanted = CONNECTION_SPACING * Math.max(...lines.map(other => other.scale || 1)) +
            Math.max(...lines.map(other => this.strokeSize(other))) * 2;
        // Closer together when there are many, all of them have to end at the smaller shape
        const boxes = [from, to].map(shape => this.getElementBounds(shape));
        const room = Math.min(...boxes.flatMap(box => [box.width, box.height])) * 0.7;
        return Math.min(wanted, room / (lines.length - 1)) * (lines.indexOf(line) - (lines.length - 1) / 2);
    },

    // Before every undo step: a line that came or went makes the others beside it move, and any shape
    // can stand in the way of an angled one now, or no longer
    arrangeLines() {
        for (const line of this.elements) {
            if (!this.isLinear(line)) continue;
            if (!line.elbow && !(this.connectedShape(line, 'startId') && this.connectedShape(line, 'endId'))) continue;
            const { x, y, width, height } = line;
            this.routeLine(line);
            // The last digits of a free end are not worth an undo step
            const same = [line.x - x, line.y - y, line.width - width, line.height - height].every(change => Math.abs(change) < 0.01);
            if (same) Object.assign(line, { x, y, width, height });
        }
    },

    // How far it is from the centre of a shape to a little outside its outline. Searched from the outside,
    // because a star or a cross has gaps, and with the hit test, which knows every kind of shape.
    outlineDistance(shape, dx, dy, line, beside = { x: 0, y: 0 }) {
        const box = { ...shape, ...this.getElementBounds(shape) };   // the size can be negative during a resize
        const center = this.shapeCenter(box);
        const gap = CONNECTION_GAP * (line.scale || 1) + (shape.type === 'text' || shape.type === 'image' ? 0 : this.strokeSize(shape) / 2);
        const reach = gap - this.hitTolerance(false);                // the same at any zoom
        const inside = (distance) => this.isPointInElement(
            center.x + beside.x + dx * distance, center.y + beside.y + dy * distance, box, false, reach);
        const step = (Math.hypot(box.width, box.height) / 2 + gap * 2) / 64;
        for (let i = 63; i > 0; i--) {
            if (!inside(step * i)) continue;
            let [near, far] = [step * i, step * (i + 1)];
            for (let tries = 0; tries < 12; tries++) {
                const middle = (near + far) / 2;
                if (inside(middle)) near = middle; else far = middle;
            }
            return far;
        }
        // Beside the tip of a triangle, for example, there may be nothing: end level with a line to its centre
        return beside.x || beside.y ? this.outlineDistance(shape, dx, dy, line) : 0;
    },

    // Takes every line along that is connected to one of these shapes
    followShapes(shapes) {
        const ids = new Set(shapes.map(shape => shape.id));
        for (const line of this.elements) {
            if (this.isLinear(line) && (ids.has(line.startId) || ids.has(line.endId))) this.routeLine(line);
        }
    },

    // Lines dragged without any of their shapes let go of them
    releaseDraggedLines() {
        for (const line of this.selection) {
            if (!this.isLinear(line)) continue;
            const shapes = [this.connectedShape(line, 'startId'), this.connectedShape(line, 'endId')];
            if (shapes.some(shape => shape && this.selection.includes(shape))) continue;
            this.setConnection(line, 'startId', null);
            this.setConnection(line, 'endId', null);
            if (line.elbow) this.routeLine(line);
        }
    },

    // Shows what the line under the pointer is going to hold on to
    drawConnectionHints() {
        const line = this.currentElement || (this.isResizing ? this.gestureElement : null);
        if (!this.isDrawing && this.hoverTarget && this.elements.includes(this.hoverTarget.shape)) {
            this.drawConnectionPoints(this.hoverTarget.shape, this.hoverTarget.side);
        }
        if (!line || !this.isLinear(line)) return;
        const ctx = this.ctx;
        ctx.save();
        ctx.strokeStyle = SELECTION_COLOR;
        ctx.lineWidth = 2 / this.zoomLevel;
        const pad = 6 / this.zoomLevel;
        for (const property of ['startId', 'endId']) {
            const shape = this.connectedShape(line, property);
            if (!shape) continue;
            const { x, y, width, height } = this.getElementBounds(shape);
            ctx.strokeRect(x - pad, y - pad, width + pad * 2, height + pad * 2);
            this.drawConnectionPoints(shape, property === 'startId' ? line.startSide : line.endSide);
        }
        ctx.restore();
    },

    // The fixed points of a shape; the one an end is on, or would be, is filled
    drawConnectionPoints(shape, chosen) {
        const ctx = this.ctx;
        ctx.save();
        ctx.strokeStyle = SELECTION_COLOR;
        ctx.lineWidth = 1.5 / this.zoomLevel;
        for (const side of CONNECTION_SIDES) {
            const { x, y } = this.sidePoint(shape, side, {}, true);
            ctx.fillStyle = side === chosen ? SELECTION_COLOR : '#ffffff';
            ctx.beginPath();
            ctx.arc(x, y, CONNECTION_POINT_SIZE * (side === chosen ? 1.5 : 1) / this.zoomLevel, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
        }
        ctx.restore();
    },

    // With the connector tool on, the shape under the pointer shows where a line can start
    updateHoverTarget(pos) {
        const target = pos && this.currentTool === 'connector' ? this.connectTarget(pos, null) : null;
        const before = this.hoverTarget;
        if ((target && target.shape) === (before && before.shape) && (target && target.side) === (before && before.side)) return;
        this.hoverTarget = target;
        this.scheduleRedraw();
    }
});
