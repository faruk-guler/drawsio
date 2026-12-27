/* Drawsio v6.1 - painting: redraw scheduling, Rough.js drawable cache, selection outline
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
Object.assign(DrawingApp.prototype, {
    // Redraws are coalesced into a single animation frame, so a burst of pointermove events
    // causes exactly one repaint instead of one full Rough.js re-render each.
    scheduleRedraw() {
        if (this.redrawQueued) return;
        this.redrawQueued = true;
        requestAnimationFrame(() => {
            this.redrawQueued = false;
            this.redraw();
        });
    },

    redraw() {
        // Moving the window to a screen with another scaling does not always send a resize event, and
        // the drawing would stay blurry there. resizeCanvas() takes over the new ratio and redraws.
        if ((window.devicePixelRatio || 1) !== this.dpr) {
            this.resizeCanvas();
            return;
        }
        const ctx = this.ctx;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        // CSS pixels are the drawing unit: the ratio restores sharpness on HiDPI screens
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.translate(this.offsetX, this.offsetY);
        ctx.scale(this.zoomLevel, this.zoomLevel);

        const layered = this.isDrawing && this.activeTool !== 'eraser' && this.elements.length >= LAYER_MIN_SHAPES;
        this.layers = layered ? this.restingLayers() : null;
        // The first frame is painted as always: a single step of the wheel needs no picture
        const moving = this.viewMoving && !this.isDrawing && this.elements.length >= LAYER_MIN_SHAPES && ++this.movingFrames > 1;
        this.sharp = true;
        if (moving) {
            this.drawSnapshot();
        } else if (this.layers) {
            this.drawLayer(this.layers.below);
            this.drawVisible(this.elements.slice(this.layers.first, this.layers.last + 1), ctx, this.rc);
            this.drawLayer(this.layers.above);
        } else {
            this.drawVisible(this.elements, ctx, this.rc);
        }

        if (this.currentElement && this.activeTool !== 'select') {
            this.drawElementTo(this.currentElement, ctx, this.rc);
        }

        for (const element of this.selection) {
            if (element !== this.editingElement) this.drawSelectionOutline(element);
        }
        this.drawConnectionHints();
        if (this.marquee) this.drawMarquee();
        if (this.dragState && this.dragState.guides) this.drawGuides(this.dragState.guides);

        this.syncTextEditOverlay();
        const zoom = `${this.zoomPercent()}%`;
        if (this.zoomBtn.textContent !== zoom) this.zoomBtn.textContent = zoom;
    },

    drawVisible(elements, ctx, rc, view = this.visibleArea()) {
        for (const element of elements) {
            // The label being typed is shown by the editing overlay, not drawn twice
            if (element === this.editingElement && element.type === 'text') continue;
            if (this.mayShowIn(view, element)) this.drawElementTo(element, ctx, rc);
        }
    },

    mayShowIn(view, element) {
        const { left, right, top, bottom } = this.paintedReach(element);
        return left < view.x + view.width && right > view.x && top < view.y + view.height && bottom > view.y;
    },

    // No part of a shape is painted outside of this. Generous, because a sketch goes beyond its box:
    // curves and arrow heads in proportion to its size, thick lines and the wobble by a fixed amount
    paintedReach(element) {
        const box = this.getElementBounds(element);
        const reach = Math.max(box.width, box.height) / 4 + 20 * (element.scale || 1) + this.strokeSize(element);
        let top = box.y - reach;
        let bottom = box.y + box.height + reach;
        if (element.text && this.holdsText(element)) {
            const { y, height } = this.textLayout(element);     // a long text leaves a flat shape
            top = Math.min(top, y);
            bottom = Math.max(bottom, y + height);
        }
        return { left: box.x - reach, right: box.x + box.width + reach, top, bottom };
    },

    // Called with every step of a pan or zoom. Until the view rests, a picture of the drawing is moved and
    // stretched instead of painting every shape again.
    viewMoved() {
        this.viewMoving = true;
        clearTimeout(this.viewTimer);
        const step = ++this.viewStep;
        // The time counts from when this step is on the screen: with many shapes one frame can take longer
        // than that, and the view would seem to rest between two of them
        requestAnimationFrame(() => requestAnimationFrame(() => {
            if (step === this.viewStep) this.viewTimer = setTimeout(() => this.viewRested(), VIEW_REST_TIME);
        }));
    },

    viewRested() {
        this.viewMoving = false;
        if (!this.sharp) this.redraw();
        if (this.isPanning || this.pinch) {
            this.viewMoved();               // only a pause: the picture is needed again
            return;
        }
        this.movingFrames = 0;
        this.snapshot = null;
    },

    drawSnapshot() {
        if (!this.snapshotFits()) this.snapshot = this.paintSnapshot();
        const { layer, zoom, left, top } = this.snapshot;
        const stretch = this.zoomLevel / zoom;
        let x = this.dpr * this.offsetX - stretch * left;
        let y = this.dpr * this.offsetY - stretch * top;
        if (stretch === 1) {
            // Whole pixels, otherwise everything would be blurred while it is moved
            this.sharp = Math.abs(x - Math.round(x)) < 0.01 && Math.abs(y - Math.round(y)) < 0.01;
            x = Math.round(x);
            y = Math.round(y);
        } else {
            this.sharp = false;
        }
        this.ctx.save();
        this.ctx.setTransform(stretch, 0, 0, stretch, x, y);
        this.ctx.drawImage(layer, 0, 0);
        this.ctx.restore();
    },

    snapshotKey() {
        return [this.dpr, this.canvas.width, this.canvas.height, this.isDarkMode, this.elements.length,
            this.editingElement ? this.editingElement.id : ''].join('~');
    },

    snapshotFits() {
        const known = this.snapshot;
        if (!known || known.elements !== this.elements || known.key !== this.snapshotKey()) return false;
        const stretch = this.zoomLevel / known.zoom;
        if (stretch > SNAPSHOT_MAX_STRETCH || stretch < 1 / SNAPSHOT_MAX_STRETCH) return false;
        if (known.complete) return true;
        const view = this.visibleArea();
        const { area } = known;
        return view.x >= area.x && view.y >= area.y &&
            view.x + view.width <= area.x + area.width && view.y + view.height <= area.y + area.height;
    },

    // Larger than the screen, so that it lasts for some way in every direction
    paintSnapshot() {
        const marginX = Math.round(this.canvas.width * SNAPSHOT_MARGIN);
        const marginY = Math.round(this.canvas.height * SNAPSHOT_MARGIN);
        const layer = document.createElement('canvas');
        layer.width = this.canvas.width + marginX * 2;
        layer.height = this.canvas.height + marginY * 2;
        const scale = this.dpr * this.zoomLevel;
        // Where the origin of the world lies in the picture
        const left = this.dpr * this.offsetX + marginX;
        const top = this.dpr * this.offsetY + marginY;
        const area = { x: -left / scale, y: -top / scale, width: layer.width / scale, height: layer.height / scale };
        const ctx = layer.getContext('2d');
        ctx.setTransform(scale, 0, 0, scale, left, top);
        this.drawVisible(this.elements, ctx, rough.canvas(layer), area);
        const complete = this.elements.every(element => {
            const reach = this.paintedReach(element);
            return reach.left >= area.x && reach.right <= area.x + area.width &&
                reach.top >= area.y && reach.bottom <= area.y + area.height;
        });
        return { layer, area, complete, left, top, zoom: this.zoomLevel, elements: this.elements, key: this.snapshotKey() };
    },

    // While something is drawn, dragged or resized all other shapes stay as they are. Those below and those
    // above the moving ones are painted once, each into a picture of its own, and only copied from then on.
    restingLayers() {
        const moving = new Set(this.dragState ? this.selection : (this.isResizing ? [this.gestureElement] : []));
        const ids = new Set([...moving].map(element => element.id));
        let first = this.elements.length;
        let last = first - 1;
        this.elements.forEach((element, index) => {
            const follows = this.isLinear(element) && (ids.has(element.startId) || ids.has(element.endId));
            if (!moving.has(element) && !follows) return;
            if (index < first) first = index;
            last = index;
        });
        const above = this.elements.slice(last + 1);
        // A label above can change its colour when a filled shape is moved under it
        const key = [this.offsetX, this.offsetY, this.zoomLevel, this.dpr, this.canvas.width, this.canvas.height,
            this.isDarkMode, first, last, ...above.filter(element => element.text).map(element => this.textColor(element))].join('~');
        if (this.layers && this.layers.key === key && this.layers.elements === this.elements) return this.layers;
        return {
            key,
            elements: this.elements,
            first,
            last,
            below: this.paintLayer(this.elements.slice(0, first)),
            above: this.paintLayer(above)
        };
    },

    paintLayer(elements) {
        if (!elements.length) return null;
        const layer = document.createElement('canvas');
        layer.width = this.canvas.width;
        layer.height = this.canvas.height;
        const ctx = layer.getContext('2d');
        ctx.setTransform(this.ctx.getTransform());
        this.drawVisible(elements, ctx, rough.canvas(layer));
        return layer;
    },

    drawLayer(layer) {
        if (!layer) return;
        this.ctx.save();
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.drawImage(layer, 0, 0);
        this.ctx.restore();
    },

    // Where the shape geometry is anchored: a box dragged against the axis order is flipped
    // here so the shape itself can always be generated with positive size.
    drawAnchor(element) {
        if (element.type === 'line' || element.type === 'arrow' || element.type === 'pen') {
            return { x: element.x, y: element.y };
        }
        return {
            x: Math.min(element.x, element.x + element.width),
            y: Math.min(element.y, element.y + element.height)
        };
    },

    invalidateDrawable(element) {
        this.drawableCache.delete(element.id);
        this.snapshot = null;
    },

    // The default colours follow the theme when they are painted (screen and export alike); the
    // stored colour is left alone, so undo, saved projects and theme switches need no conversion.
    // Colours the user picked are kept, unless they would vanish on the dark canvas.
    themedStroke(color, backdrop = null) {
        const background = backdrop || (this.isDarkMode ? THEME_DEFAULTS.dark : THEME_DEFAULTS.light).canvas;
        if (this.isDefaultStroke(color)) {
            const black = THEME_DEFAULTS.light.stroke;
            const white = THEME_DEFAULTS.dark.stroke;
            return this.contrast(black, background) >= this.contrast(white, background) ? black : white;
        }
        if (backdrop || !this.isDarkMode || !/^#[0-9a-f]{6}$/i.test(color)) return color;
        if (this.contrast(color, background) >= STROKE_MIN_CONTRAST) return color;

        // Mixed with white step by step, so a dark blue turns into a lighter blue
        let lifted = color;
        for (let part = 0.1; part <= 1 && this.contrast(lifted, background) < STROKE_LIFTED_CONTRAST; part += 0.1) {
            lifted = '#' + [1, 3, 5].map(i => {
                const channel = parseInt(color.slice(i, i + 2), 16);
                return Math.round(channel + (255 - channel) * part).toString(16).padStart(2, '0');
            }).join('');
        }
        return lifted;
    },

    isDefaultStroke(color) {
        const value = String(color).toLowerCase();
        return value === THEME_DEFAULTS.light.stroke || value === THEME_DEFAULTS.dark.stroke;
    },

    contrast(first, second) {
        const luminance = (hex) => [1, 3, 5]
            .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
            .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
            .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
        const [dark, light] = [luminance(first), luminance(second)].sort((a, b) => a - b);
        return (light + 0.05) / (dark + 0.05);
    },

    // A label on a coloured shape has to be readable on that colour, not on the canvas
    textColor(element) {
        const x = element.x + element.width / 2;
        const y = element.y + element.height / 2;
        const own = this.elements.findIndex(other => other.id === element.id);
        // Text inside a shape starts with the fill of that shape itself
        for (let i = own === -1 ? this.elements.length - 1 : own; i >= 0; i--) {
            const below = this.elements[i];
            if (!FILLABLE_TYPES.includes(below.type) || !/^#[0-9a-f]{6}$/i.test(below.fillColor)) continue;
            // Without the reach that makes clicking easier: zoomed out it is so large that a label beside
            // a dark shape got the light colour of a label on it, and vanished from the exported picture
            if (this.isPointInElement(x, y, below, false, -this.hitTolerance(false)) && (i === own || !this.isInGap(x, y, below))) {
                // White is painted in the colour of the canvas, and hides any darker shape further down
                if (below.fillColor.toLowerCase() === THEME_DEFAULTS.light.canvas) break;
                return this.themedStroke(element.strokeColor, below.fillColor);
            }
        }
        return this.themedStroke(element.strokeColor);
    },

    // The default white fill blends into the light canvas, so it has to blend into the dark one too
    themedFill(color) {
        return this.isDarkMode && String(color).toLowerCase() === THEME_DEFAULTS.light.canvas
            ? THEME_DEFAULTS.dark.canvas
            : color;
    },

    // Everything that changes the generated sketch, except the position: shapes are generated
    // in local coordinates, so moving one reuses its drawables instead of re-rolling the
    // randomness - which used to make the whole drawing shimmer on every redraw.
    drawableSignature(element) {
        const geometry = this.shapeSize(element);
        const parts = [
            element.type, geometry.width, geometry.height,
            this.themedStroke(element.strokeColor), this.themedFill(element.fillColor), element.strokeWidth,
            element.roughness, element.arrowheadSize, element.text, element.dashed === true, element.bothEnds === true, element.scale
        ];
        if (element.elbow) parts.push('elbow', element.bend, element.vertical === true, element.route);
        if (element.type === 'arrow') {
            // the head length is derived from the stroke width and shaft length
            parts.push(this.arrowHeadSize(element));
        }
        if (Array.isArray(element.path)) {
            parts.push(element.path.length);
            const step = Math.max(1, Math.floor(element.path.length / 16));
            for (let i = 0; i < element.path.length; i += step) {
                parts.push(Math.round(element.path[i].x - element.x), Math.round(element.path[i].y - element.y));
            }
        }
        return parts.join('~');
    },

    // Effective head length: explicit sizes from a project win, the legacy fixed value of 10
    // is ignored so previously saved arrows also get the larger head.
    arrowHeadSize(element) {
        const length = this.headRoom(element) || 1;
        const stored = element.arrowheadSize;
        const wanted = (stored && stored !== LEGACY_ARROW_HEAD)
            ? stored
            : ARROW_HEAD_BASE + (element.strokeWidth || 1) * ARROW_HEAD_PER_STROKE;
        return Math.max(8, Math.min(wanted, length * ARROW_HEAD_MAX_RATIO));
    },

    shapeSize(element) {
        if (element.type === 'line' || element.type === 'arrow' || element.type === 'pen') {
            return { width: element.width, height: element.height };
        }
        return { width: Math.abs(element.width), height: Math.abs(element.height) };
    },

    getCachedDrawables(element) {
        const signature = this.drawableSignature(element);
        const cached = this.drawableCache.get(element.id);
        if (cached && cached.signature === signature) return cached.drawables;
        const drawables = this.withSeededRandom(this.sketchSeed(element), () => this.generateDrawables(this.unscaled(element)));
        this.drawableCache.set(element.id, { signature, drawables });
        return drawables;
    },

    // A shape with a scale is generated as it would be at 100% and enlarged when it is painted, which
    // enlarges the wobble, the line width, the dashes and the arrow heads with it
    unscaled(element) {
        const scale = element.scale || 1;
        if (scale === 1) return element;
        const copy = { ...element };
        for (const property of ['x', 'y', 'width', 'height']) copy[property] /= scale;
        if (element.bend) copy.bend /= scale;
        if (element.route) copy.route = element.route.map(([x, y]) => [x / scale, y / scale]);
        if (element.path) copy.path = element.path.map(point => ({ x: point.x / scale, y: point.y / scale }));
        return copy;
    },

    // The randomness of a sketch follows from the element id, which is saved with the drawing: a
    // shape keeps its look after a reload, an import, a recolour or a theme switch.
    sketchSeed(element) {
        let hash = 7;
        for (const char of String(element.id)) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0;
        return hash;
    },

    // The bundled Rough.js has no seed option and calls Math.random() directly, so that is replaced
    // by a repeatable sequence (mulberry32) while one shape is generated - which is synchronous -
    // and always put back.
    withSeededRandom(seed, callback) {
        const original = Math.random;
        let state = seed;
        Math.random = () => {
            state = (state + 0x6d2b79f5) | 0;
            let t = Math.imul(state ^ (state >>> 15), 1 | state);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        try {
            return callback();
        } finally {
            Math.random = original;
        }
    },

    roughOptionsFor(element) {
        const options = {
            stroke: this.themedStroke(element.strokeColor),
            strokeWidth: element.strokeWidth,
            roughness: element.roughness === undefined ? 1 : element.roughness   // files from before it was stored
        };
        // Rough.js only fills when a fill colour is present, so "transparent" must stay unset
        // rather than being passed as the (invalid) colour "none".
        if (element.fillColor && element.fillColor !== 'transparent' && element.type !== 'text') {
            options.fill = this.themedFill(element.fillColor);
            options.fillStyle = 'solid';   // also white: a shape covers what lies below it
        }
        return options;
    },

    // Shapes are generated around the local origin; drawElementTo() translates them into place.
    generateDrawables(element) {
        const { width, height } = this.shapeSize(element);
        const options = this.roughOptionsFor(element);
        const generator = rough.generator();
        const drawables = [];

        switch (element.type) {
            case 'rectangle':
                drawables.push(generator.rectangle(0, 0, width, height, options));
                break;
            case 'circle':
                drawables.push(generator.ellipse(width / 2, height / 2, width, height, options));
                break;
            case 'line':
                drawables.push(this.generateShaft(generator, element, options));
                break;
            case 'triangle':
            case 'star':
            case 'check':
            case 'cross':
            case 'bolt':
                drawables.push(generator.polygon(POLYGONS[element.type].map(([x, y]) => [width * x, height * y]), options));
                break;
            case 'person': {
                const at = ([x, y]) => `${width * x} ${height * y}`;
                const curves = PERSON_BODY_CURVES.map(points => `C ${points.map(at).join(', ')}`);
                drawables.push(generator.path(
                    `M 0 ${height} L ${at(PERSON_BODY_START)} ${curves.join(' ')} L ${width} ${height} Z`,
                    options
                ));
                drawables.push(generator.ellipse(width / 2, height * PERSON_HEAD.height / 2,
                    width * PERSON_HEAD.width, height * PERSON_HEAD.height, options));
                break;
            }
            case 'heart':
            case 'cloud': {
                const [start, outline] = element.type === 'heart' ? [HEART_START, HEART_CURVES] : [CLOUD_START, CLOUD_CURVES];
                const at = ([x, y]) => `${width * x} ${height * y}`;
                const curves = outline.map(points => `C ${points.map(at).join(', ')}`);
                drawables.push(generator.path(`M ${at(start)} ${curves.join(' ')} Z`, options));
                break;
            }
            case 'bulb': {
                const { x, y, width: wide } = BULB_BASE;
                const right = x + wide;
                // The base first, so that the glass covers its upper edge
                drawables.push(generator.path(
                    `M ${width * x} ${height * y} L ${width * x} ${height * 0.9} C ${width * x} ${height * 1.033}, ${width * right} ${height * 1.033}, ${width * right} ${height * 0.9} L ${width * right} ${height * y} Z`,
                    options
                ));
                drawables.push(generator.line(width * x, height * 0.86, width * right, height * 0.86, options));
                const at = ([px, py]) => `${width * px} ${height * py}`;
                const curves = BULB_GLASS_CURVES.map(points => `C ${points.map(at).join(', ')}`);
                drawables.push(generator.path(`M ${at(BULB_GLASS_START)} ${curves.join(' ')} Z`, options));
                for (const [x1, y1, x2, y2] of BULB_RAYS) {
                    drawables.push(generator.line(width * x1, height * y1, width * x2, height * y2, options));
                }
                break;
            }
            case 'bubble': {
                const bottom = height * BUBBLE_BODY;
                const r = Math.min(width, bottom) * BUBBLE_CORNER;
                drawables.push(generator.path([
                    `M ${r} 0 L ${width - r} 0 C ${width} 0, ${width} 0, ${width} ${r}`,
                    `L ${width} ${bottom - r} C ${width} ${bottom}, ${width} ${bottom}, ${width - r} ${bottom}`,
                    `L ${width * 0.42} ${bottom} L ${width * 0.18} ${height} L ${width * 0.22} ${bottom}`,
                    `L ${r} ${bottom} C 0 ${bottom}, 0 ${bottom}, 0 ${bottom - r} L 0 ${r} C 0 0, 0 0, ${r} 0 Z`
                ].join(' '), options));
                break;
            }
            case 'scroll': {
                // One sheet: curled to the left at the top, and rolled up to the right at the bottom
                const r = Math.min(width, height) * SCROLL_CURL;
                const left = r * 2;
                const right = width - r * 1.5;
                const rollTop = height - r * 2;
                const rollLeft = left + r * 2;
                drawables.push(generator.path([
                    `M ${r} 0 L ${right - r} 0 C ${right - r * 0.45} 0, ${right} ${r * 0.45}, ${right} ${r}`,
                    `L ${right} ${rollTop} L ${rollLeft} ${rollTop} L ${rollLeft} ${height - r}`,
                    `C ${rollLeft} ${height + r / 3}, ${left} ${height + r / 3}, ${left} ${height - r}`,
                    `L ${left} ${r} C ${left} ${r * 0.45}, ${r * 1.55} 0, ${r} 0 Z`
                ].join(' '), options));
                drawables.push(generator.path(
                    `M ${left} ${r} C ${left} ${-r / 3}, 0 ${-r / 3}, 0 ${r} L 0 ${r * 2.5} L ${left} ${r * 2.5} Z`,
                    options
                ));
                drawables.push(generator.path([
                    `M ${left + r} ${height} L ${width - r} ${height}`,
                    `C ${width - r * 0.45} ${height}, ${width} ${height - r * 0.45}, ${width} ${height - r}`,
                    `L ${width} ${rollTop} L ${rollLeft} ${rollTop} L ${rollLeft} ${height - r}`,
                    `C ${rollLeft} ${height - r * 0.45}, ${rollLeft - r * 0.45} ${height}, ${left + r} ${height} Z`
                ].join(' '), options));
                break;
            }
            case 'cylinder': {
                const radiusY = Math.abs(height) / 8;
                const topY = radiusY;
                const bottomY = height - radiusY;
                const arcOptions = { ...options };
                delete arcOptions.fill;
                delete arcOptions.fillStyle;

                // The body is a fill without an outline, painted first; the lines and ellipses that
                // follow draw the edges. Filling only the top ellipse coloured nothing but the lid.
                if (options.fill) {
                    const body = generator.path(
                        `M 0 ${topY} L 0 ${bottomY} A ${width / 2} ${radiusY} 0 0 0 ${width} ${bottomY} L ${width} ${topY} Z`,
                        options
                    );
                    // Drop the outline set and keep the fill (stroke: 'none' still paints on canvas)
                    body.sets = body.sets.filter(set => set.type !== 'path');
                    drawables.push(body);
                }
                drawables.push(generator.line(0, topY, 0, bottomY, options));
                drawables.push(generator.line(width, topY, width, bottomY, options));
                // The bottom is a whole ellipse too, not just the front arc: a single arc made the
                // cylinder read as a tube that is open at the bottom. It stays unfilled, because a
                // fill here would be painted over the two side lines it belongs behind.
                drawables.push(generator.ellipse(width / 2, bottomY, width, radiusY * 2, arcOptions));
                // The top ellipse is filled and therefore covers the back of the lines
                drawables.push(generator.ellipse(width / 2, topY, width, radiusY * 2, options));
                break;
            }
            case 'arrow': {
                const [startAngle, endAngle] = this.lineAngles(element);
                const size = this.arrowHeadSize(element);
                const tipX = element.width;
                const tipY = element.height;
                // The head is always painted in the pen colour: inheriting the shape fill made
                // it a white blob instead of a readable arrow tip.
                const headOptions = { ...options, fill: options.stroke, fillStyle: 'solid' };
                drawables.push(this.generateShaft(generator, element, options));
                const head = (x, y, direction) => generator.polygon([
                    [x - size * Math.cos(direction - ARROW_HEAD_ANGLE), y - size * Math.sin(direction - ARROW_HEAD_ANGLE)],
                    [x, y],
                    [x - size * Math.cos(direction + ARROW_HEAD_ANGLE), y - size * Math.sin(direction + ARROW_HEAD_ANGLE)]
                ], headOptions);
                drawables.push(head(tipX, tipY, endAngle));
                if (element.bothEnds) drawables.push(head(0, 0, startAngle + Math.PI));
                break;
            }
            case 'pen': {
                if (Array.isArray(element.path) && element.path.length > 1) {
                    // Points are stored absolutely; the anchor is the element position
                    const points = element.path.map(p => [p.x - element.x, p.y - element.y]);
                    const penOptions = { ...options };
                    delete penOptions.fill;
                    delete penOptions.fillStyle;
                    drawables.push(generator.linearPath(points, penOptions));
                }
                break;
            }
        }
        if (element.dashed) this.dashOutlines(element, drawables);
        return drawables;
    },

    generateShaft(generator, line, options) {
        const points = this.linePoints(line);
        if (points.length === 2) return generator.line(0, 0, line.width, line.height, options);
        const { fill, fillStyle, ...outline } = options;
        return generator.linearPath(points, outline);
    },

    // Rough.js has no dashes, so the outlines are only marked here and painted with a dash pattern
    // later. It draws every line twice, and the second pass would fill the gaps of the first one.
    dashOutlines(element, drawables) {
        const width = element.strokeWidth || 1;
        // The heads of a dashed arrow stay solid
        for (const drawable of element.type === 'arrow' ? drawables.slice(0, 1) : drawables) {
            for (const set of drawable.sets) {
                if (set.type !== 'path') continue;
                set.dash = [DASH_BASE + width * 2, DASH_BASE + width * 2];
                if (element.type === 'pen') {
                    // One unbroken line: the pattern starts again with every piece of the sketched one,
                    // and those are shorter than a single dash
                    set.ops = element.path.map((point, index) => ({
                        op: index ? 'lineTo' : 'move',
                        data: [point.x - element.x, point.y - element.y]
                    }));
                    continue;
                }
                const strokes = [];
                for (const op of set.ops) {
                    if (op.op === 'move') strokes.push([op]);
                    else strokes[strokes.length - 1].push(op);
                }
                set.ops = strokes.filter(stroke => stroke.length > 1).filter((stroke, index) => index % 2 === 0).flat();
            }
        }
    },

    drawElementTo(element, ctx, rc) {
        if (element.type === 'text') {
            this.drawTextElement(element, ctx);
            return;
        }
        if (element.type === 'image') {
            this.drawImageElement(element, ctx);
            return;
        }
        const drawables = this.getCachedDrawables(element);
        if (!drawables.length) return;

        const anchor = this.drawAnchor(element);
        ctx.save();
        ctx.translate(anchor.x, anchor.y);
        ctx.scale(element.scale || 1, element.scale || 1);
        for (const drawable of drawables) {
            for (const set of drawable.sets) {
                ctx.setLineDash(set.dash || []);
                rc.draw({ ...drawable, sets: [set] });
            }
        }
        ctx.restore();
        if (element.text && element !== this.editingElement) this.drawTextElement(element, ctx);
    },

    drawTextElement(element, ctx) {
        const { x, y, fontSize, lines, centered } = this.textLayout(element);
        const enlarged = Math.max(1, fontSize / TEXT_LARGE_FONT);
        ctx.save();
        ctx.scale(enlarged, enlarged);
        ctx.font = `${fontSize / enlarged}px ${FONT_STACK}`;
        ctx.fillStyle = this.textColor(element);   // the label colour is the stroke colour
        ctx.textBaseline = 'alphabetic';
        const baseline = y + this.lineBaseline(fontSize);
        ctx.textAlign = centered ? 'center' : 'left';
        lines.forEach((line, index) => {
            ctx.fillText(line, x / enlarged, (baseline + index * fontSize * TEXT_LINE_HEIGHT) / enlarged);
        });
        ctx.restore();
    },

    drawImageElement(element, ctx) {
        if (!element.src) return;
        const { image } = this.pictures[this.pictureIndex(element.src)];
        if (!image.complete || image.naturalWidth === 0) return;     // painted as soon as it is decoded
        const { x, y, width, height } = this.getElementBounds(element);
        ctx.drawImage(image, x, y, width, height);
    },

    // Every picture is kept once and decoded once. Copies and undo steps only refer to it: with its data
    // in every step a single photo left room for no more than seven, and it blinked on each undo.
    pictureIndex(src) {
        const known = this.pictures.findIndex(picture => picture.src === src);
        if (known !== -1) return known;
        const image = new Image();
        image.onload = () => {
            this.layers = null;         // painted without the picture so far
            this.snapshot = null;
            this.scheduleRedraw();
        };
        image.src = src;
        return this.pictures.push({ src, image }) - 1;
    },

    drawGuides(guides) {
        const ctx = this.ctx;
        ctx.save();
        ctx.strokeStyle = GUIDE_COLOR;
        ctx.lineWidth = 1 / this.zoomLevel;
        ctx.beginPath();
        for (const { vertical, at, from, to } of guides) {
            ctx.moveTo(vertical ? at : from, vertical ? from : at);
            ctx.lineTo(vertical ? at : to, vertical ? to : at);
        }
        ctx.stroke();
        ctx.restore();
    },

    drawMarquee() {
        const { startX, startY, x, y } = this.marquee;
        const ctx = this.ctx;
        ctx.save();
        ctx.strokeStyle = ctx.fillStyle = SELECTION_COLOR;
        ctx.lineWidth = 1 / this.zoomLevel;
        ctx.globalAlpha = 0.1;
        ctx.fillRect(startX, startY, x - startX, y - startY);
        ctx.globalAlpha = 1;
        ctx.strokeRect(startX, startY, x - startX, y - startY);
        ctx.restore();
    },

    drawSelectionOutline(element) {
        const ctx = this.ctx;
        // Handles are placed on the raw corners so they line up with getHandleAt(); a line
        // dragged to the left simply has a negative width and strokeRect handles that fine.
        const box = element.type === 'pen' || element.route
            ? this.getElementBounds(element)
            : { x: element.x, y: element.y, width: element.width, height: element.height };

        ctx.save();
        ctx.strokeStyle = SELECTION_COLOR;
        ctx.lineWidth = 2 / this.zoomLevel;
        ctx.setLineDash([5 / this.zoomLevel, 5 / this.zoomLevel]);
        ctx.strokeRect(box.x, box.y, box.width, box.height);
        ctx.setLineDash([]);

        // Only a single shape can be resized, so a group shows no handles
        if (element.type !== 'pen' && element === this.selectedElement) {
            const handleSize = HANDLE_SIZE / this.zoomLevel;
            const half = handleSize / 2;
            ctx.fillStyle = SELECTION_COLOR;
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1 / this.zoomLevel;

            for (const handle of Object.values(this.getHandles(element))) {
                ctx.beginPath();
                ctx.rect(handle.x - half, handle.y - half, handleSize, handleSize);
                ctx.fill();
                ctx.stroke();
            }
        }
        ctx.restore();
    }
});
