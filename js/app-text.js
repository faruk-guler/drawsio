/* Drawsio v6.1 - text labels: measurement and the on-canvas editing overlay
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
Object.assign(DrawingApp.prototype, {
    textLines(element) {
        return String(element.text || '').split('\n');
    },

    // Distance from the top of a line to its baseline, placed as CSS does it. The text field, the canvas
    // and an SVG file all use it, so a label does not move when it is saved or exported.
    lineBaseline(fontSize) {
        if (!this.baselineRatio) {
            this.measureCtx.font = `100px ${FONT_STACK}`;
            const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = this.measureCtx.measureText('x');
            this.baselineRatio = (TEXT_LINE_HEIGHT + (ascent - descent) / 100) / 2;
        }
        return fontSize * this.baselineRatio;
    },

    // Text pasted from Word and the like can contain invisible control characters. An SVG file with
    // one of them in it does not open at all. The first ones are line breaks there.
    cleanText(text) {
        return text.replace(/\r\n?|[\u000b\u000c]/g, '\n').replace(/[\u0000-\u0008\u000e-\u001f\ufffe\uffff]/g, '');
    },

    // Measured with a private identity-transformed context: the visible canvas carries the
    // pan/zoom/device-pixel-ratio transform, which must not influence the stored size.
    measureText(text, fontSize) {
        const enlarged = Math.max(1, fontSize / TEXT_LARGE_FONT);
        this.measureCtx.font = `${fontSize / enlarged}px ${FONT_STACK}`;
        const lines = String(text || '').split('\n');
        let width = 0;
        for (const line of lines) width = Math.max(width, this.measureCtx.measureText(line).width * enlarged);
        return {
            width: Math.max(TEXT_MIN_WIDTH, width),
            height: lines.length * fontSize * TEXT_LINE_HEIGHT
        };
    },

    measureTextElement(element) {
        const metrics = this.measureText(element.text || '', element.fontSize || TEXT_DEFAULT_SIZE);
        element.width = metrics.width;
        element.height = metrics.height;
        return metrics;
    },

    holdsText(element) {
        return element.type in TEXT_AREAS;
    },

    // Where and how the text of an element is painted, on the canvas and in an SVG alike
    textLayout(element) {
        if (this.holdsText(element)) return this.shapeTextLayout(element, element.text);
        return {
            x: element.x,
            y: element.y,
            fontSize: element.fontSize || TEXT_DEFAULT_SIZE,
            lines: this.textLines(element),
            centered: false
        };
    },

    // Text inside a shape is centred and wrapped; the font shrinks until everything fits
    shapeTextLayout(element, text) {
        const box = this.getElementBounds(element);
        const scale = element.scale || 1;
        const key = [element.type, box.x, box.y, box.width, box.height, scale, text].join('~');
        const cached = this.shapeTextCache.get(element);
        if (cached && cached.key === key) return cached.layout;

        const [left, top, wide, high] = TEXT_AREAS[element.type];
        const width = Math.max(1, box.width * wide - SHAPE_TEXT_PADDING * scale * 2);
        const height = Math.max(1, box.height * high - SHAPE_TEXT_PADDING * scale * 2);
        const widthOf = this.textRuler();
        let fontSize = TEXT_DEFAULT_SIZE * scale;
        let wrapped = this.wrapText(text, width / fontSize, widthOf);
        while (fontSize > SHAPE_TEXT_MIN_FONT * scale &&
            (wrapped.broken || wrapped.lines.length * fontSize * TEXT_LINE_HEIGHT > height)) {
            fontSize -= scale;
            wrapped = this.wrapText(text, width / fontSize, widthOf);
        }
        const textHeight = wrapped.lines.length * fontSize * TEXT_LINE_HEIGHT;
        const layout = {
            x: box.x + box.width * (left + wide / 2),
            y: box.y + box.height * (top + high / 2) - textHeight / 2,
            width,
            height: textHeight,
            fontSize,
            lines: wrapped.lines,
            centered: true
        };
        this.shapeTextCache.set(element, { key, layout });
        return layout;
    },

    // Widths for a font size of 1; every word is measured once, whatever sizes are tried
    textRuler() {
        this.measureCtx.font = `100px ${FONT_STACK}`;
        const known = new Map();
        return (word) => {
            if (!known.has(word)) known.set(word, this.measureCtx.measureText(word).width / 100);
            return known.get(word);
        };
    },

    // broken tells that a word was too long for a line and had to be cut
    wrapText(text, limit, widthOf) {
        const lines = [];
        const space = widthOf(' ');
        let broken = false;
        for (const paragraph of text.split('\n')) {
            let line = '';
            let used = 0;
            paragraph.split(' ').forEach((word, index) => {
                const width = widthOf(word);
                if (index && used + space + width <= limit) {
                    line += ` ${word}`;
                    used += space + width;
                    return;
                }
                if (index) lines.push(line);
                line = word;
                used = width;
                if (width <= limit) return;

                broken = true;
                line = '';
                used = 0;
                for (const letter of word) {
                    if (line && used + widthOf(letter) > limit) {
                        lines.push(line);
                        line = '';
                        used = 0;
                    }
                    line += letter;
                    used += widthOf(letter);
                }
            });
            lines.push(line);
        }
        return { lines, broken };
    },

    startTextEdit(element) {
        if (!element || (element.type !== 'text' && !this.holdsText(element))) return;
        const input = this.textInput;
        this.editingElement = element;
        this.editIsNew = !this.elements.includes(element);
        input.value = element.text || '';
        input.hidden = false;
        this.selectElement(element);
        this.syncTextEditOverlay();
        input.focus({ preventScroll: true });
        input.setSelectionRange(input.value.length, input.value.length);
        this.scheduleRedraw();
    },

    // Glued to the element in screen space, and grown with what has been typed so far
    syncTextEditOverlay() {
        const element = this.editingElement;
        const input = this.textInput;
        if (!element || input.hidden) return;

        const inShape = this.holdsText(element);
        input.classList.toggle('in-shape', inShape);
        input.style.color = this.textColor(element);
        if (inShape) {
            const layout = this.shapeTextLayout(element, input.value);
            input.style.left = `${(layout.x - layout.width / 2) * this.zoomLevel + this.offsetX}px`;
            input.style.top = `${layout.y * this.zoomLevel + this.offsetY}px`;
            input.style.fontSize = `${layout.fontSize * this.zoomLevel}px`;
            input.style.width = `${layout.width * this.zoomLevel}px`;
            input.style.height = `${layout.height * this.zoomLevel + EDITOR_PAD_Y}px`;
            return;
        }

        const fontSize = element.fontSize || TEXT_DEFAULT_SIZE;
        const metrics = this.measureText(input.value || ' ', fontSize);
        const minWidth = Math.max(EDITOR_MIN_WIDTH, fontSize * EDITOR_WIDTH_PER_FONT);
        // the box must both offer a comfortable target and follow the typed text as it grows
        const wantedWidth = Math.max(minWidth, metrics.width + EDITOR_PAD_X);
        const wantedHeight = Math.max(metrics.height, fontSize * TEXT_LINE_HEIGHT * EDITOR_MIN_LINES);

        input.style.left = `${element.x * this.zoomLevel + this.offsetX}px`;
        input.style.top = `${element.y * this.zoomLevel + this.offsetY}px`;
        input.style.fontSize = `${fontSize * this.zoomLevel}px`;
        // Only the box grows; the text still starts exactly at the element origin, so the
        // overlay and the committed label stay pixel aligned (no padding on the textarea).
        input.style.width = `${wantedWidth * this.zoomLevel}px`;
        input.style.height = `${wantedHeight * this.zoomLevel + EDITOR_PAD_Y}px`;
    },

    closeTextEdit() {
        const input = this.textInput;
        // Clear the session before hiding: setting hidden synchronously fires the textarea's
        // blur handler, which would otherwise re-enter finishTextEdit() and add the label twice
        this.editingElement = null;
        this.editIsNew = false;
        input.blur();       // Firefox and Safari would send it the next key although it is hidden
        input.hidden = true;
        input.value = '';
    },

    finishTextEdit() {
        const element = this.editingElement;
        if (!element) return;
        const text = this.cleanText(this.textInput.value);
        const wasNew = this.editIsNew;
        this.closeTextEdit();

        if (wasNew) {
            // A label that was just clicked into existence and left empty is dropped
            if (!text.trim()) {
                this.selectElement(null);
                this.scheduleRedraw();
                return;
            }
            element.text = text;
            if (element.type === 'text') this.measureTextElement(element);
            this.elements.push(element);
            this.selectElement(element);
            this.saveState();
        } else if (this.holdsText(element)) {
            const value = text.trim() ? text : '';
            if (value !== (element.text || '')) {
                if (value) element.text = value;
                else delete element.text;       // the shape itself stays
                this.saveState();
            }
        } else if (!text.trim()) {
            // Clearing the text of an existing label removes it, like most editors
            this.deleteElement(element);
            this.saveState();
        } else if (text !== element.text) {
            element.text = text;
            this.measureTextElement(element);
            this.followShapes([element]);
            this.saveState();
        }
        this.scheduleRedraw();
    },

    cancelTextEdit() {
        const element = this.editingElement;
        if (!element) return;
        const wasNew = this.editIsNew;
        this.closeTextEdit();
        // Elements are only written on commit, so cancelling needs no rollback
        if (wasNew) this.selectElement(null);
        this.scheduleRedraw();
    }
});
