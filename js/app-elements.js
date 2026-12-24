/* Drawsio v4.0 - shape factory and geometry: hit testing, bounds, resize handles, normalising
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
Object.assign(DrawingApp.prototype, {
    // On a zoomed out canvas a label starts larger, otherwise it could hardly be read. In steps, so
    // that labels written at almost the same zoom get the same size.
    newLabelSize() {
        if (this.zoomLevel >= 0.8) return TEXT_NEW_LABEL_SIZE;
        return Math.min(TEXT_MAX_FONT, Math.round(TEXT_NEW_LABEL_SIZE / this.zoomLevel / 12) * 12);
    },

    createElement(type, x, y, endX, endY, textContent = '') {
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

        if (type === 'pen') {
            element.path = [];
        } else if (type === 'image') {
            element.src = '';
            element.image = new Image(); // Will be loaded later
        } else if (type === 'text') {
            element.text = textContent;
            element.fontSize = this.newLabelSize();
            this.measureTextElement(element);
        }
        for (const property of Object.keys(STYLE_TOGGLES)) {
            if (this[property] && this.styleApplies(property, element)) element[property] = true;
        }
        return element;
    },

    getElementAt(x, y) {
        let hollow = null;
        for (let i = this.elements.length - 1; i >= 0; i--) {
            const element = this.elements[i];
            if (!this.isPointInElement(x, y, element)) continue;
            if (!this.isInHollow(x, y, element)) return element;
            // The empty inside of an unfilled shape: whatever shows through it goes first, but
            // with nothing there the shape can still be picked and moved by its inside.
            hollow = hollow || element;
        }
        return hollow;
    },

    // Inside a shape without fill, away from its outline. The point is tested against a copy that is
    // smaller by twice the tolerance, because the hit test itself reaches out by one tolerance.
    isInHollow(x, y, element, isErasing = false) {
        if (element.fillColor !== 'transparent' || !FILLABLE_TYPES.includes(element.type)) return false;
        const inset = this.hitTolerance(isErasing) * 2 + (element.strokeWidth || 1) / 2;
        const box = this.getElementBounds(element);
        if (box.width <= inset * 2 || box.height <= inset * 2) return false;
        return this.isPointInElement(x, y, {
            type: element.type,
            x: box.x + inset,
            y: box.y + inset,
            width: box.width - inset * 2,
            height: box.height - inset * 2
        }, isErasing);
    },

    // Hit and eraser tolerances are given in screen pixels and converted to world units, so a
    // thin arrow stays grabbable when zoomed out and the eraser does not wipe half the canvas
    // when zoomed in (they used to be fixed world sizes, which inverted with the zoom).
    hitTolerance(isErasing) {
        return (isErasing ? this.eraserRadius : this.selectionTolerance) / this.zoomLevel;
    },

    isPointInElement(x, y, element, isErasing = false) {
        const { x: ex, y: ey, width, height } = element;
        const tolerance = this.hitTolerance(isErasing);

        if (element.type === 'rectangle' || element.type === 'image' || element.type === 'text') {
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
                if (dist <= (element.strokeWidth / 2) + tolerance) {
                    return true;
                }
            }
            return false;
        } else if (element.type === 'line' || element.type === 'arrow') {
            const x1 = ex;
            const y1 = ey;
            const x2 = ex + width;
            const y2 = ey + height;
            const dist = this.getDistanceToSegment(x, y, x1, y1, x2, y2);
            return dist <= (element.strokeWidth / 2) + tolerance;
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
            ].some(part => this.isPointInElement(x, y, part, isErasing));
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
        } else if (element.type === 'cloud') {
            const minX = Math.min(ex, ex + width) - tolerance;
            const maxX = Math.max(ex, ex + width) + tolerance;
            const minY = Math.min(ey, ey + height) - tolerance;
            const maxY = Math.max(ey, ey + height) + tolerance;
            return x >= minX && x <= maxX && y >= minY && y <= maxY;
        }
        return false;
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

    // Ray casting, used for the triangle and star hit test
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
            const pad = (element.strokeWidth || 1) / 2;
            return {
                x: minX - pad,
                y: minY - pad,
                width: (maxX - minX) + pad * 2,
                height: (maxY - minY) + pad * 2
            };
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
        const pad = (element.strokeWidth || 1) / 2;
        let minX = box.x, minY = box.y, maxX = box.x + box.width, maxY = box.y + box.height;
        for (const drawable of this.getCachedDrawables(element)) {
            for (const set of drawable.sets) {
                for (const { data } of set.ops) {
                    for (let i = 0; i + 1 < data.length; i += 2) {
                        minX = Math.min(minX, anchor.x + data[i] - pad);
                        maxX = Math.max(maxX, anchor.x + data[i] + pad);
                        minY = Math.min(minY, anchor.y + data[i + 1] - pad);
                        maxY = Math.max(maxY, anchor.y + data[i + 1] + pad);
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

    getContentBounds(painted = false) {
        if (!this.elements.length) return null;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const element of this.elements) {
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
    // Lines and arrows only have their two ends: the eight box handles fall on top of each other
    // on a flat line, which made the wrong end move and left no spot to drag the line by.
    getHandles(element) {
        if (!element || element.type === 'pen') return {};
        const { x: elX, y: elY, width: elW, height: elH } = element;
        if (this.isLinear(element)) {
            return {
                end: { x: elX + elW, y: elY + elH },
                start: { x: elX, y: elY }
            };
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
