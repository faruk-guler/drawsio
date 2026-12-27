/* Drawsio v6.1 - shape factory and geometry: hit testing, bounds, resize handles, normalising
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
Object.assign(DrawingApp.prototype, {
    // On a zoomed out canvas everything new is drawn larger, otherwise a label could hardly be read and
    // a shape would lose its hand-drawn look. In steps, so that shapes drawn at almost the same zoom
    // match each other.
    newScale() {
        return this.zoomLevel >= 0.8 ? 1 : Math.min(MAX_SCALE, Math.round(3 / this.zoomLevel) / 3);
    },

    newLabelSize() {
        return Math.min(TEXT_MAX_FONT, Math.round(TEXT_NEW_LABEL_SIZE * this.newScale()));
    },

    // Line width in world units; strokeWidth is the number on the slider
    strokeSize(element) {
        return (element.strokeWidth || 1) * (element.scale || 1);
    },

    // tool is the type of the element, except for a connector: that is an arrow which holds on to shapes
    createElement(tool, x, y, endX, endY, textContent = '') {
        const type = tool === 'connector' ? 'arrow' : tool;
        const strokeColor = document.getElementById('strokeColor').value;
        const fillColor = this.currentFill();
        const strokeWidth = parseInt(document.getElementById('strokeWidth').value, 10) || 1;
        const element = {
            id: this.uid(),
            type,
            x,
            y,
            width: endX - x,
            height: endY - y,
            strokeColor,
            fillColor,
            strokeWidth,
            // Stored per element so a drawing reopened later looks the same as when it was made
            roughness: this.roughness
        };

        const scale = this.newScale();
        if (scale !== 1) element.scale = scale;     // for a label or picture only drawnScale() needs it

        if (type === 'pen') {
            element.path = [];
        } else if (type === 'image') {
            element.src = '';
        } else if (type === 'text') {
            element.text = textContent;
            element.fontSize = this.newLabelSize();
            this.measureTextElement(element);
        }
        for (const property of Object.keys(STYLE_TOGGLES)) {
            const wanted = property === 'dashed' ? this.dashedNext : this[property];
            if (wanted && this.styleApplies(property, element)) element[property] = true;
        }
        if (tool === 'connector') {
            element.connector = true;
            if (!this.straightConnector) element.elbow = true;
        }
        return element;
    },

    getElementAt(x, y) {
        let hollow = null;
        for (let i = this.elements.length - 1; i >= 0; i--) {
            const element = this.elements[i];
            if (!this.isPointInElement(x, y, element)) continue;
            if (!this.isInHollow(x, y, element)) {
                // In the gaps of a person or bulb that stands on a large box, the click means what stands there
                return hollow && this.isInGap(x, y, hollow) && this.encloses(element, hollow) ? hollow : element;
            }
            // The empty inside of an unfilled shape: whatever shows through it goes first, but
            // with nothing there the shape can still be picked and moved by its inside.
            hollow = hollow || element;
        }
        return hollow;
    },

    // Inside a shape without fill, away from its outline. The point is tested against a copy that is
    // smaller by twice the tolerance, because the hit test itself reaches out by one tolerance.
    isInHollow(x, y, element, isErasing = false) {
        if (GAPPED_SHAPES[element.type]) return this.isInGap(x, y, element, isErasing, element.fillColor === 'transparent');
        if (element.fillColor !== 'transparent' || !FILLABLE_TYPES.includes(element.type)) return false;
        const inset = this.hitTolerance(isErasing) * 2 + this.outlineReach(element);
        const box = this.getElementBounds(element);
        if (box.width <= inset * 2 || box.height <= inset * 2) return false;
        return this.isPointInElement(x, y, {
            type: element.type,
            x: box.x + inset,
            y: box.y + inset,
            width: box.width - inset * 2,
            height: box.height - inset * 2
        }, isErasing, 0);
    },

    // Between the painted parts of a person or bulb, where whatever is below can be seen. The hit test
    // counts that as part of the shape. An unfilled one is as empty inside its parts.
    isInGap(x, y, element, isErasing = false, unfilled = false) {
        const shape = GAPPED_SHAPES[element.type];
        if (!shape) return false;
        const box = this.getElementBounds(element);
        const reach = this.outlineReach(element) + (isErasing || unfilled ? this.hitTolerance(isErasing) : 0);
        const place = ([px, py]) => [box.x + box.width * px, box.y + box.height * py];
        const near = (from, to) => this.getDistanceToSegment(x, y, ...from, ...to) <= reach;
        return !shape.lines.some(([x1, y1, x2, y2]) => near(place([x1, y1]), place([x2, y2]))) &&
            !shape.parts.some(part => {
                const points = part.map(place);
                return (!unfilled && this.isPointInPolygon(x, y, points)) ||
                    points.some((point, i) => near(point, points[(i + 1) % points.length]));
            });
    },

    encloses(outer, inner) {
        const a = this.getElementBounds(outer);
        const b = this.getElementBounds(inner);
        return a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;
    },

    // Nothing below the element can be seen at this point
    coversPoint(element, { x, y }) {
        const filled = element.type === 'image' || (FILLABLE_TYPES.includes(element.type) && element.fillColor !== 'transparent');
        return filled && this.isPointInElement(x, y, element, false, -this.hitTolerance(false)) && !this.isInGap(x, y, element);
    },

    // Hit and eraser tolerances are given in screen pixels and converted to world units, so a
    // thin arrow stays grabbable when zoomed out and the eraser does not wipe half the canvas
    // when zoomed in (they used to be fixed world sizes, which inverted with the zoom).
    hitTolerance(isErasing) {
        return (isErasing ? this.eraserRadius : this.selectionTolerance) / this.zoomLevel;
    },

    // How far the painted line reaches out of the exact shape: half its width, and the wobble of the
    // sketch. Without it a click on a line that can be seen would sometimes miss the shape.
    outlineReach(element) {
        if (element.type === 'text' || element.type === 'image') return 0;
        const wobble = element.type === 'pen' ? 0 : (element.roughness || 0) * 2 * (element.scale || 1);
        return this.strokeSize(element) / 2 + wobble;
    },

    isPointInElement(x, y, element, isErasing = false, reach = this.outlineReach(element)) {
        const { x: ex, y: ey, width, height } = element;
        const tolerance = this.hitTolerance(isErasing) + reach;

        if (['rectangle', 'image', 'text'].includes(element.type)) {
            const minX = Math.min(ex, ex + width) - tolerance;
            const maxX = Math.max(ex, ex + width) + tolerance;
            const minY = Math.min(ey, ey + height) - tolerance;
            const maxY = Math.max(ey, ey + height) + tolerance;
            return x >= minX && x <= maxX && y >= minY && y <= maxY;
        } else if (element.type === 'circle') {
            const centerX = ex + width / 2;
            const centerY = ey + height / 2;
            const radiusX = Math.abs(width) / 2;
            const radiusY = Math.abs(height) / 2;
            // Check if point is inside ellipse with tolerance
            const dx = (x - centerX) / (radiusX + tolerance);
            const dy = (y - centerY) / (radiusY + tolerance);
            return dx * dx + dy * dy <= 1;
        } else if (element.type === 'pen') {
            if (!element.path || element.path.length === 0) return false;
            for (let i = 0; i < element.path.length - 1; i++) {
                const p1 = element.path[i];
                const p2 = element.path[i + 1];
                const dist = this.getDistanceToSegment(x, y, p1.x, p1.y, p2.x, p2.y);
                if (dist <= tolerance) {
                    return true;
                }
            }
            return false;
        } else if (element.type === 'line' || element.type === 'arrow') {
            const points = this.linePoints(element);
            return points.some(([px, py], i) => i &&
                this.getDistanceToSegment(x, y, ex + points[i - 1][0], ey + points[i - 1][1], ex + px, ey + py) <= tolerance) || (element.type === 'arrow' && this.isPointInArrowHead(x, y, element, tolerance));
        } else if (POLYGONS[element.type]) {
            // The bounding box alone would also hit the empty corners next to the shape
            const points = POLYGONS[element.type].map(([px, py]) => [ex + width * px, ey + height * py]);
            return this.isPointInPolygon(x, y, points) || points.some((point, i) => {
                const next = points[(i + 1) % points.length];
                return this.getDistanceToSegment(x, y, point[0], point[1], next[0], next[1]) <= tolerance;
            });
        } else if (element.type === 'person') {
            const headWidth = width * PERSON_HEAD.width;
            const headHeight = height * PERSON_HEAD.height;
            return [
                { type: 'circle', x: ex + (width - headWidth) / 2, y: ey, width: headWidth, height: headHeight },
                // The gap at the neck is the very middle of the shape, where people click
                { type: 'rectangle', x: ex + (width - headWidth) / 2, y: ey + headHeight / 2, width: headWidth, height: headHeight },
                { type: 'rectangle', x: ex, y: ey + height * PERSON_SHOULDERS, width, height: height * (1 - PERSON_SHOULDERS) }
            ].some(part => this.isPointInElement(x, y, part, isErasing, reach));
        } else if (element.type === 'scroll') {
            const r = Math.min(Math.abs(width), Math.abs(height)) * SCROLL_CURL;
            return [
                { type: 'rectangle', x: ex, y: ey, width: r * 2, height: r * 2.5 },
                { type: 'rectangle', x: ex + r * 2, y: ey, width: width - r * 3.5, height },
                { type: 'rectangle', x: ex + r * 2, y: ey + height - r * 2, width: width - r * 2, height: r * 2 }
            ].some(part => this.isPointInElement(x, y, part, isErasing, reach));
        } else if (element.type === 'bulb') {
            // The gaps between the rays belong to it, like the neck of the person
            return [
                { type: 'circle', x: ex, y: ey, width, height: height * BULB_HALO },
                { type: 'rectangle', x: ex + width * BULB_BASE.x, y: ey + height * BULB_BASE.y, width: width * BULB_BASE.width, height: height * BULB_BASE.height }
            ].some(part => this.isPointInElement(x, y, part, isErasing, reach));
        } else if (element.type === 'cylinder') {
            const cylX = ex;
            const cylY = ey;
            const cylWidth = width;
            const cylHeight = height;
            const ellipseRadiusX = Math.abs(cylWidth) / 2;
            const ellipseRadiusY = Math.abs(cylHeight) / 8;

            const topEllipseCenterX = cylX + cylWidth / 2;
            const topEllipseCenterY = cylY + ellipseRadiusY;
            const dxTop = (x - topEllipseCenterX) / (ellipseRadiusX + tolerance);
            const dyTop = (y - topEllipseCenterY) / (ellipseRadiusY + tolerance);
            if (dxTop * dxTop + dyTop * dyTop <= 1) return true;

            const bottomEllipseCenterX = cylX + cylWidth / 2;
            const bottomEllipseCenterY = cylY + cylHeight - ellipseRadiusY;
            const dxBottom = (x - bottomEllipseCenterX) / (ellipseRadiusX + tolerance);
            const dyBottom = (y - bottomEllipseCenterY) / (ellipseRadiusY + tolerance);
            if (dxBottom * dxBottom + dyBottom * dyBottom <= 1) return true;

            const minX = Math.min(cylX, cylX + cylWidth) - tolerance;
            const maxX = Math.max(cylX, cylX + cylWidth) + tolerance;
            const minY = Math.min(cylY + ellipseRadiusY, cylY + cylHeight - ellipseRadiusY) - tolerance;
            const maxY = Math.max(cylY + ellipseRadiusY, cylY + cylHeight - ellipseRadiusY) + tolerance;
            return x >= minX && x <= maxX && y >= minY && y <= maxY;
        }
        return false;
    },

    isPointInArrowHead(x, y, element, tolerance) {
        const { x: x1, y: y1, width, height } = element;
        const size = this.arrowHeadSize(this.unscaled(element)) * (element.scale || 1);
        const [startAngle, endAngle] = this.lineAngles(element);
        const hits = (tipX, tipY, direction) => {
            const [a, b] = [-ARROW_HEAD_ANGLE, ARROW_HEAD_ANGLE].map(side =>
                [tipX - size * Math.cos(direction + side), tipY - size * Math.sin(direction + side)]);
            return this.isPointInPolygon(x, y, [a, [tipX, tipY], b]) ||
                this.getDistanceToSegment(x, y, ...a, tipX, tipY) <= tolerance ||
                this.getDistanceToSegment(x, y, ...b, tipX, tipY) <= tolerance ||
                this.getDistanceToSegment(x, y, ...a, ...b) <= tolerance;
        };
        return hits(x1 + width, y1 + height, endAngle) || (element.bothEnds === true && hits(x1, y1, startAngle + Math.PI));
    },

    getDistanceToSegment(px, py, x1, y1, x2, y2) {
        const l2 = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1);
        if (l2 === 0) return Math.sqrt((px - x1) * (px - x1) + (py - y1) * (py - y1));
        let t = ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / l2;
        t = Math.max(0, Math.min(1, t));
        const nearestX = x1 + t * (x2 - x1);
        const nearestY = y1 + t * (y2 - y1);
        return Math.sqrt((px - nearestX) * (px - nearestX) + (py - nearestY) * (py - nearestY));
    },

    // Ray casting, used for the hit test of every shape in POLYGONS
    isPointInPolygon(px, py, points) {
        let inside = false;
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
            const [xi, yi] = points[i];
            const [xj, yj] = points[j];
            const crosses = (yi > py) !== (yj > py);
            if (crosses && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    },

    // Rectangle around an element in world coordinates (the pen stores its points, not a box)
    getElementBounds(element) {
        if (element.type === 'pen' && Array.isArray(element.path) && element.path.length) {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const point of element.path) {
                minX = Math.min(minX, point.x);
                minY = Math.min(minY, point.y);
                maxX = Math.max(maxX, point.x);
                maxY = Math.max(maxY, point.y);
            }
            const pad = this.strokeSize(element) / 2;
            return {
                x: minX - pad,
                y: minY - pad,
                width: (maxX - minX) + pad * 2,
                height: (maxY - minY) + pad * 2
            };
        }
        if (element.route) {
            const [xs, ys] = [0, 1].map(axis => element.route.map(point => point[axis]));
            const [left, top] = [Math.min(...xs), Math.min(...ys)];
            return { x: element.x + left, y: element.y + top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
        }
        return {
            x: Math.min(element.x, element.x + element.width),
            y: Math.min(element.y, element.y + element.height),
            width: Math.abs(element.width),
            height: Math.abs(element.height)
        };
    },

    // What an element really covers when painted: arrow heads, thick strokes and the sketchy
    // overshoot reach beyond the plain box, and an export cut to that box chops them off.
    getPaintedBounds(element) {
        const box = this.getElementBounds(element);
        if (element.type === 'text' || element.type === 'image') return box;
        const anchor = this.drawAnchor(element);
        const pad = this.strokeSize(element) / 2;
        const scale = element.scale || 1;
        let minX = box.x, minY = box.y, maxX = box.x + box.width, maxY = box.y + box.height;
        for (const drawable of this.getCachedDrawables(element)) {
            for (const set of drawable.sets) {
                for (const { data } of set.ops) {
                    for (let i = 0; i + 1 < data.length; i += 2) {
                        minX = Math.min(minX, anchor.x + data[i] * scale - pad);
                        maxX = Math.max(maxX, anchor.x + data[i] * scale + pad);
                        minY = Math.min(minY, anchor.y + data[i + 1] * scale - pad);
                        maxY = Math.max(maxY, anchor.y + data[i + 1] * scale + pad);
                    }
                }
            }
        }
        if (element.text) {
            // A long text in a flat shape reaches out above and below
            const { y, height } = this.textLayout(element);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y + height);
        }
        return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    },

    // The part of the world that is on screen
    visibleArea() {
        return {
            x: -this.offsetX / this.zoomLevel,
            y: -this.offsetY / this.zoomLevel,
            width: this.viewWidth / this.zoomLevel,
            height: this.viewHeight / this.zoomLevel
        };
    },

    getContentBounds(painted = false, elements = this.elements) {
        if (!elements.length) return null;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const element of elements) {
            const b = painted ? this.getPaintedBounds(element) : this.getElementBounds(element);
            minX = Math.min(minX, b.x);
            minY = Math.min(minY, b.y);
            maxX = Math.max(maxX, b.x + b.width);
            maxY = Math.max(maxY, b.y + b.height);
        }
        if (!isFinite(minX)) return null;
        return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
    },

    isLinear(element) {
        return element.type === 'line' || element.type === 'arrow';
    },

    // Shared by hit testing and painting, so a visible handle is always the one that is grabbed.
    // Lines and arrows only have their two ends, and the middle piece of an angled one: the eight box handles fall on top of each other
    // on a flat line, which made the wrong end move and left no spot to drag the line by.
    getHandles(element) {
        if (!element || element.type === 'pen') return {};
        const { x: elX, y: elY, width: elW, height: elH } = element;
        if (this.isLinear(element)) {
            const handles = {
                end: { x: elX + elW, y: elY + elH },
                start: { x: elX, y: elY }
            };
            const points = this.linePoints(element);
            if (points.length === 4 && !element.route) {
                const [[x1, y1], [x2, y2]] = points.slice(1);
                handles[element.vertical ? 'bendY' : 'bendX'] = { x: elX + (x1 + x2) / 2, y: elY + (y1 + y2) / 2 };
            }
            return handles;
        }
        return {
            tl: { x: elX, y: elY },
            tm: { x: elX + elW / 2, y: elY },
            tr: { x: elX + elW, y: elY },
            ml: { x: elX, y: elY + elH / 2 },
            mr: { x: elX + elW, y: elY + elH / 2 },
            bl: { x: elX, y: elY + elH },
            bm: { x: elX + elW / 2, y: elY + elH },
            br: { x: elX + elW, y: elY + elH }
        };
    },

    getHandleAt(x, y, element) {
        const handles = this.getHandles(element);
        // The grab area is constant on screen, so handles stay reachable when zoomed out
        const reach = (HANDLE_SIZE + HANDLE_GRAB_PADDING) / this.zoomLevel;
        let reachX = reach;
        let reachY = reach;
        if (element && this.isLinear(element)) {
            reachX = reachY = Math.min(reach, Math.hypot(element.width, element.height) / 3);
        } else if (element) {
            // Inside a small shape the grab areas shrink, otherwise they cover all of it and
            // leave no spot to move the shape by. Outside they keep their full size.
            const box = this.getElementBounds(element);
            if (x > box.x && x < box.x + box.width) reachX = Math.min(reach, box.width / 4);
            if (y > box.y && y < box.y + box.height) reachY = Math.min(reach, box.height / 4);
        }
        for (const key in handles) {
            const handle = handles[key];
            if (Math.abs(x - handle.x) <= reachX && Math.abs(y - handle.y) <= reachY) {
                return key;
            }
        }
        return null;
    },

    normalizeElement(element) {
        if (!element || element.type === 'pen' || element.type === 'line' || element.type === 'arrow') {
            return;
        }
        if (element.width < 0) {
            element.x += element.width;
            element.width = Math.abs(element.width);
        }
        if (element.height < 0) {
            element.y += element.height;
            element.height = Math.abs(element.height);
        }
    }
});
