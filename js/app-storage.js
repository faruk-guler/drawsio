/* Drawsio v6.1 - autosave to localStorage, project validation, theme persistence
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
Object.assign(DrawingApp.prototype, {
    // Moves a drawing saved under the app's former name to the current one
    migrateStorage() {
        for (const name of Object.keys(STORAGE_KEYS)) {
            try {
                const value = localStorage.getItem(OLD_STORAGE_KEYS[name]);
                if (value === null || localStorage.getItem(STORAGE_KEYS[name]) !== null) continue;
                // Removed first: a large drawing would not fit into the storage twice
                localStorage.removeItem(OLD_STORAGE_KEYS[name]);
                try {
                    localStorage.setItem(STORAGE_KEYS[name], value);
                } catch (error) {
                    localStorage.setItem(OLD_STORAGE_KEYS[name], value);
                }
            } catch (error) {
                return;                 // storage blocked: nothing to move
            }
        }
    },

    // Autosave -----------------------------------------------------------
    persistSession() {
        if (this.persistTimer) clearTimeout(this.persistTimer);
        this.persistTimer = setTimeout(() => this.writeSession(), 600);
    },

    writeSession() {
        if (this.persistTimer) {
            clearTimeout(this.persistTimer);
            this.persistTimer = null;
        }
        try {
            const payload = {
                version: APP_VERSION,
                elements: this.elements,
                view: { offsetX: this.offsetX, offsetY: this.offsetY, zoomLevel: this.zoomLevel },
                style: {
                    strokeColor: document.getElementById('strokeColor').value,
                    fillColor: document.getElementById('fillColor').value,
                    noFill: this.noFill,
                    dashed: this.dashedNext,
                    exportScale: document.getElementById('exportScale').value,
                    strokeWidth: document.getElementById('strokeWidth').value
                }
            };
            const raw = JSON.stringify(payload);
            try {
                localStorage.setItem(STORAGE_KEYS.session, raw);
            } catch (error) {
                // The current drawing needs the space more than an unreadable old one
                if (localStorage.getItem(DAMAGED_SESSION_KEY) === null) throw error;
                localStorage.removeItem(DAMAGED_SESSION_KEY);
                localStorage.setItem(STORAGE_KEYS.session, raw);
            }
            this.lastSessionRaw = raw;
            this.autosaveBroken = false;
        } catch (error) {
            // Embedded images can push the drawing past the storage quota; say it once, not
            // on every following edit.
            if (!this.autosaveBroken) {
                this.autosaveBroken = true;
                const full = /quota/i.test(error.name);
                this.toast(`Autosave is ${full ? 'full' : 'blocked by the browser'} - export the drawing to keep it.`, 'error');
            }
        }
    },

    restoreSession() {
        let raw = null;
        try {
            raw = localStorage.getItem(STORAGE_KEYS.session);
        } catch (error) {
            return;                     // storage blocked (e.g. some private modes)
        }
        if (!raw) return;
        this.lastSessionRaw = raw;

        let damaged = true;
        try {
            const saved = JSON.parse(raw);
            if (saved && Array.isArray(saved.elements)) {
                const restored = this.sanitizeElements(saved.elements);
                if (restored.length) this.elements = restored;
                damaged = restored.length < saved.elements.length;
            }
            if (saved && saved.view) {
                this.offsetX = this.toNumber(saved.view.offsetX, this.offsetX);
                this.offsetY = this.toNumber(saved.view.offsetY, this.offsetY);
                this.zoomLevel = Math.max(MIN_ZOOM, this.toNumber(saved.view.zoomLevel, this.zoomLevel));
                // Earlier versions could zoom in further
                if (this.zoomLevel > MAX_ZOOM) this.zoomTo(MAX_ZOOM);
            }
            if (saved && saved.style) {
                const opposite = this.isDarkMode ? THEME_DEFAULTS.light : THEME_DEFAULTS.dark;
                const current = this.isDarkMode ? THEME_DEFAULTS.dark : THEME_DEFAULTS.light;
                let strokeColor = saved.style.strokeColor;
                // A stroke that is still the *other* theme's default was never chosen on purpose,
                // and on this canvas it would be invisible - use this theme's default instead.
                if (strokeColor && strokeColor.toLowerCase() === opposite.stroke) strokeColor = current.stroke;
                if (strokeColor) document.getElementById('strokeColor').value = strokeColor;
                if (saved.style.fillColor) document.getElementById('fillColor').value = saved.style.fillColor;
                this.setNoFill(saved.style.noFill === true);
                for (const property of Object.keys(STYLE_TOGGLES)) {
                    this.setStyleToggle(property, saved.style[property] === true);
                }
                this.dashedNext = this.dashed;
                if (['1', '2', '3'].includes(saved.style.exportScale)) {
                    document.getElementById('exportScale').value = saved.style.exportScale;
                }
                if (saved.style.strokeWidth) document.getElementById('strokeWidth').value = saved.style.strokeWidth;
            }
        } catch (error) {
            console.warn('The saved drawing could not be restored.', error);
        }
        if (damaged) this.keepDamagedSession(raw);
    },

    // The next autosave would overwrite what could not be read, so it is put aside first
    keepDamagedSession(raw) {
        const lost = this.elements.length ? 'Some shapes of the saved drawing' : 'The saved drawing';
        try {
            // Removed first: a large drawing would not fit into the storage twice
            localStorage.removeItem(STORAGE_KEYS.session);
            localStorage.setItem(DAMAGED_SESSION_KEY, raw);
            this.toast(`${lost} could not be read. The old data is kept in this browser's storage as "${DAMAGED_SESSION_KEY}".`, 'error');
        } catch (error) {
            this.toast(`${lost} could not be read.`, 'error');
        }
    },

    // Another tab saved the drawing: adopt its shapes, keep this tab's own view and colours. It is
    // recorded as an undo step, so nothing that was on this canvas is lost for good.
    syncFromStorage() {
        // With a full autosave this tab holds work that exists nowhere else - leave it alone
        if (this.autosaveBroken) return;
        let incoming;
        try {
            const raw = localStorage.getItem(STORAGE_KEYS.session);
            if (!raw || raw === this.lastSessionRaw) return;
            this.lastSessionRaw = raw;
            const saved = JSON.parse(raw);
            if (!saved || !Array.isArray(saved.elements)) return;
            incoming = this.sanitizeElements(saved.elements);
        } catch (error) {
            return;                     // storage blocked or unreadable: keep what is on screen
        }
        // Usually only the other tab's view changed
        const own = this.sanitizeElements(JSON.parse(JSON.stringify(this.elements)));
        if (JSON.stringify(own) === JSON.stringify(incoming)) return;

        if (this.isDrawing) this.handlePointerUp({ pointerId: this.gesturePointerId });
        const selectedIds = this.selection.map(element => element.id);
        this.elements = incoming;
        if (this.editingElement) {
            // A label being typed stays open; if the other tab removed it, saving adds it again
            const current = incoming.find(element => element.id === this.editingElement.id);
            if (current) this.editingElement = current;
            this.editIsNew = !current;
            this.selectElement(this.editingElement);
        } else {
            this.selectElements(incoming.filter(element => selectedIds.includes(element.id)));
        }
        this.saveState();
        clearTimeout(this.persistTimer);    // these shapes were just read from the autosave
        this.persistTimer = null;
        this.scheduleRedraw();
    },

    // Shared by import and autosave restore: repeated ids would confuse deletion, the eraser
    // and the drawable cache, so a collision gets a fresh id.
    sanitizeElements(list) {
        const seen = new Set();
        const elements = [];
        for (const raw of list) {
            const element = this.sanitizeElement(raw);
            if (!element) continue;
            if (seen.has(element.id)) element.id = this.uid();
            seen.add(element.id);
            elements.push(element);
        }
        return elements;
    },

    // Guards Import and autosave against hand-edited or truncated project files
    sanitizeElement(raw) {
        if (!raw || typeof raw !== 'object' || !VALID_TYPES.includes(raw.type)) return null;
        const color = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(value) ? value : fallback);
        // A fill is allowed to stay transparent: roughOptionsFor() deliberately leaves the fill
        // unset for it, and projects saved by older builds spell the same thing "none".
        const fill = (value) => {
            if (typeof value !== 'string') return '#ffffff';
            const v = value.trim().toLowerCase();
            if (v === '' || v === 'transparent' || v === 'none') return 'transparent';
            return /^#[0-9a-f]{6}$/.test(v) ? v : '#ffffff';
        };
        const coordinate = (value) => Math.max(-MAX_COORDINATE, Math.min(MAX_COORDINATE, this.toNumber(value, 0)));
        const element = {
            id: (typeof raw.id === 'string' && raw.id) || (typeof raw.id === 'number' && String(raw.id)) || this.uid(),
            type: raw.type,
            x: coordinate(raw.x),
            y: coordinate(raw.y),
            width: coordinate(raw.width),
            height: coordinate(raw.height),
            strokeColor: color(raw.strokeColor, '#000000'),
            fillColor: fill(raw.fillColor),
            strokeWidth: Math.max(1, Math.min(50, this.toNumber(raw.strokeWidth, 2)))
        };
        for (const property of Object.keys(STYLE_TOGGLES)) {
            if (raw[property] === true && this.styleApplies(property, element)) element[property] = true;
        }
        if (raw.roughness !== undefined) {
            element.roughness = Math.max(0, Math.min(4, this.toNumber(raw.roughness, 1)));
        }
        const scale = Math.max(1, Math.min(MAX_SCALE, this.toNumber(raw.scale, 1)));
        if (scale !== 1) element.scale = scale;
        if (element.type === 'pen') {
            element.path = Array.isArray(raw.path)
                ? raw.path.filter(point => point && isFinite(point.x) && isFinite(point.y)).map(point => ({ x: coordinate(point.x), y: coordinate(point.y) }))
                : [];
            // A single point cannot be hit-tested or erased, so it is not a usable stroke
            if (element.path.length < 2) return null;
        }
        if (raw.elbow === true && this.isLinear(element)) {
            element.elbow = true;
            element.bend = coordinate(raw.bend);
            if (raw.vertical === true) element.vertical = true;
            if (raw.bendRatio > 0 && raw.bendRatio < 1) element.bendRatio = Number(raw.bendRatio);
        }
        if (this.isLinear(element)) {
            for (const [property, side] of [['startId', raw.startSide], ['endId', raw.endSide]]) {
                if (!['string', 'number'].includes(typeof raw[property])) continue;
                this.setConnection(element, property, String(raw[property]), CONNECTION_SIDES.includes(side) ? side : undefined);
            }
            // Before v4.6 any line could be connected or angled
            if (raw.connector === true || element.elbow || element.startId || element.endId) element.connector = true;
        }
        if (element.type === 'arrow' && raw.arrowheadSize !== undefined) {
            // only an explicit size is stored; otherwise the head follows the line thickness
            element.arrowheadSize = Math.max(1, this.toNumber(raw.arrowheadSize, LEGACY_ARROW_HEAD));
        }
        if (this.holdsText(element) && typeof raw.text === 'string' && raw.text.trim()) {
            element.text = this.cleanText(raw.text);
        }
        if (element.type === 'text') {
            element.text = typeof raw.text === 'string' ? this.cleanText(raw.text) : '';
            element.fontSize = Math.max(TEXT_MIN_FONT, Math.min(TEXT_MAX_FONT, this.toNumber(raw.fontSize, TEXT_DEFAULT_SIZE)));
            // Re-measured: the stored box depends on the fonts available in this browser
            this.measureTextElement(element);
        }
        if (element.type === 'image') {
            // Only embedded pictures: a web address would be fetched on opening the file, and a
            // foreign picture on the canvas blocks every PNG, JPG and PDF export
            if (typeof raw.src !== 'string' || !/^data:image\//i.test(raw.src)) return null;
            element.src = raw.src;
        }
        return element;
    },

    toNumber(value, fallback) {
        const number = Number(value);
        return isFinite(number) ? number : fallback;
    },

    // Theme toggle
    loadTheme() {
        let saved = null;
        try {
            saved = localStorage.getItem(STORAGE_KEYS.theme);
        } catch (error) {
            saved = null;
        }
        this.applyTheme(saved === 'dark');
    },

    toggleTheme() {
        const strokeInput = document.getElementById('strokeColor');
        const from = this.isDarkMode ? THEME_DEFAULTS.dark : THEME_DEFAULTS.light;
        const to = this.isDarkMode ? THEME_DEFAULTS.light : THEME_DEFAULTS.dark;
        // Only replace the pen colour while it is still the default of the previous theme:
        // black strokes are invisible on the dark canvas, but a custom colour must survive.
        if (strokeInput.value.toLowerCase() === from.stroke) strokeInput.value = to.stroke;
        this.applyTheme(!this.isDarkMode);
    },

    applyTheme(dark) {
        this.isDarkMode = dark;
        document.body.classList.toggle('dark-mode', dark);
        try {
            localStorage.setItem(STORAGE_KEYS.theme, dark ? 'dark' : 'light');
        } catch (error) {
            // Storage unavailable: the theme simply resets on the next visit
        }
        this.updateThemeIcon();
        this.syncTextEditOverlay();
        this.scheduleRedraw();
        this.persistSession();
    },

    updateThemeIcon() {
        this.themeToggleBtn.innerHTML = this.isDarkMode ? this.moonIconSVG : this.sunIconSVG;
        this.themeToggleBtn.setAttribute('aria-label', this.isDarkMode ? 'Switch to light theme' : 'Switch to dark theme');
    }
});
