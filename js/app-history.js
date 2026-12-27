/* Drawsio v6.1 - undo/redo snapshots, clipboard, stacking order, view reset and fit
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
Object.assign(DrawingApp.prototype, {
    // History ---------------------------------------------------------------
    // Snapshots are stored as JSON strings, so live objects can never leak into the undo stack.
    // Quick repetitions of a change that has a name are one step: the colour panel of a Mac reports every
    // small movement as a finished choice, and one colour would push everything else out of the history.
    saveState(change = null) {
        this.unsavedStyle = null;
        this.snapshot = null;                // it shows the drawing as it was, see drawSnapshot()
        this.arrangeLines();
        this.persistSession();
        const snapshot = JSON.stringify(this.elements.map(element => this.forSnapshot(element)));
        if (snapshot === this.history[this.historyIndex]) return;      // there is nothing to undo

        const { name, index, time } = this.lastChange;
        const repeated = change && change === name && index === this.historyIndex && Date.now() - time < REPEAT_PAUSE;
        const kept = this.historyIndex + (repeated ? 0 : 1);
        this.history = this.history.slice(0, kept);
        this.historySelection = this.historySelection.slice(0, kept);
        if (snapshot === this.history[kept - 1]) {
            change = null;              // repeated until everything was back at its start
        } else {
            this.history.push(snapshot);
            this.historySelection.push(this.selection.map(element => element.id));
        }

        // Capped by total size as well as by step count, for drawings with very long pen strokes
        let bytes = this.history.reduce((total, entry) => total + entry.length, 0);
        while (this.history.length > 2 && (this.history.length > MAX_HISTORY || bytes > MAX_HISTORY_CHARS)) {
            bytes -= this.history.shift().length;
            this.historySelection.shift();
        }
        this.historyIndex = this.history.length - 1;
        this.lastChange = { name: change, index: this.historyIndex, time: Date.now() };
        this.updateHistoryButtons();
        this.pruneDrawableCache();
    },

    // A snapshot names its pictures by their number in this.pictures
    forSnapshot(element) {
        return element.type === 'image' ? { ...element, src: this.pictureIndex(element.src) } : element;
    },

    fromSnapshot(element) {
        return element.type === 'image' ? { ...element, src: this.pictures[element.src].src } : element;
    },

    // Drawables of shapes that no longer exist would only waste memory
    pruneDrawableCache() {
        if (!this.drawableCache.size) return;
        const alive = new Set(this.elements.map(element => element.id));
        for (const id of this.drawableCache.keys()) {
            if (!alive.has(id)) this.drawableCache.delete(id);
        }
    },

    undo() {
        this.saveStyle();
        if (this.historyIndex > 0) {
            this.historyIndex--;
            this.applySnapshot();
        }
    },

    redo() {
        this.saveStyle();
        if (this.historyIndex < this.history.length - 1) {
            this.historyIndex++;
            this.applySnapshot();
        }
    },

    applySnapshot() {
        if (this.editingElement) this.closeTextEdit();   // an open label editor belongs to the old state
        const before = this.elements;
        this.elements = JSON.parse(this.history[this.historyIndex]).map(element => this.fromSnapshot(element));
        this.selectElements(this.selectionAfterHistory(before));
        this.updateHistoryButtons();
        this.redraw();
        this.persistSession();    // otherwise a reload would resurrect the undone content
    },

    // What undo or redo changed or brought back is selected, so it can be moved right away
    selectionAfterHistory(before) {
        if (this.currentTool === 'eraser') return [];
        const signature = element => {
            const { x, y, width, height, bend, vertical, route, ...rest } = this.forSnapshot(element);
            // The place of a line between two shapes follows from them and from the lines beside it
            return JSON.stringify(this.isLinear(element) && element.startId && element.endId ? rest : { ...rest, x, y, width, height, bend, vertical, route });
        };
        const old = new Map(before.map(element => [element.id, signature(element)]));
        const changed = this.elements.filter(element => old.has(element.id) && old.get(element.id) !== signature(element));
        const ids = new Set(changed.map(element => element.id));
        // Lines that only followed their shape are left out
        if (changed.length) return changed.filter(element => !ids.has(element.startId) && !ids.has(element.endId));
        const returned = this.elements.filter(element => !old.has(element.id));
        // A cleared or replaced canvas that comes back is not selected as a whole: the next colour
        // or Delete would hit all of it
        if (returned.length && (returned.length === 1 || returned.length < this.elements.length)) return returned;

        // Shapes only went away or changed their order: keep the selection, or go back to the one of
        // that moment. A drawing tool only gets back a shape of its own kind - after a pen stroke
        // inside a box is undone, the next stroke must not move the box.
        const pick = ids => this.elements.filter(element => ids.includes(element.id));
        const kept = pick(this.selection.map(element => element.id));
        if (kept.length) return kept;
        return pick(this.historySelection[this.historyIndex])
            .filter(element => this.currentTool === 'select' || (element.connector ? 'connector' : element.type) === this.currentTool);
    },

    // The trash button never destroys work on its own. An empty canvas has nothing to confirm;
    // anything else goes through the dialog, which opens on Cancel so a stray Enter is harmless.
    requestClear() {
        this.finishTextEdit();
        if (!this.elements.length) {
            this.toast('The canvas is already empty.');
            return;
        }
        document.getElementById('clearModalCount').textContent = this.elements.length;
        this.openModal('clearModal', '#cancelClearBtn');
    },

    clear() {
        this.finishTextEdit();
        if (!this.elements.length) return;    // nothing to do, so no confirmation dialog
        this.elements = [];
        this.selectElement(null);
        this.saveState();                     // clearing stays undoable
        this.redraw();
        this.toast('Canvas cleared - Undo (Ctrl+Z) brings it back.');
    },

    deleteElement(element) {
        this.elements = this.elements.filter(el => el.id !== element.id);
        if (this.selection.includes(element)) this.selectElements(this.selection.filter(el => el !== element));
        this.invalidateDrawable(element);
    },

    deleteSelection() {
        if (!this.selection.length) return;
        for (const element of [...this.selection]) this.deleteElement(element);
        this.saveState();
        this.redraw();
    },

    // Clipboard ------------------------------------------------------------
    // The selection in stacking order, whatever order it was clicked together in
    selectionInOrder() {
        return this.elements.filter(element => this.selection.includes(element));
    },

    // In a text field, a dialog or the middle of a drag the clipboard is not for the shapes
    clipboardIsForShapes(e) {
        return !this.isTextEntryTarget(e.target) && !this.getOpenModalId() && !this.isDrawing;
    },

    // Ctrl+C and Ctrl+X. The labels also go to the clipboard of the system: that replaces a picture
    // copied earlier, so pasting always brings what was copied last.
    handleCopy(e) {
        if (!this.selection.length || !this.clipboardIsForShapes(e)) return;   // the browser copies text
        e.preventDefault();
        const shapes = this.selectionInOrder();
        this.clipboard = JSON.parse(JSON.stringify(shapes));
        this.clipboardText = shapes.map(element => element.text).filter(Boolean).join('\n') || CLIPBOARD_MARK;
        e.clipboardData.setData('text/plain', this.clipboardText);
        if (e.type === 'cut') this.deleteSelection();
    },

    handlePaste(e) {
        if (!this.clipboardIsForShapes(e)) return;
        e.preventDefault();
        const picture = [...e.clipboardData.files].find(file => file.type.startsWith('image/'));
        const text = this.cleanText(e.clipboardData.getData('text/plain'));
        if (picture) this.addImageFile(picture);
        else if (text.trim() && text !== this.clipboardText && text !== CLIPBOARD_MARK) this.pasteText(text);
        else this.pasteClipboard();
    },

    // Text that was copied somewhere else becomes a label in the middle of the screen
    pasteText(text) {
        if (text.length > PASTE_MAX_TEXT) {
            this.toast('That text is too long for a label.', 'error');
            return;
        }
        const width = Math.min(PASTE_TEXT_WIDTH, this.viewWidth * 0.8) / this.zoomLevel;
        const { lines } = this.wrapText(text.replace(/\t/g, '    ').trimEnd(), width / this.newLabelSize(), this.textRuler());
        const view = this.visibleArea();
        const label = this.createElement('text', view.x + view.width / 2, view.y + view.height / 2, 0, 0, lines.join('\n'));
        label.x -= label.width / 2;
        label.y -= label.height / 2;
        this.elements.push(label);
        this.selectElement(label);
        this.saveState();
        this.redraw();
        // Pasted once more, the copy lies beside it
        this.clipboard = JSON.parse(JSON.stringify([label]));
        this.clipboardText = text;
    },

    cloneElement(element, dx, dy) {
        const copy = JSON.parse(JSON.stringify(element));
        copy.id = this.uid();
        copy.x += dx;
        copy.y += dy;
        if (Array.isArray(copy.path)) {
            copy.path = copy.path.map(point => ({ x: point.x + dx, y: point.y + dy }));
        }
        return copy;
    },

    // Copies lie a little beside the originals. After the view was moved that can be off screen, where
    // nobody would see that anything was pasted: then they go to the middle of the screen.
    addCopies(elements) {
        const box = this.getContentBounds(false, elements);
        const view = this.visibleArea();
        const toMiddleX = view.x + view.width / 2 - (box.x + box.width / 2);
        const toMiddleY = view.y + view.height / 2 - (box.y + box.height / 2);
        const beside = 20 / this.zoomLevel;     // visible at any zoom
        const visible = Math.abs(toMiddleX - beside) < view.width / 2 && Math.abs(toMiddleY - beside) < view.height / 2;
        const copies = elements.map(element => this.cloneElement(element,
            visible ? beside : toMiddleX, visible ? beside : toMiddleY));
        // Copied lines hold on to the copies of their shapes, never to the originals
        const copyIds = new Map(elements.map((element, index) => [element.id, copies[index].id]));
        for (const copy of copies) {
            this.setConnection(copy, 'startId', copyIds.get(copy.startId), copy.startSide);
            this.setConnection(copy, 'endId', copyIds.get(copy.endId), copy.endSide);
        }
        this.elements.push(...copies);
        this.selectElements(copies);
        this.saveState();
        this.redraw();
        return copies;
    },

    pasteClipboard() {
        if (!this.clipboard.length) return;
        // The next paste continues from these copies instead of landing exactly on top of them
        this.clipboard = JSON.parse(JSON.stringify(this.addCopies(this.clipboard)));
    },

    duplicateSelected() {
        if (this.selection.length) this.addCopies(this.selectionInOrder());
    },

    // Stacking order: past the next shape that touches the selected ones. Shapes elsewhere on the canvas
    // are skipped, otherwise nothing would seem to happen for many presses. Several shapes go together
    // and keep their order among themselves.
    changeZOrder(direction) {
        const list = direction > 0 ? [...this.elements] : [...this.elements].reverse();
        const selected = new Set(this.selection);
        const boxes = new Map(list.map(element => [element, this.getElementBounds(element)]));
        const touch = (a, b) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
        const moving = [];
        const passed = list.findIndex(element => {
            if (!selected.has(element)) return moving.some(other => touch(boxes.get(other), boxes.get(element)));
            moving.push(element);
            return false;
        });
        if (passed === -1) return;
        const staying = list.slice(0, passed + 1).filter(element => !selected.has(element));
        this.elements = [...staying, ...moving, ...list.slice(passed + 1)];
        if (direction < 0) this.elements.reverse();
        this.saveState();
        this.redraw();
    },

    // Show the user when Undo / Redo have nothing left to do
    updateHistoryButtons() {
        const undoButton = document.getElementById('undoBtn');
        const redoButton = document.getElementById('redoBtn');
        const canUndo = this.historyIndex > 0;
        const canRedo = this.historyIndex < this.history.length - 1;
        undoButton.disabled = !canUndo;
        redoButton.disabled = !canRedo;
        undoButton.title = canUndo ? 'Undo (Ctrl+Z)' : 'Nothing left to undo';
        redoButton.title = canRedo ? 'Redo (Ctrl+Y)' : 'Nothing left to redo';
    },

    // View ---------------------------------------------------------------
    resetView() {
        this.zoomLevel = 1;
        this.offsetX = 0;
        this.offsetY = 0;
        this.redraw();
        this.persistSession();
    },

    // Around the middle of the screen, so what is looked at stays in view
    zoomTo(zoom) {
        const centerX = this.viewWidth / 2;
        const centerY = this.viewHeight / 2;
        const ratio = zoom / this.zoomLevel;
        this.offsetX = centerX - (centerX - this.offsetX) * ratio;
        this.offsetY = centerY - (centerY - this.offsetY) * ratio;
        this.zoomLevel = zoom;
        this.redraw();
        this.persistSession();
    },

    // Logarithmic, so that every step looks equally large
    zoomPercent() {
        return Math.round(100 * Math.log(this.zoomLevel / ZERO_ZOOM) / Math.log(MAX_ZOOM / ZERO_ZOOM));
    },

    // To the next multiple of the step
    zoomStep(direction) {
        const position = this.zoomPercent() / ZOOM_STEP;
        const next = (direction > 0 ? Math.floor(position) + 1 : Math.ceil(position) - 1) * ZOOM_STEP;
        const percent = Math.max(-100, Math.min(100, next));
        this.zoomTo(ZERO_ZOOM * (MAX_ZOOM / ZERO_ZOOM) ** (percent / 100));
    },

    fitToContent() {
        const bounds = this.getContentBounds();
        if (!bounds) {
            this.resetView();
            return;
        }
        const margin = EXPORT_PADDING * 2;
        const zoom = Math.min(
            (this.viewWidth - margin) / bounds.width,
            (this.viewHeight - margin) / bounds.height
        );
        this.zoomLevel = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
        this.offsetX = (this.viewWidth - bounds.width * this.zoomLevel) / 2 - bounds.x * this.zoomLevel;
        this.offsetY = (this.viewHeight - bounds.height * this.zoomLevel) / 2 - bounds.y * this.zoomLevel;
        this.redraw();
        this.persistSession();
    }
});
