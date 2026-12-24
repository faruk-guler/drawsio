/* Drawsio v4.0 - undo/redo snapshots, clipboard, stacking order, view reset and fit
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
Object.assign(DrawingApp.prototype, {
    // History ---------------------------------------------------------------
    // Snapshots are stored as JSON strings, so live objects (and Image instances) can never
    // leak into the undo stack or an exported project.
    saveState() {
        const snapshot = JSON.stringify(this.elements);
        this.history = this.history.slice(0, this.historyIndex + 1);
        this.history.push(snapshot);
        this.historySelection = this.historySelection.slice(0, this.historyIndex + 1);
        this.historySelection.push(this.selection.map(element => element.id));

        // Embedded pictures travel as data URLs inside every snapshot, so the stack is capped
        // by total size as well as by step count - otherwise 100 copies of one large image
        // quietly exhaust the tab's memory.
        let bytes = this.history.reduce((total, entry) => total + entry.length, 0);
        while (this.history.length > 2 && (this.history.length > MAX_HISTORY || bytes > MAX_HISTORY_CHARS)) {
            bytes -= this.history.shift().length;
            this.historySelection.shift();
        }
        this.historyIndex = this.history.length - 1;
        this.updateHistoryButtons();
        this.pruneDrawableCache();
        this.persistSession();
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
        if (this.historyIndex > 0) {
            this.historyIndex--;
            this.applySnapshot();
        }
    },

    redo() {
        if (this.historyIndex < this.history.length - 1) {
            this.historyIndex++;
            this.applySnapshot();
        }
    },

    applySnapshot() {
        if (this.editingElement) this.closeTextEdit();   // an open label editor belongs to the old state
        const before = this.elements;
        this.elements = JSON.parse(this.history[this.historyIndex]);
        this.selectElements(this.selectionAfterHistory(before));
        this.updateHistoryButtons();
        this.redraw();
        this.persistSession();    // otherwise a reload would resurrect the undone content
    },

    // What undo or redo changed or brought back is selected, so it can be moved right away
    selectionAfterHistory(before) {
        if (this.currentTool === 'eraser') return [];
        // A loaded picture carries its Image object, a snapshot does not
        const signature = element => JSON.stringify(element, (key, value) => key === 'image' ? undefined : value);
        const old = new Map(before.map(element => [element.id, signature(element)]));
        const changed = this.elements.filter(element => old.has(element.id) && old.get(element.id) !== signature(element));
        if (changed.length) return changed;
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
            .filter(element => this.currentTool === 'select' || element.type === this.currentTool);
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
        this.toast('Canvas cleared - Ctrl+Z brings it back.');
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

    copySelection() {
        if (!this.selection.length) return;
        // The Image object itself is not serialisable; the data URL in .src is what is copied
        this.clipboard = JSON.parse(JSON.stringify(this.selectionInOrder()));
    },

    cutSelection() {
        if (!this.selection.length) return;
        this.copySelection();
        this.deleteSelection();
    },

    cloneElement(element, offset) {
        const copy = JSON.parse(JSON.stringify(element));
        copy.id = this.uid();
        copy.x += offset;
        copy.y += offset;
        if (Array.isArray(copy.path)) {
            copy.path = copy.path.map(point => ({ x: point.x + offset, y: point.y + offset }));
        }
        delete copy.image;    // recreated on demand by drawImageElement()
        return copy;
    },

    addCopies(elements) {
        const copies = elements.map(element => this.cloneElement(element, 20));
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

    // Stacking order: sends shapes behind or in front of overlapping ones. Several shapes move one step together and keep their order among themselves.
    changeZOrder(direction) {
        const step = direction > 0 ? 1 : -1;
        const list = this.elements;
        const selected = new Set(this.selection);
        let changed = false;
        // Starting at the end they move towards, so each one steps over an unselected neighbour
        for (let i = step > 0 ? list.length - 1 : 0; i >= 0 && i < list.length; i -= step) {
            const next = i + step;
            if (!selected.has(list[i]) || next < 0 || next >= list.length || selected.has(list[next])) continue;
            [list[i], list[next]] = [list[next], list[i]];
            changed = true;
        }
        if (!changed) return;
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
        this.zoomLevel = Math.max(0.1, Math.min(5, zoom));
        this.offsetX = (this.viewWidth - bounds.width * this.zoomLevel) / 2 - bounds.x * this.zoomLevel;
        this.offsetY = (this.viewHeight - bounds.height * this.zoomLevel) / 2 - bounds.y * this.zoomLevel;
        this.redraw();
        this.persistSession();
    }
});
