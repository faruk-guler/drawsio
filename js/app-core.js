/* Drawsio v6.1 - the DrawingApp class: construction, start-up, event wiring, tool state, dialogs, notices
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js.
   Shared constants live in js/config.js. */
class DrawingApp {
    constructor() {
        this.canvas = document.getElementById('canvas');
        this.ctx = this.canvas.getContext('2d');
        this.measureCtx = document.createElement('canvas').getContext('2d');
        this.toastStack = document.getElementById('toastStack');
        this.textInput = document.getElementById('textInput');
        this.zoomBtn = document.getElementById('zoomBtn');

        if (typeof rough === 'undefined') {
            this.toast('rough.js did not load - drawing is unavailable.', 'error');
            return;
        }
        this.rc = rough.canvas(this.canvas); // Initialize Rough.js

        this.elements = [];
        this.history = [];        // serialized snapshots, see saveState()
        this.historySelection = [];   // ids that were selected at each snapshot
        this.historyIndex = -1;
        this.lastChange = { name: null, index: -1, time: 0 };   // the newest step, see saveState()
        this.unsavedStyle = null;    // style changed live but not yet an undo step, see saveStyle()
        this.currentTool = 'select';
        this.isDrawing = false;
        this.startX = 0;
        this.startY = 0;
        this.currentElement = null;
        this.selection = [];         // every selected element
        this.selectedElement = null; // the selected element when it is the only one, else null
        this.hoverTarget = null;     // the shape whose fixed points are shown, see updateHoverTarget()
        this.marquee = null;         // selection frame being dragged over empty canvas
        this.noFill = false;         // the next shape is drawn without a fill
        this.dashedNext = false;     // ... with a dashed outline
        this.dashed = false;         // what the button shows: that of the selected shape, or of the next one
        this.bothEnds = false;       // ... with a head at both ends, if it is an arrow
        this.straightConnector = false;   // the next connector runs straight instead of at right angles
        this.clipboard = []; // copies of the elements last copied or cut
        this.clipboardText = null;   // the text that went to the system with them, see handlePaste()
        this.penPath = [];
        this.eraserRadius = 10;
        this.selectionTolerance = 5;
        this.roughness = 1.6; // "Sketchiness" of new shapes (0 = clean, 1 = sketchy); above 2 small shapes look scribbled

        // Canvas pan and zoom
        this.offsetX = 0;
        this.offsetY = 0;
        this.zoomLevel = 1;
        this.isPanning = false;
        this.lastPanX = 0;
        this.lastPanY = 0;
        this.keys = {};
        this.keyboardFocus = false;   // the focused control was reached with Tab, not the mouse
        this.dpr = window.devicePixelRatio || 1;
        this.viewWidth = 0;   // canvas size in CSS pixels (drawing units before zoom)
        this.viewHeight = 0;

        // Interaction state is kept here, never on the elements, so it cannot leak into
        // the undo history or the exported JSON.
        this.isResizing = false;
        this.resizeHandle = null;
        this.initialBounds = null;
        this.dragState = null;
        this.activeTool = 'select';   // the tool that owns the gesture in progress
        this.gestureElement = null;
        this.pressCount = 0;      // presses on the canvas, and the one that made a dot with the pen
        this.dotPress = -1;
        this.pressType = 'mouse'; // what made the last press: mouse, touch or pen
        this.lastTap = null;      // see handleTap()
        this.erasedCount = 0;     // shapes removed by the current eraser stroke
        this.lastErasePos = null; // previous eraser position, for sweeping fast strokes
        this.gesturePointerId = null;  // pointer that owns the current gesture (see acceptsPointer)
        this.touches = new Map();      // fingers on the canvas: pointer id -> client position
        this.pinch = null;             // two-finger zoom / pan in progress
        this.elementsBeforeErase = null;

        // Text editing overlay state
        this.editingElement = null;
        this.shapeTextCache = new WeakMap();   // element -> its wrapped text, see shapeTextLayout()
        this.editIsNew = false;

        // Rendering helpers
        this.redrawQueued = false;
        this.snapshot = null;           // the whole drawing while the view moves, see drawSnapshot()
        this.viewMoving = false;        // while it is panned or zoomed, see viewMoved()
        this.viewTimer = null;
        this.viewStep = 0;
        this.movingFrames = 0;
        this.sharp = true;              // the screen shows no stretched or shifted picture
        this.layers = null;             // the shapes at rest during a gesture, see restingLayers()
        this.drawableCache = new Map(); // element id -> { signature, drawables }; keeps every shape
                                          // visually stable across redraws and avoids re-tessellation
        this.persistTimer = null;
        this.autosaveBroken = false;
        this.lastSessionRaw = null;     // autosave text this tab last read or wrote (see syncFromStorage)
        this.pictures = [];                  // every picture of this visit, see pictureIndex()
        this.lastFocusedElement = null;      // restored when a dialog closes

        // Theme state
        this.isDarkMode = false;
        this.themeToggleBtn = document.getElementById('themeToggleBtn');
        this.sunIconSVG = `
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="12" cy="12" r="5"/>
                <line x1="12" y1="1" x2="12" y2="3"/>
                <line x1="12" y1="21" x2="12" y2="23"/>
                <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/>
                <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
                <line x1="1" y1="12" x2="3" y2="12"/>
                <line x1="21" y1="12" x2="23" y2="12"/>
                <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/>
                <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
            </svg>
        `;
        this.moonIconSVG = `
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
            </svg>
        `;

        this.init();
    }
}

Object.assign(DrawingApp.prototype, {
    init() {
        this.applyVersion();
        this.migrateStorage();
        this.setupCanvas();
        this.setupEventListeners();
        this.loadTheme();
        this.restoreSession();
        this.saveState();
        this.redraw();
    },

    applyVersion() {
        const label = `Drawsio v${APP_VERSION}`;
        document.title = `${label} - Free hand-drawn diagram maker and whiteboard`;
        document.getElementById('appTitleLabel').textContent = label;
        document.getElementById('aboutVersion').textContent = `v${APP_VERSION}`;
    },

    setupCanvas() {
        this.resizeCanvas();
        // Not the window's resize event: the toolbar can still change its height after that one
        new ResizeObserver(() => this.resizeCanvas()).observe(this.canvas.parentElement);
    },

    resizeCanvas() {
        const container = this.canvas.parentElement;
        this.dpr = window.devicePixelRatio || 1;
        this.viewWidth = container.clientWidth;
        this.viewHeight = container.clientHeight;
        // The backing store uses device pixels so strokes stay sharp on HiDPI screens;
        // redraw() re-applies the ratio, so drawing coordinates remain CSS pixels.
        this.canvas.width = Math.max(1, Math.round(this.viewWidth * this.dpr));
        this.canvas.height = Math.max(1, Math.round(this.viewHeight * this.dpr));
        this.canvas.style.width = `${this.viewWidth}px`;
        this.canvas.style.height = `${this.viewHeight}px`;
        this.redraw();
    },

    setupEventListeners() {
        // Tool buttons
        document.querySelectorAll('.tool-btn').forEach(btn => {
            btn.addEventListener('click', () => this.setTool(btn.dataset.tool));
        });
        const shapesMenu = document.getElementById('shapesMenu');
        document.getElementById('shapesBtn').addEventListener('click', () => {
            this.toggleShapesPanel(document.getElementById('shapesPanel').hidden);
        });
        // A click elsewhere or tabbing out of it closes the panel
        document.addEventListener('pointerdown', (e) => {
            if (!shapesMenu.contains(e.target)) this.toggleShapesPanel(false);
        }, true);
        shapesMenu.addEventListener('focusout', (e) => {
            if (e.relatedTarget && !shapesMenu.contains(e.relatedTarget)) this.toggleShapesPanel(false);
        });

        // Canvas events - pointer events cover mouse, touch and stylus input, and with
        // setPointerCapture() below a drag still finishes when the pointer leaves the canvas.
        this.canvas.addEventListener('pointerdown', (e) => this.handlePointerDown(e));
        this.canvas.addEventListener('pointermove', (e) => this.handlePointerMove(e));
        this.canvas.addEventListener('pointerup', (e) => this.handlePointerUp(e));
        this.canvas.addEventListener('pointercancel', (e) => this.handlePointerUp(e));
        this.canvas.addEventListener('pointerleave', () => this.updateHoverTarget(null));
        // The label editor opens on pointerdown; the default action of the mousedown that follows
        // would move the focus away again and close the still empty label at once. Only while a
        // label is open: otherwise a click on the canvas must still take focus off the toolbar.
        this.canvas.addEventListener('mousedown', (e) => {
            if (this.editingElement) e.preventDefault();
        });
        this.canvas.addEventListener('dblclick', (e) => this.handleDoubleClick(e));
        this.canvas.addEventListener('click', (e) => this.handleTap(e));
        // A phone also takes a quick stroke for scrolling. The next tap, on Undo for example, would then
        // only stop the momentum of that and never reach the button.
        this.canvas.addEventListener('touchmove', (e) => {
            if (e.cancelable) e.preventDefault();
        }, { passive: false });
        // passive:false is required because the wheel handler prevents the default page zoom. Listened
        // for around the canvas, so that it also works over an open label and the zoom buttons.
        this.canvas.parentElement.addEventListener('wheel', (e) => this.handleWheel(e), { passive: false });
        // Safari on a Mac reports pinching on a touchpad with events of its own and would enlarge the whole
        // page. An iPhone sends them too, but there the fingers themselves are followed, see startPinch().
        let zoomBefore = 0;
        for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
            this.canvas.parentElement.addEventListener(type, (e) => {
                e.preventDefault();
                if (type === 'gesturestart') zoomBefore = this.touches.size ? 0 : this.zoomLevel;
                else if (type === 'gesturechange' && zoomBefore) this.zoomAt(e, zoomBefore * e.scale);
            });
        }

        // Keyboard events for panning and shortcuts
        document.addEventListener('keydown', (e) => this.handleKeyDown(e));
        document.addEventListener('keyup', (e) => this.handleKeyUp(e));
        document.addEventListener('pointerdown', () => { this.keyboardFocus = false; }, true);

        // Clipboard, and files dragged onto the page
        document.addEventListener('copy', (e) => this.handleCopy(e));
        document.addEventListener('cut', (e) => this.handleCopy(e));
        document.addEventListener('paste', (e) => this.handlePaste(e));
        document.addEventListener('dragover', (e) => {
            if (e.dataTransfer.types.includes('Files')) e.preventDefault();   // allows the drop
        });
        document.addEventListener('drop', (e) => this.handleDrop(e));

        // Color and stroke controls in main toolbar: "input" gives a live preview while the
        // picker is open, "change" writes a single undo step when the user is done.
        const strokeColor = document.getElementById('strokeColor');
        const fillColor = document.getElementById('fillColor');
        const strokeWidth = document.getElementById('strokeWidth');

        strokeColor.addEventListener('input', () => this.applyStyleToSelection('strokeColor', strokeColor.value));
        // Picking a colour means a fill is wanted again
        fillColor.addEventListener('input', () => {
            this.setNoFill(false);
            this.applyStyleToSelection('fillColor', fillColor.value);
        });
        strokeWidth.addEventListener('input', () => this.applyStyleToSelection('strokeWidth', parseInt(strokeWidth.value, 10)));
        for (const control of [strokeColor, fillColor, strokeWidth]) {
            control.addEventListener('change', () => this.saveStyle());
        }
        document.getElementById('noFillBtn').addEventListener('click', () => {
            this.setNoFill(!this.noFill);
            this.applyStyleToSelection('fillColor', this.currentFill());
            this.saveState();
        });
        document.getElementById('straightBtn').addEventListener('click', () => {
            this.setStraightConnector(!this.straightConnector);
            for (const line of this.selection.filter(element => element.connector)) {
                if (this.straightConnector) delete line.elbow;
                else line.elbow = true;
                this.routeLine(line);
                this.invalidateDrawable(line);
            }
            this.persistSession();
            this.saveState();
            this.scheduleRedraw();
        });
        for (const [property, buttonId] of Object.entries(STYLE_TOGGLES)) {
            document.getElementById(buttonId).addEventListener('click', () => {
                this.setStyleToggle(property, !this[property]);
                // Changing a finished shape says nothing about the next one
                if (property === 'dashed' && (this.currentTool !== 'select' || !this.selection.length)) this.dashedNext = this.dashed;
                this.applyStyleToSelection(property, this[property]);
                this.saveState();
            });
        }

        // Action buttons
        document.getElementById('forwardBtn').addEventListener('click', () => this.changeZOrder(1));
        document.getElementById('backwardBtn').addEventListener('click', () => this.changeZOrder(-1));
        document.getElementById('undoBtn').addEventListener('click', () => this.undo());
        document.getElementById('redoBtn').addEventListener('click', () => this.redo());
        document.getElementById('clearBtn').addEventListener('click', () => this.requestClear());
        document.getElementById('resetViewBtn').addEventListener('click', () => this.getContentBounds() ? this.fitToContent() : this.resetView());
        this.zoomBtn.addEventListener('click', () => this.zoomTo(MAX_ZOOM));
        document.getElementById('zoomOutBtn').addEventListener('click', () => this.zoomStep(-1));
        document.getElementById('zoomInBtn').addEventListener('click', () => this.zoomStep(1));
        document.getElementById('exportBtn').addEventListener('click', () => this.openModal('exportModal'));

        // Theme toggle button
        document.getElementById('themeToggleBtn').addEventListener('click', () => this.toggleTheme());

        // Scoped to the export dialog on purpose: the clear confirmation reuses the same button
        // style, and selecting by class alone made its Cancel/Clear buttons start an export too.
        document.querySelectorAll('#exportModal .export-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const format = e.currentTarget.dataset.format;
                this.closeModal('exportModal');
                this.exportDrawing(format);
            });
        });

        document.getElementById('exportScale').addEventListener('change', () => this.persistSession());

        document.getElementById('infoBtn').addEventListener('click', () => this.openModal('infoModal'));

        // Import / image: the trigger buttons are wired here instead of inline handlers, and
        // each file input is cleared as soon as a file is picked, so the same file works twice.
        document.getElementById('importTriggerBtn').addEventListener('click', () => document.getElementById('importBtn').click());
        document.getElementById('imageTriggerBtn').addEventListener('click', () => document.getElementById('imageInput').click());
        document.getElementById('importBtn').addEventListener('change', (e) => this.importDrawing(e));
        document.getElementById('imageInput').addEventListener('change', (e) => this.addImage(e));

        // Text editing overlay: keys here belong to the label, not to the canvas shortcuts
        this.textInput.addEventListener('keydown', (e) => {
            e.stopPropagation();
            // Here Enter and Escape belong to the input method (Chinese, Japanese...)
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.finishTextEdit();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                this.cancelTextEdit();
            }
        });
        this.textInput.addEventListener('input', () => this.syncTextEditOverlay());
        this.textInput.addEventListener('blur', () => {
            // A blur can be delivered one task late; if a new label is open and focused by
            // then, this stale event must not close the label the user is typing.
            if (this.editingElement && document.activeElement !== this.textInput) this.finishTextEdit();
        });

        // A lost window focus can swallow the keyup of Space/Ctrl and leave the app stuck in
        // pan mode - every later click would move the canvas instead of drawing a shape.
        window.addEventListener('blur', () => this.releaseAllKeys());
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                this.releaseAllKeys();
                if (this.persistTimer) this.writeSession();   // the next tab must see the latest state
            } else {
                this.syncFromStorage();
            }
        });

        // Every tab shares one autosave: take over what another tab saved instead of overwriting it
        window.addEventListener('storage', (e) => {
            if (e.key === STORAGE_KEYS.session) this.syncFromStorage();
        });
        window.addEventListener('focus', () => this.syncFromStorage());

        // Modal close buttons and click-outside
        ['exportModal', 'clearModal', 'infoModal'].forEach((id) => {
            const modal = document.getElementById(id);
            modal.querySelector('.close-btn').addEventListener('click', () => this.closeModal(id));
            modal.addEventListener('click', (e) => {
                if (e.target === modal) this.closeModal(id);
            });
        });

        // Clear confirmation: the destructive choice is only taken from the dialog, and it is
        // deliberately not the control the dialog opens with focus on.
        document.getElementById('confirmClearBtn').addEventListener('click', () => {
            this.closeModal('clearModal');
            this.clear();
        });
        document.getElementById('cancelClearBtn').addEventListener('click', () => this.closeModal('clearModal'));

        // Do not lose a drawing because the tab was closed with a pending autosave or an open label.
        // Phones do not send beforeunload.
        const saveEverything = () => {
            this.finishTextEdit();
            this.saveStyle();
            if (this.persistTimer) this.writeSession();
        };
        window.addEventListener('pagehide', saveEverything);
        window.addEventListener('beforeunload', (e) => {
            saveEverything();
            // What the autosave could not take would be gone: the browser asks before it closes the page
            if (this.autosaveBroken && this.elements.length) {
                e.preventDefault();
                e.returnValue = '';     // the same for older browsers
            }
        });
    },

    setTool(tool) {
        this.finishTextEdit();          // a pending label is committed, not silently lost
        this.marquee = null;
        this.currentTool = tool;
        this.hoverTarget = null;
        document.querySelectorAll('.tool-btn').forEach(b => {
            const active = b.dataset.tool === tool;
            b.classList.toggle('active', active);
            b.setAttribute('aria-pressed', String(active));
        });
        this.showShapeOnButton(tool);
        this.toggleShapesPanel(false);
        // One head and right angles, unless something else is asked for while the tool is on. A line that
        // was selected before must not decide how the next one looks.
        if (tool !== 'select') {
            this.setStyleToggle('bothEnds', false);
            this.setStraightConnector(false);
        }
        if (tool !== 'select') this.selectElement(null);
        else this.updateToolbarsOnSelection();
        this.canvas.style.cursor = this.cursorForTool();
        this.scheduleRedraw();
    },

    // The button of the panel takes over the picture of the shape that was picked in it
    showShapeOnButton(tool) {
        const button = document.getElementById('shapesBtn');
        const picked = document.querySelector(`#shapesPanel [data-tool="${tool}"]`);
        button.classList.toggle('active', Boolean(picked));
        if (picked) button.replaceChildren(picked.querySelector('svg').cloneNode(true));
        button.title = picked ? `More shapes - now: ${picked.title}` : 'More shapes';
    },

    toggleShapesPanel(open) {
        const panel = document.getElementById('shapesPanel');
        const button = document.getElementById('shapesBtn');
        if (panel.hidden === !open) return;
        // Hiding the focused control would send a keyboard user back to the top of the page
        if (!open && this.keyboardFocus && panel.contains(document.activeElement)) button.focus();
        panel.hidden = !open;
        button.setAttribute('aria-expanded', String(open));
    },

    selectElement(element) {
        this.selectElements(element ? [element] : []);
    },

    // Resizing, text editing and the handles only make sense for one shape, so they work with
    // selectedElement; everything that can apply to several shapes goes through selection.
    selectElements(elements) {
        this.selection = elements;
        this.selectedElement = elements.length === 1 ? elements[0] : null;
        this.updateToolbarsOnSelection();
    },

    selectAll() {
        this.setTool('select');
        this.selectElements([...this.elements]);
        this.scheduleRedraw();
    },

    setNoFill(noFill) {
        this.noFill = noFill;
        document.getElementById('noFillBtn').setAttribute('aria-pressed', String(noFill));
    },

    setStraightConnector(straight) {
        this.straightConnector = straight;
        document.getElementById('straightBtn').setAttribute('aria-pressed', String(straight));
    },

    setStyleToggle(property, on) {
        this[property] = on;
        document.getElementById(STYLE_TOGGLES[property]).setAttribute('aria-pressed', String(on));
    },

    // The fill for the next shape; the picker keeps its colour while "No fill" is on
    currentFill() {
        return this.noFill ? 'transparent' : document.getElementById('fillColor').value;
    },

    // Style edits from the toolbar apply to the selection; with nothing selected the values
    // are simply the defaults for the next shape (handled in createElement()).
    applyStyleToSelection(property, value) {
        const targets = this.selection.filter(element => this.styleApplies(property, element));
        if (!targets.length) {
            this.persistSession();      // remember the style chosen for the next shape
            return;
        }
        for (const element of targets) {
            element[property] = value;
            this.invalidateDrawable(element);
        }
        this.unsavedStyle = property;
        this.syncTextEditOverlay();     // live colour for the open editor
        this.scheduleRedraw();
    },

    // Makes an undo step of a colour or width that was changed live. A click on the canvas closes the
    // colour picker of Chrome, but the picker only reports that after the click has already selected or
    // started something else - so a press on the canvas calls this too, before it does anything.
    saveStyle() {
        if (this.unsavedStyle) this.saveState(this.unsavedStyle);
    },

    // Pictures have no stroke, the width slider has no effect on a text label, and only closed
    // shapes have a fill
    styleApplies(property, element) {
        if (element.type === 'image') return false;
        if (property === 'strokeWidth' || property === 'dashed') return element.type !== 'text';
        if (property === 'bothEnds') return element.type === 'arrow';
        if (property === 'fillColor') return FILLABLE_TYPES.includes(element.type);
        return true;
    },

    updateToolbarsOnSelection() {
        const strokeColorInput = document.getElementById('strokeColor');
        const fillColorInput = document.getElementById('fillColor');
        const strokeWidthInput = document.getElementById('strokeWidth');
        const noFillButton = document.getElementById('noFillBtn');
        const empty = !this.selection.length;
        document.getElementById('forwardBtn').disabled = empty;
        document.getElementById('backwardBtn').disabled = empty;

        // With several shapes selected each control shows the first one it applies to. With nothing
        // selected everything is enabled and sets the style of the next shape.
        const filled = this.selection.find(element => this.styleApplies('fillColor', element));
        const colored = this.selection.find(element => this.styleApplies('strokeColor', element));
        const stroked = this.selection.find(element => this.styleApplies('strokeWidth', element));
        fillColorInput.disabled = noFillButton.disabled = !empty && !filled;
        // A connector has no fill, so its own button stands in the place of "No fill"
        const connector = !filled && this.selection.find(element => element.connector);
        const forConnector = empty ? this.currentTool === 'connector' : Boolean(connector);
        noFillButton.hidden = forConnector;
        document.getElementById('straightBtn').hidden = !forConnector;
        if (connector) this.setStraightConnector(!connector.elbow);
        strokeWidthInput.disabled = !empty && !stroked;
        strokeColorInput.disabled = !empty && !colored;

        for (const property of Object.keys(STYLE_TOGGLES)) {
            const styled = this.selection.find(element => this.styleApplies(property, element));
            // Two heads are only offered for a selected arrow or while its tool is on
            const offered = property === 'dashed' || ['arrow', 'connector'].includes(this.currentTool);
            document.getElementById(STYLE_TOGGLES[property]).disabled = empty ? !offered : !styled;
            if (styled) this.setStyleToggle(property, styled[property] === true);
        }
        if (empty) this.setStyleToggle('dashed', this.dashedNext);

        if (colored) {
            // A picked colour is shown as it was picked, even where the dark canvas paints it lighter
            const stroke = colored.strokeColor || '#000000';
            strokeColorInput.value = this.isDefaultStroke(stroke) ? this.themedStroke(stroke) : stroke;
        }
        if (stroked) strokeWidthInput.value = stroked.strokeWidth || 1;
        if (filled) {
            // A colour picker cannot show "transparent" (it would turn black): the button does
            const fill = filled.fillColor || '#ffffff';
            this.setNoFill(fill === 'transparent');
            if (!this.noFill) fillColorInput.value = fill;
        }
    },

    getWorldPos(e) {
        const rect = this.canvas.getBoundingClientRect();
        const x = (e.clientX - rect.left - this.offsetX) / this.zoomLevel;
        const y = (e.clientY - rect.top - this.offsetY) / this.zoomLevel;
        return { x, y };
    },

    cursorForTool() {
        if (this.isPanning) return 'grabbing';
        if (this.keys['Space']) return 'grab';
        switch (this.currentTool) {
            case 'select': return 'default';
            case 'eraser': return 'cell';
            case 'text': return 'text';
            default: return 'crosshair';
        }
    },

    // Feedback for the resize handles of the current selection
    updateHoverCursor(e) {
        const pos = this.getWorldPos(e);
        if (this.keys['Space'] || (this.currentTool !== 'select' && (e.shiftKey || !this.grabsDrawnShape(pos)))) {
            this.canvas.style.cursor = this.cursorForTool();
            return;
        }
        const handle = this.getHandleAt(pos.x, pos.y, this.selectedElement);
        this.canvas.style.cursor = handle ? HANDLE_CURSORS[handle] : (this.getElementAt(pos.x, pos.y) ? 'move' : 'default');
    },

    isTextEntryTarget(target) {
        if (!target) return false;
        const tag = target.tagName;
        // Sliders, colour pickers and checkboxes take no typing: treating them as text fields left
        // every shortcut dead after the stroke width or a colour was changed.
        if (tag === 'INPUT') return !['range', 'color', 'checkbox', 'file'].includes(target.type);
        return tag === 'TEXTAREA' || target.isContentEditable === true;
    },

    handleKeyDown(e) {
        // While the pointer is inside a form field (or a label is being typed) the field owns
        // the keyboard - only Escape is intercepted.
        if (this.isTextEntryTarget(e.target)) {
            if (e.key === 'Escape' && this.editingElement) this.cancelTextEdit();
            return;
        }

        if (e.key === 'Tab') this.keyboardFocus = true;
        // Space presses the control that was reached with Tab. After a mouse click the focus also
        // stays on the button, but there Space has to keep panning the canvas.
        if (e.code === 'Space' && this.keyboardFocus && !this.getOpenModalId() &&
            e.target.matches('button, input[type="color"]')) return;

        this.keys[e.code] = true;

        if (e.key === 'Escape') {
            const openModalId = this.getOpenModalId();
            if (openModalId) this.closeModal(openModalId);
            else if (!document.getElementById('shapesPanel').hidden) this.toggleShapesPanel(false);
            else if (this.isDrawing) this.cancelGesture();
            else if (this.editingElement) this.cancelTextEdit();
            else if (this.selection.length) this.selectElement(null);
            else return;
            this.scheduleRedraw();
            return;
        }

        const openModalId = this.getOpenModalId();
        if (openModalId) {
            // The dialog owns the keyboard until it is closed; Tab must stay inside it,
            // otherwise aria-modal would be a promise the markup does not keep.
            if (e.key === 'Tab') this.trapFocus(e, document.getElementById(openModalId));
            return;
        }

        // Also while it repeats during a pan: the button that was clicked last still has the focus and
        // would be pressed by it - an undo nobody asked for.
        if (e.code === 'Space') {
            e.preventDefault();
            this.canvas.style.cursor = this.cursorForTool();
            return;
        }

        // Undo, delete or paste in the middle of a drag would pull the shapes from under it
        if (this.isDrawing) return;

        // The letter that was typed counts, not the place of the key: Z and Y are swapped on a German
        // keyboard, and on a Turkish F one nearly every letter is elsewhere. Only where the letters are
        // not Latin (Greek, Russian...) the place says which one is meant.
        const modifier = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();
        const letter = /\p{Script=Latin}/u.test(key) ? key : e.code.replace('Key', '').toLowerCase();

        // On many layouts (Turkish Q among them) the brackets are typed with AltGr
        if ((modifier || e.getModifierState('AltGraph')) && (e.key === ']' || e.key === '[')) {
            e.preventDefault();
            this.changeZOrder(e.key === ']' ? 1 : -1);
            return;
        }

        if (modifier && (e.code === 'Digit0' || e.code === 'Numpad0')) {
            e.preventDefault();
            this.resetView();
            return;
        }

        if (modifier) {
            switch (letter) {
                case 'z':
                    e.preventDefault();
                    if (e.shiftKey) this.redo(); else this.undo();
                    break;
                case 'y':
                    e.preventDefault();
                    this.redo();
                    break;
                case 'a':
                    e.preventDefault();
                    this.selectAll();
                    break;
                // Ctrl+C, X and V arrive as clipboard events, see handleCopy() and handlePaste()
                case 'd':
                    if (!this.selection.length) return;
                    e.preventDefault();
                    this.duplicateSelected();
                    break;
            }
            return;
        }

        if (e.shiftKey && e.code === 'Digit1') {
            e.preventDefault();
            this.fitToContent();
            return;
        }

        // The same on every keyboard layout; a focused slider uses these keys itself
        if ((e.code === 'PageUp' || e.code === 'PageDown') && e.target.type !== 'range') {
            e.preventDefault();
            this.changeZOrder(e.code === 'PageUp' ? 1 : -1);
            return;
        }

        // A focused slider uses the arrow keys itself, and Alt with them goes back in the browser
        if (ARROW_KEYS[e.key] && !e.altKey && e.target.type !== 'range') {
            if (!this.selection.length) return;
            e.preventDefault();
            const step = (e.shiftKey ? NUDGE_STEP_LARGE : NUDGE_STEP) / this.zoomLevel;
            this.nudgeSelection(ARROW_KEYS[e.key][0] * step, ARROW_KEYS[e.key][1] * step);
            return;
        }

        if (e.code === 'Delete' || e.code === 'Backspace') {
            if (this.selection.length) {
                e.preventDefault();         // Backspace would otherwise navigate back
                this.deleteSelection();
            }
            return;
        }

        if (!e.altKey && TOOL_SHORTCUTS[letter]) this.setTool(TOOL_SHORTCUTS[letter]);
    },

    handleKeyUp(e) {
        this.keys[e.code] = false;
        if (e.code === 'Space' && !this.isPanning) this.canvas.style.cursor = this.cursorForTool();
    },

    // Forget held keys (and any pan started with them) when the window loses focus
    releaseAllKeys() {
        this.keys = {};
        this.touches.clear();
        this.pinch = null;
        if (this.isPanning) {
            this.isPanning = false;
            this.canvas.style.cursor = this.cursorForTool();
        }
        // A drag interrupted by the window losing focus keeps the shape drawn so far instead of
        // leaving the gesture stuck halfway.
        if (this.isDrawing) this.handlePointerUp({ pointerId: this.gesturePointerId });
        this.gesturePointerId = null;
    },

    /* Only the pointer that started a gesture may continue it, so a second finger on a touchscreen
       cannot corrupt the shape in progress. */
    acceptsPointer(e) {
        return this.gesturePointerId === null || e.pointerId === this.gesturePointerId;
    },

    openModal(id, focusSelector = '.close-btn') {
        const modal = document.getElementById(id);
        if (modal.hidden) {
            this.lastFocusedElement = document.activeElement;
            modal.hidden = false;
            const target = modal.querySelector(focusSelector) || modal.querySelector('.close-btn');
            target.focus();
        }
    },

    closeModal(id) {
        const modal = document.getElementById(id);
        modal.hidden = true;
        if (this.lastFocusedElement && document.contains(this.lastFocusedElement)) {
            this.lastFocusedElement.focus();
        }
    },

    getOpenModalId() {
        const open = [...document.querySelectorAll('.modal')].find(m => !m.hidden);
        return open ? open.id : null;
    },

    // Cycle Tab / Shift+Tab through the controls of an open dialog
    trapFocus(event, modal) {
        const focusable = [...modal.querySelectorAll('button, input, select, [href]')]
            .filter(element => !element.disabled && element.getClientRects().length > 0);
        if (!focusable.length) return;

        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;

        if (!modal.contains(active)) {
            event.preventDefault();
            first.focus();
        } else if (event.shiftKey && active === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
        }
    },

    // Short, self-dismissing notice instead of a blocking alert()
    toast(message, type = 'info') {
        if (!this.toastStack) return;
        const existing = [...this.toastStack.children].find(node => node.dataset.message === message);
        if (existing) existing.remove();

        const note = document.createElement('div');
        note.className = type === 'error' ? 'toast error' : 'toast';
        note.dataset.message = message;
        note.textContent = message;
        this.toastStack.appendChild(note);
        setTimeout(() => note.remove(), type === 'error' ? 6000 : 3200);
    },

    uid() {
        return (window.crypto && crypto.randomUUID)
            ? crypto.randomUUID()
            : `el-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    },

    // Pointer capture keeps a drag alive when the cursor leaves the canvas. A pointer that is
    // no longer active cannot be captured, which must not break the interaction.
    capturePointer(e) {
        try {
            this.canvas.setPointerCapture(e.pointerId);
        } catch (error) {
            // ignored: synthetic or already-released pointer
        }
    },

    releasePointer(e) {
        try {
            if (e && this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
        } catch (error) {
            // ignored: nothing was captured
        }
    }
});
