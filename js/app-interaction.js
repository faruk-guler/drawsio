/* Drawsio v6.1 - pointer gestures: drawing, panning, dragging, resizing, erasing, wheel zoom
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
Object.assign(DrawingApp.prototype, {
    // Touch: two fingers zoom and pan. The first finger has already started drawing, moving or
    // erasing by the time the second one lands, so that gesture is taken back, not committed.
    startPinch() {
        this.finishTextEdit();
        this.cancelGesture();
        const { x, y, distance } = this.touchCenter();
        this.pinch = {
            distance,
            zoom: this.zoomLevel,
            worldX: (x - this.offsetX) / this.zoomLevel,
            worldY: (y - this.offsetY) / this.zoomLevel
        };
        this.scheduleRedraw();
    },

    // Middle of the first two fingers, in canvas pixels, and how far they are apart
    touchCenter() {
        const [a, b] = [...this.touches.values()];
        const rect = this.canvas.getBoundingClientRect();
        return {
            x: (a.x + b.x) / 2 - rect.left,
            y: (a.y + b.y) / 2 - rect.top,
            distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
        };
    },

    // The point that was between the fingers stays between them
    updatePinch() {
        const { x, y, distance } = this.touchCenter();
        this.zoomLevel = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.pinch.zoom * distance / this.pinch.distance));
        this.offsetX = x - this.pinch.worldX * this.zoomLevel;
        this.offsetY = y - this.pinch.worldY * this.zoomLevel;
        this.viewMoved();
        this.scheduleRedraw();
    },

    // Puts everything back to how it was before the running gesture; nothing reaches the history
    cancelGesture() {
        if (this.isDrawing) {
            if (this.marquee) this.selectElements(this.marquee.base);
            if (this.dragState) {
                for (const { element, path, startId, endId, startSide, endSide, ...box } of this.dragState.items) {
                    Object.assign(element, box);
                    if (path) element.path = path;
                    this.setConnection(element, 'startId', startId, startSide);
                    this.setConnection(element, 'endId', endId, endSide);
                }
                for (const line of this.selection) {
                    if (line.elbow) this.routeLine(line);
                }
                this.followShapes(this.selection);
            }
            if (this.isResizing && this.gestureElement) {
                const { fontSize, scale, startId, endId, startSide, endSide, bend, bendRatio, ...box } = this.initialBounds;
                Object.assign(this.gestureElement, box);
                this.setConnection(this.gestureElement, 'startId', startId, startSide);
                this.setConnection(this.gestureElement, 'endId', endId, endSide);
                if (bendRatio) this.gestureElement.bendRatio = bendRatio;
                else delete this.gestureElement.bendRatio;
                if (this.isLinear(this.gestureElement)) this.routeLine(this.gestureElement);
                else this.followShapes([this.gestureElement]);
                this.shrinkScale(this.gestureElement, scale, 1);
                if (this.gestureElement.type === 'text') this.gestureElement.fontSize = fontSize;
                this.invalidateDrawable(this.gestureElement);
            }
            if (this.activeTool === 'eraser' && this.erasedCount) this.elements = this.elementsBeforeErase;
        }
        this.isDrawing = false;
        this.isPanning = false;
        this.isResizing = false;
        this.resizeHandle = null;
        this.initialBounds = null;
        this.dragState = null;
        this.marquee = null;
        this.gestureElement = null;
        this.currentElement = null;
        this.penPath = [];
        this.erasedCount = 0;
        this.lastErasePos = null;
        this.gesturePointerId = null;
    },

    handlePointerDown(e) {
        this.pressCount++;
        this.pressType = e.pointerType;
        this.saveStyle();
        if (e.pointerType === 'touch') {
            // The hand that rests on the screen must not disturb the pen or mouse that is drawing
            if (this.gesturePointerId !== null && !this.touches.has(this.gesturePointerId)) return;
            this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (this.touches.size > 1) {
                this.capturePointer(e);
                if (!this.pinch) this.startPinch();
                return;                 // a third finger changes nothing
            }
        }

        // One pointer owns a gesture: a second finger (or a stray stylus) must not hijack the shape
        // that is already being drawn, which used to produce erratic strokes on touch screens.
        if (!this.acceptsPointer(e)) return;

        // Clicking outside an open label only commits it - using the same click to draw would
        // immediately spawn a second, empty label.
        if (this.editingElement) {
            this.finishTextEdit();
            return;
        }

        // Space + drag (excalidraw-style), or the middle/right button, pans the canvas.
        // Returning before any drawing starts is what kept a hidden zero-size shape from being
        // added on every pan.
        if (this.keys['Space'] || e.button === 1 || e.button === 2) {
            e.preventDefault();
            this.isPanning = true;
            this.gesturePointerId = e.pointerId;
            this.lastPanX = e.clientX;
            this.lastPanY = e.clientY;
            this.capturePointer(e);
            this.canvas.style.cursor = 'grabbing';
            return;
        }

        if (e.pointerType === 'mouse' && e.button !== 0) return;   // ignore back/forward buttons

        this.gesturePointerId = e.pointerId;
        const pos = this.getWorldPos(e);
        this.startX = pos.x;
        this.startY = pos.y;
        this.capturePointer(e);

        // A gesture remembers the tool that started it. Reading currentTool instead would let
        // a shortcut key pressed mid-drag re-interpret the running gesture - it threw, and the
        // half-drawn shape stayed on screen while it was gone from the model.
        this.activeTool = !e.shiftKey && this.grabsDrawnShape(pos) ? 'select' : this.currentTool;

        if (this.activeTool === 'select') {
            this.isDrawing = true;
            // Shift + click always adds or removes a shape, even next to a resize handle
            const handleType = e.shiftKey ? null : this.getHandleAt(pos.x, pos.y, this.selectedElement);
            if (this.selectedElement && handleType) {
                this.isResizing = true;
                this.resizeHandle = handleType;
                const element = this.selectedElement;
                this.initialBounds = {
                    x: element.x,
                    y: element.y,
                    width: element.width,
                    height: element.height,
                    startId: element.startId,
                    endId: element.endId,
                    startSide: element.startSide,
                    endSide: element.endSide,
                    bend: element.bend,
                    bendRatio: element.bendRatio,
                    scale: element.scale || 1,
                    fontSize: element.fontSize || TEXT_DEFAULT_SIZE
                };
            } else {
                this.startSelecting(pos, e.shiftKey);
            }
            this.gestureElement = this.selectedElement;
            this.scheduleRedraw();
            return;
        }

        if (this.currentTool === 'text') {
            this.startTextEdit(this.createElement('text', pos.x, pos.y, pos.x, pos.y));
            return;
        }

        this.isDrawing = true;

        if (this.activeTool === 'pen') {
            this.penPath = [{ x: pos.x, y: pos.y }];
            this.currentElement = this.createElement('pen', pos.x, pos.y, pos.x, pos.y);
            this.currentElement.path = this.penPath;
        } else if (this.activeTool === 'eraser') {
            this.erasedCount = 0;
            this.elementsBeforeErase = this.elements;   // eraseAt() replaces the array, not its content
            this.lastErasePos = { x: pos.x, y: pos.y };
            this.eraseAt(pos);            // a single tap must already remove a shape
        } else {
            this.currentElement = this.createElement(this.activeTool, pos.x, pos.y, pos.x, pos.y);
            this.drawnLength = 0;
        }
    },

    // The shape that was just drawn is still selected and can be moved or resized right away, while
    // its tool stays on for the next one. Shift + drag draws on top of it instead.
    grabsDrawnShape(pos) {
        const element = this.selectedElement;
        if (!element || this.currentTool === 'select' || this.currentTool === 'eraser') return false;
        // The end of a line is where the next one of a chain starts
        const handle = this.getHandleAt(pos.x, pos.y, element);
        if (handle) return !this.isLinear(element) || handle.startsWith('bend');
        return this.getElementAt(pos.x, pos.y) === element;
    },

    // A press on a shape selects it and prepares a drag, a press on empty canvas opens a frame
    startSelecting(pos, adding) {
        const clicked = this.getElementAt(pos.x, pos.y);
        if (!clicked) {
            const base = adding ? this.selection : [];
            this.selectElements(base);
            this.marquee = { startX: pos.x, startY: pos.y, x: pos.x, y: pos.y, base };
            return;
        }

        const wasSelected = this.selection.includes(clicked);
        // Pressing one shape of a group has to keep the group, or it could never be dragged. If no
        // drag follows, handlePointerUp() selects just that shape.
        let collapseTo = null;
        if (adding) {
            this.selectElements(wasSelected
                ? this.selection.filter(element => element !== clicked)
                : [...this.selection, clicked]);
            if (wasSelected) return;
        } else if (!wasSelected) {
            this.selectElement(clicked);
        } else if (this.selection.length > 1) {
            collapseTo = clicked;
        }

        this.dragState = {
            pointerX: pos.x,
            pointerY: pos.y,
            collapseTo,
            items: this.selection.map(element => ({
                element,
                x: element.x,
                y: element.y,
                width: element.width,
                height: element.height,
                startId: element.startId,
                endId: element.endId,
                startSide: element.startSide,
                endSide: element.endSide,
                path: element.path ? element.path.map(p => ({ x: p.x, y: p.y })) : null
            }))
        };
    },

    // Shapes that lie completely inside the frame are selected, live while it is dragged
    updateMarquee(pos) {
        const marquee = this.marquee;
        marquee.x = pos.x;
        marquee.y = pos.y;
        const left = Math.min(marquee.startX, pos.x);
        const right = Math.max(marquee.startX, pos.x);
        const top = Math.min(marquee.startY, pos.y);
        const bottom = Math.max(marquee.startY, pos.y);
        this.selectElements(this.elements.filter(element => {
            if (marquee.base.includes(element)) return true;
            const box = this.getElementBounds(element);
            return box.x >= left && box.x + box.width <= right && box.y >= top && box.y + box.height <= bottom;
        }));
    },

    handlePointerMove(e) {
        if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pinch) {
            this.updatePinch();
            return;
        }
        if (this.gesturePointerId !== null && e.pointerId !== this.gesturePointerId) return;

        if (this.isPanning) {
            this.offsetX += e.clientX - this.lastPanX;
            this.offsetY += e.clientY - this.lastPanY;
            this.lastPanX = e.clientX;
            this.lastPanY = e.clientY;
            this.viewMoved();
            this.scheduleRedraw();
            return;
        }

        if (!this.isDrawing) {
            this.updateHoverCursor(e);
            this.updateHoverTarget(this.getWorldPos(e));
            return;
        }

        const pos = this.getWorldPos(e);

        if (this.activeTool === 'select') {
            if (this.marquee) this.updateMarquee(pos);
            else if (this.isResizing) {
                this.resizeSelectedElement(pos, e.ctrlKey || e.metaKey);
                this.followShapes(this.selection);
            } else this.dragSelection(pos, e.ctrlKey || e.metaKey);
            this.scheduleRedraw();
        } else if (this.activeTool === 'pen') {
            const last = this.penPath[this.penPath.length - 1];
            // Skip sub-pixel moves: they inflate the path and the exported JSON
            if (!last || Math.abs(pos.x - last.x) + Math.abs(pos.y - last.y) >= PEN_MIN_STEP / this.zoomLevel) {
                this.penPath.push({ x: pos.x, y: pos.y });
                this.currentElement.path = this.penPath;
                this.invalidateDrawable(this.currentElement);
                this.scheduleRedraw();
            }
        } else if (this.activeTool === 'eraser') {
            this.eraseAlong(pos);
        } else if (this.currentElement) {
            this.drawnLength = Math.hypot(pos.x - this.startX, pos.y - this.startY);
            if (this.isLinear(this.currentElement)) {
                this.placeLine(this.currentElement, { x: this.startX, y: this.startY }, pos, e.ctrlKey || e.metaKey);
            } else {
                this.currentElement.width = pos.x - this.startX;
                this.currentElement.height = pos.y - this.startY;
            }
            this.invalidateDrawable(this.currentElement);
            this.scheduleRedraw();
        }
    },

    handlePointerUp(e) {
        const wasTouching = this.touches.delete(e.pointerId);
        if (this.pinch) {
            this.releasePointer(e);
            // The finger that stays down does nothing until it is lifted; with two of three
            // fingers left the pinch goes on from where those two are now.
            if (wasTouching) this.pinch = null;
            if (this.touches.size > 1) this.startPinch();
            this.persistSession();
            return;
        }
        if (this.gesturePointerId !== null && e.pointerId !== this.gesturePointerId) return;
        this.releasePointer(e);
        this.gesturePointerId = null;

        if (this.isPanning) {
            this.isPanning = false;
            this.canvas.style.cursor = this.cursorForTool();
            this.persistSession();          // remember where the user was looking
        }

        if (!this.isDrawing) return;
        this.isDrawing = false;

        const gesture = this.activeTool;
        const element = this.currentElement;
        const resized = this.gestureElement;
        const resizing = this.isResizing;
        const bounds = this.initialBounds;
        const drag = this.dragState;

        // Interaction state is cleared whatever happened in between, so a stale handle or
        // drag origin can never be applied to the next element.
        this.gestureElement = null;
        this.isResizing = false;
        this.resizeHandle = null;
        this.initialBounds = null;
        this.dragState = null;
        this.marquee = null;

        if (gesture === 'select') {
            if (resizing) {
                if (resized && this.geometryChanged(resized, bounds)) {
                    this.normalizeElement(resized);
                    this.invalidateDrawable(resized);
                    this.saveState();
                }
            } else if (drag) {
                if (drag.started) this.saveState();
                else if (drag.collapseTo && this.elements.includes(drag.collapseTo)) this.selectElement(drag.collapseTo);
            }
        } else if (gesture === 'eraser') {
            // One undo step per stroke, and nothing recorded when the stroke erased nothing
            if (this.erasedCount > 0) this.saveState();
            this.erasedCount = 0;
            this.lastErasePos = null;
        }

        if (!element) {
            this.scheduleRedraw();
            return;
        }

        if (gesture === 'pen') {
            if (element.path.length === 1) {
                // A click makes a dot (an i needs one): a line that is as long as it is wide
                const [{ x, y }] = element.path;
                element.path.push({ x: x + this.strokeSize(element), y });
                this.dotPress = this.pressCount;
            }
            if (Array.isArray(element.path) && element.path.length > 1) {
                this.elements.push(element);
                // Select what was just drawn: otherwise a thin arrow or stroke has to be hit
                // exactly to be moved, and style controls silently apply to nothing.
                this.selectElement(element);
                this.saveState();
            }
        } else {
            // A click that was not a real drag must not leave an invisible shape behind.
            // Lines and arrows are measured by length, a flat line is perfectly valid. The length of the
            // drag counts: between two shapes close together the line itself can be shorter.
            const minSize = MIN_SHAPE_SIZE / this.zoomLevel;
            const largeEnough = this.isLinear(element)
                ? this.drawnLength >= minSize
                : Math.abs(element.width) >= minSize && Math.abs(element.height) >= minSize;
            if (largeEnough) {
                this.normalizeElement(element);
                this.elements.push(element);
                this.selectElement(element);
                this.saveState();
            }
        }

        this.currentElement = null;
        this.penPath = [];
        this.scheduleRedraw();
    },

    // Grabbing a handle and releasing it without moving must not add an empty undo step
    geometryChanged(element, bounds) {
        if (!bounds) return false;
        return element.x !== bounds.x || element.y !== bounds.y ||
            element.width !== bounds.width || element.height !== bounds.height ||
            element.startId !== bounds.startId || element.endId !== bounds.endId ||
            element.startSide !== bounds.startSide || element.endSide !== bounds.endSide || element.bendRatio !== bounds.bendRatio ||
            (element.fontSize !== undefined && element.fontSize !== bounds.fontSize);
    },

    dragSelection(pos, freely = false) {
        const drag = this.dragState;
        if (!drag || !this.selection.length) return;
        let dx = pos.x - drag.pointerX;
        let dy = pos.y - drag.pointerY;

        // The hand always shakes a little on a click: nothing moves before it is clearly a drag
        drag.started = drag.started || Math.hypot(dx, dy) * this.zoomLevel >= MIN_SHAPE_SIZE;
        if (!drag.started) return;
        // Measured before the first step, while everything is still in its old place
        if (!drag.alignment) {
            drag.alignment = this.collectAlignment();
            this.releaseDraggedLines();
        }
        drag.guides = [];
        if (!freely) {
            const { box, targets } = drag.alignment;
            dx += this.snapOffset(box.x + dx, box.width, targets, 'x', 'width');
            dy += this.snapOffset(box.y + dy, box.height, targets, 'y', 'height');
            drag.guides = this.alignmentGuides({ ...box, x: box.x + dx, y: box.y + dy }, targets);
        }

        for (const { element, x, y, width, height, path } of drag.items) {
            Object.assign(element, { x: x + dx, y: y + dy, width, height });
            if (path) element.path = path.map(p => ({ x: p.x + dx, y: p.y + dy }));
        }
        this.followShapes(this.selection);
        this.syncTextEditOverlay();
    },

    // A held key, or several presses in a row, are one undo step
    nudgeSelection(dx, dy) {
        this.releaseDraggedLines();
        for (const element of this.selection) {
            element.x += dx;
            element.y += dy;
            if (element.path) element.path = element.path.map(p => ({ x: p.x + dx, y: p.y + dy }));
        }
        this.followShapes(this.selection);
        this.saveState(`nudge ${this.selection.map(element => element.id).join()}`);
        this.scheduleRedraw();
    },

    // The box around the dragged shapes and the boxes they can be aligned with: every other shape on
    // screen. Lines and pen strokes are left out, nobody lines things up with their invisible box.
    collectAlignment() {
        const boxes = this.selection.map(element => this.getElementBounds(element));
        const x = Math.min(...boxes.map(box => box.x));
        const y = Math.min(...boxes.map(box => box.y));
        const box = {
            x,
            y,
            width: Math.max(...boxes.map(b => b.x + b.width)) - x,
            height: Math.max(...boxes.map(b => b.y + b.height)) - y
        };
        const view = this.visibleArea();
        const targets = this.elements
            .filter(element => !this.selection.includes(element) && !this.isLinear(element) && element.type !== 'pen')
            .map(element => this.getElementBounds(element))
            .filter(b => b.x < view.x + view.width && b.x + b.width > view.x &&
                b.y < view.y + view.height && b.y + b.height > view.y);
        return { box, targets };
    },

    // Edges are aligned with edges and centres with centres. One axis at a time: start is the left or
    // top side, the result is how far the shape has to move to the nearest match (0 without one).
    snapOffset(start, size, targets, position, extent) {
        let best = Infinity;
        for (const target of targets) {
            const from = target[position];
            const to = from + target[extent];
            for (const offset of [
                from - start, to - start, from - start - size, to - start - size,
                (from + to) / 2 - start - size / 2
            ]) {
                if (Math.abs(offset) < Math.abs(best)) best = offset;
            }
        }
        return Math.abs(best) <= SNAP_REACH / this.zoomLevel ? best : 0;
    },

    // One line for every edge or centre that is aligned now, long enough to reach all shapes on it
    alignmentGuides(box, targets) {
        const guides = new Map();
        const add = (vertical, at, first, last) => {
            const key = `${vertical}${at.toFixed(2)}`;
            const known = guides.get(key);
            guides.set(key, {
                vertical,
                at,
                from: Math.min(first, known ? known.from : Infinity),
                to: Math.max(last, known ? known.to : -Infinity)
            });
        };
        const same = (a, b) => Math.abs(a - b) < 0.01;
        const lines = (start, size) => [start, start + size, start + size / 2];
        for (const target of targets) {
            for (const vertical of [true, false]) {
                const [p, size, q, length] = vertical ? ['x', 'width', 'y', 'height'] : ['y', 'height', 'x', 'width'];
                const own = lines(box[p], box[size]);
                lines(target[p], target[size]).forEach((at, i) => {
                    const matches = i === 2 ? same(own[2], at) : same(own[0], at) || same(own[1], at);
                    if (!matches) return;
                    add(vertical, at, Math.min(box[q], target[q]),
                        Math.max(box[q] + box[length], target[q] + target[length]));
                });
            }
        }
        return [...guides.values()];
    },

    // A shape drawn on a zoomed out canvas has thick lines. Made smaller, its lines get thinner with
    // it, down to the normal width - otherwise nothing but a blot would be left of it.
    shrinkScale(element, scale, ratio) {
        const reduced = scale * Math.min(1, ratio);
        if (reduced > 1) element.scale = reduced;
        else delete element.scale;
    },

    resizeSelectedElement(pos, freely = false) {
        const element = this.selectedElement;
        const bounds = this.initialBounds;
        if (!element || !bounds) return;

        const dx = pos.x - this.startX;
        const dy = pos.y - this.startY;

        if (element.type === 'text') {
            // A label is scaled by its font size: dragging a handle away from the label enlarges it,
            // and the opposite side stays where it is.
            const handle = this.resizeHandle;
            const fromLeft = handle.includes('l');
            const fromTop = handle.includes('t');
            const width = bounds.width + (fromLeft ? -dx : dx);
            const height = bounds.height + (fromTop ? -dy : dy);
            let scale;
            if (handle === 'ml' || handle === 'mr') scale = width / bounds.width;
            else if (handle === 'tm' || handle === 'bm') scale = height / bounds.height;
            else {
                // Corner: the pointer is projected onto the diagonal of the label
                scale = (width * bounds.width + height * bounds.height) /
                    (bounds.width * bounds.width + bounds.height * bounds.height);
            }
            element.fontSize = Math.max(TEXT_MIN_FONT, Math.min(TEXT_MAX_FONT, bounds.fontSize * scale));
            this.measureTextElement(element);
            element.x = fromLeft ? bounds.x + bounds.width - element.width : bounds.x;
            element.y = fromTop ? bounds.y + bounds.height - element.height : bounds.y;
            this.shrinkScale(element, bounds.scale, element.fontSize / bounds.fontSize);
            this.syncTextEditOverlay();
            this.invalidateDrawable(element);
            return;
        }

        if (this.resizeHandle.startsWith('bend')) {
            this.placeBend(element, bounds.bend + (element.vertical ? dy : dx), freely);
            this.invalidateDrawable(element);
            return;
        }

        if (this.isLinear(element)) {
            // The grabbed end follows the pointer, the other one stays where it is
            const fromStart = this.resizeHandle === 'start';
            element.x = fromStart ? bounds.x + dx : bounds.x;
            element.y = fromStart ? bounds.y + dy : bounds.y;
            element.width = fromStart ? bounds.width - dx : bounds.width + dx;
            element.height = fromStart ? bounds.height - dy : bounds.height + dy;
            this.placeLineEnd(element, fromStart ? 'startId' : 'endId', freely);
            // Dropping one end on the other must not leave an invisible line behind
            if (Math.hypot(element.width, element.height) < 1) element.width = 1;
            this.shrinkScale(element, bounds.scale, Math.hypot(element.width, element.height) / Math.hypot(bounds.width, bounds.height));
            this.invalidateDrawable(element);
            return;
        }

        let newX = bounds.x;
        let newY = bounds.y;
        let newWidth = bounds.width;
        let newHeight = bounds.height;

        switch (this.resizeHandle) {
            case 'tl':
                newX = bounds.x + dx; newY = bounds.y + dy;
                newWidth = bounds.width - dx; newHeight = bounds.height - dy;
                break;
            case 'tm':
                newY = bounds.y + dy; newHeight = bounds.height - dy;
                break;
            case 'tr':
                newY = bounds.y + dy;
                newWidth = bounds.width + dx; newHeight = bounds.height - dy;
                break;
            case 'ml':
                newX = bounds.x + dx; newWidth = bounds.width - dx;
                break;
            case 'mr':
                newWidth = bounds.width + dx;
                break;
            case 'bl':
                newX = bounds.x + dx; newWidth = bounds.width - dx; newHeight = bounds.height + dy;
                break;
            case 'bm':
                newHeight = bounds.height + dy;
                break;
            case 'br':
                newWidth = bounds.width + dx; newHeight = bounds.height + dy;
                break;
        }

        if (element.type === 'image' && !this.resizeHandle.includes('m')) {
            // A picture dragged by a corner keeps its proportions, the opposite corner stays where it is
            const { width, height } = bounds;
            const ratio = Math.max(1 / Math.min(width, height),
                (newWidth * width + newHeight * height) / (width * width + height * height));
            newWidth = width * ratio;
            newHeight = height * ratio;
            if (this.resizeHandle.includes('l')) newX = bounds.x + width - newWidth;
            if (this.resizeHandle.includes('t')) newY = bounds.y + height - newHeight;
        }

        // Shapes may be squashed to nothing while dragging, but never inverted: the sign is
        // kept and normalizeElement() flips the origin once the drag ends.
        if (Math.abs(newWidth) < 1) newWidth = Math.sign(newWidth || 1);
        if (Math.abs(newHeight) < 1) newHeight = Math.sign(newHeight || 1);

        element.x = newX;
        element.y = newY;
        element.width = newWidth;
        element.height = newHeight;
        this.shrinkScale(element, bounds.scale, Math.max(Math.abs(newWidth / bounds.width), Math.abs(newHeight / bounds.height)));
        this.invalidateDrawable(element);
    },

    // Phones with Android never report a double click where the page handles all touch gestures itself,
    // only two single ones. Every other browser counts the clicks and reports it (detail 2).
    handleTap(e) {
        const previous = this.lastTap;
        const tap = { time: e.timeStamp, x: e.clientX, y: e.clientY };
        this.lastTap = this.pressType === 'mouse' || e.detail > 1 ? null : tap;
        if (!previous || !this.lastTap || tap.time - previous.time > DOUBLE_TAP_TIME ||
            Math.hypot(tap.x - previous.x, tap.y - previous.y) > DOUBLE_TAP_REACH) return;
        this.lastTap = null;
        this.handleDoubleClick(e);
    },

    handleDoubleClick(e) {
        // Two quick pans, or a double tap that was already recognised by handleTap()
        if (this.keys['Space'] || this.editingElement) return;
        // The first of the two clicks made a dot with the pen, but writing was meant
        if (this.currentTool === 'pen' && this.dotPress === this.pressCount - 1) this.undo();
        const pos = this.getWorldPos(e);
        const element = this.getElementAt(pos.x, pos.y);
        if (element && element.type === 'text') {
            this.setTool('select');
            this.selectElement(element);
            this.startTextEdit(element);
        } else if (element && this.holdsText(element)) {
            this.startTextEdit(element);      // the tool stays on: draw, label, draw the next one
        } else if (!element && this.currentTool !== 'eraser') {
            this.startTextEdit(this.createElement('text', pos.x, pos.y, pos.x, pos.y));
        }
    },

    handleWheel(e) {
        e.preventDefault();

        if (!e.deltaX && !e.deltaY) return;

        // Shift + wheel, or a sideways swipe on a touchpad, pans horizontally
        if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
            this.offsetX -= (e.deltaX || e.deltaY);
            this.viewMoved();
            this.scheduleRedraw();
            this.persistSession();
            return;
        }

        // A notch of the mouse wheel is one step. A touchpad sends dozens of small moves for one swipe,
        // so each of them only counts for its size.
        const moved = e.deltaY * (e.ctrlKey ? PINCH_SPEED : 1) / WHEEL_NOTCH;
        this.zoomAt(e, this.zoomLevel * WHEEL_ZOOM ** -Math.max(-1, Math.min(1, moved)));
    },

    // The point under the cursor stays where it is
    zoomAt(e, zoom) {
        const rect = this.canvas.getBoundingClientRect();
        const mouseX = e.clientX - rect.left;
        const mouseY = e.clientY - rect.top;
        const worldX = (mouseX - this.offsetX) / this.zoomLevel;
        const worldY = (mouseY - this.offsetY) / this.zoomLevel;

        this.zoomLevel = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
        this.offsetX = mouseX - worldX * this.zoomLevel;
        this.offsetY = mouseY - worldY * this.zoomLevel;
        this.viewMoved();

        this.scheduleRedraw();
        this.persistSession();
    },

    // The eraser removes whole shapes; everything that is seen under the tip goes in one stroke. What a
    // filled shape covered when the stroke began stays, it would be gone unnoticed.
    eraseAt(pos) {
        const before = this.elementsBeforeErase;
        const cover = before.map(element => this.coversPoint(element, pos)).lastIndexOf(true);
        const hidden = new Set(before.slice(0, Math.max(0, cover)));
        // Passing through the empty inside of an unfilled shape does not touch it
        const kept = this.elements.filter(element => hidden.has(element) || !this.isPointInElement(pos.x, pos.y, element, true) ||
            this.isInHollow(pos.x, pos.y, element, true));
        const removed = this.elements.length - kept.length;
        if (!removed) return;

        this.selectElements(this.selection.filter(element => kept.includes(element)));
        this.elements = kept;
        this.erasedCount += removed;
        this.scheduleRedraw();
    },

    // A quick swipe would otherwise jump straight over thin shapes: sample the segment from
    // the previous position so nothing slips through between two pointer events.
    eraseAlong(pos) {
        const previous = this.lastErasePos;
        this.lastErasePos = { x: pos.x, y: pos.y };
        if (!previous) {
            this.eraseAt(pos);
            return;
        }
        const distance = Math.hypot(pos.x - previous.x, pos.y - previous.y);
        const step = this.eraserRadius / 2 / this.zoomLevel;    // the tip is a fixed size on screen
        for (let travelled = 0; travelled < distance; travelled += step) {
            const ratio = travelled / distance;
            this.eraseAt({
                x: previous.x + (pos.x - previous.x) * ratio,
                y: previous.y + (pos.y - previous.y) * ratio
            });
        }
        this.eraseAt(pos);
    }
});
