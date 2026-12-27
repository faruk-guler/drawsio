/* Drawsio v6.1 - PNG / JPG / SVG / PDF / JSON export, project import, image placement
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
Object.assign(DrawingApp.prototype, {
    // Export and Import
    exportDrawing(format) {
        // A format that is not one of the five choices would otherwise surface as a crash
        // message ("reading 'toUpperCase'") instead of something a user can act on.
        if (!EXPORT_FORMATS.includes(format)) {
            this.toast('Unknown export format.', 'error');
            return;
        }
        if (!this.elements.length) {
            this.toast('There is nothing to export yet.');
            return;
        }
        this.finishTextEdit();
        try {
            if (format === 'json') this.exportProject();
            else if (format === 'svg') this.exportSVG();
            else this.exportRaster(format);           // png | jpg | pdf
        } catch (error) {
            console.error('Export failed:', error);
            this.toast(`Export failed: ${error.message}`, 'error');
        }
    },

    // Which part of the world is written to the file: the visible area, or the whole drawing
    // including the shapes that are currently scrolled out of view.
    getExportWorldRect() {
        const bounds = this.getContentBounds(true);
        if (!document.getElementById('exportWholeDrawing').checked || !bounds) {
            return {
                ...this.visibleArea(),
                scale: this.dpr * this.zoomLevel,
                pixelWidth: this.viewWidth,
                pixelHeight: this.viewHeight
            };
        }
        // The size does not depend on the zoom of this moment, only on the one it was drawn at
        const drawn = this.drawnScale();
        const width = bounds.width + EXPORT_PADDING * drawn * 2;
        const height = bounds.height + EXPORT_PADDING * drawn * 2;
        return {
            x: bounds.x - EXPORT_PADDING * drawn,
            y: bounds.y - EXPORT_PADDING * drawn,
            width,
            height,
            scale: this.dpr / drawn,
            pixelWidth: width / drawn,
            pixelHeight: height / drawn
        };
    },

    // On a zoomed out canvas everything is drawn enlarged (see newScale()): three boxes can be 50,000
    // units wide there. The file gets the size at which the finest part looks as it did when it was
    // drawn. A text or picture without a scale does not tell that size, it can be meant to be large.
    drawnScale() {
        let finest = Infinity;
        let known = false;
        for (const element of this.elements) {
            if (element.scale) {
                finest = Math.min(finest, element.scale);
                known = true;
            } else if (element.type === 'text') {
                finest = Math.min(finest, element.fontSize / TEXT_NEW_LABEL_SIZE);
            } else if (element.type === 'image') {
                finest = Math.min(finest, element.width / IMAGE_NEW_WIDTH);
            } else {
                finest = 1;
            }
        }
        return known ? Math.max(1, finest) : 1;
    },

    canvasBackground() {
        const configured = getComputedStyle(document.body).getPropertyValue('--canvas-bg').trim();
        return configured || (this.isDarkMode ? THEME_DEFAULTS.dark.canvas : THEME_DEFAULTS.light.canvas);
    },

    exportRaster(format) {
        const rect = this.getExportWorldRect();
        // The chosen resolution adds pixels only; the drawing itself is painted at the same size
        const wanted = rect.scale * (Number(document.getElementById('exportScale').value) || 1);
        let scale = Math.min(
            wanted,
            EXPORT_MAX_SIDE / rect.width,
            EXPORT_MAX_SIDE / rect.height,
            Math.sqrt(EXPORT_MAX_AREA / (rect.width * rect.height))
        );
        const mime = format === 'png' ? 'image/png' : 'image/jpeg';
        let dataUrl;
        let canvas;
        for (;;) {
            canvas = this.paintPicture(rect, scale);
            dataUrl = canvas.toDataURL(mime, 0.92);     // the quality only matters for JPEG
            if (dataUrl.startsWith(`data:${mime}`)) break;
            // Phones already refuse sizes that computers manage: a smaller picture is better than none
            if (canvas.width * canvas.height < EXPORT_MIN_AREA) throw new Error('the drawing is too large for this browser');
            canvas.width = canvas.height = 0;           // frees its memory at once
            scale /= 2;
        }
        if (scale < wanted) {
            this.toast(`Large drawing: scaled down to ${Math.max(1, Math.round(scale / wanted * 100))}%. SVG keeps the full size.`);
        }

        if (format === 'pdf') {

            // A higher resolution makes the picture on the page sharper, not the page bigger
            const pageScale = Math.min(scale, rect.scale);
            this.exportPDF(dataUrl, canvas.width, canvas.height, rect.width * pageScale, rect.height * pageScale);
            return;
        }
        this.download(dataUrl, `drawing.${format}`);
        this.toast(`${format.toUpperCase()} exported.`);
    },

    paintPicture(rect, scale) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(rect.width * scale));
        canvas.height = Math.max(1, Math.round(rect.height * scale));
        const ctx = canvas.getContext('2d');

        // Exports carry the canvas background: strokes are read against it on screen, and
        // JPG/PDF have no transparency, so a black page was produced before.
        ctx.fillStyle = this.canvasBackground();
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.translate(-rect.x, -rect.y);

        const surface = rough.canvas(canvas);
        for (const element of this.elements) this.drawElementTo(element, ctx, surface);
        return canvas;
    },

    // A PDF file with one page that is filled by one picture. JPEG data goes into it as it is.
    exportPDF(dataUrl, pixelWidth, pixelHeight, pageWidth, pageHeight) {
        const fit = Math.min(1, PDF_MAX_SIDE / Math.max(pageWidth, pageHeight)) * PDF_POINTS_PER_PIXEL;
        const width = round(pageWidth * fit);
        const height = round(pageHeight * fit);
        const picture = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), char => char.charCodeAt(0));
        const content = `q ${width} 0 0 ${height} 0 0 cm /Picture Do Q`;

        const parts = [];
        const offsets = [];
        let size = 0;
        const add = (part) => {             // text (plain ASCII only) or bytes
            parts.push(part);
            size += part.length;
        };
        const addObject = (dictionary, stream = null) => {
            offsets.push(size);
            add(`${offsets.length} 0 obj\n${dictionary}\n`);
            if (stream !== null) {
                add('stream\n');
                add(stream);
                add('\nendstream\n');
            }
            add('endobj\n');
        };

        add('%PDF-1.4\n');
        addObject('<< /Type /Catalog /Pages 2 0 R >>');
        addObject('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
        addObject(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /XObject << /Picture 5 0 R >> >> >>`);
        addObject(`<< /Length ${content.length} >>`, content);
        addObject(`<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${picture.length} >>`, picture);
        // The table with the position of every object; each of its lines has to be 20 bytes long
        const table = size;
        add(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
        for (const offset of offsets) add(`${String(offset).padStart(10, '0')} 00000 n \n`);
        add(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);

        const blob = new Blob(parts, { type: 'application/pdf' });
        this.download(URL.createObjectURL(blob), 'drawing.pdf', true);
        this.toast('PDF exported.');
    },
    exportSVG() {
        const rect = this.getExportWorldRect();
        const root = document.createElementNS(SVG_NS, 'svg');
        root.setAttribute('xmlns', SVG_NS);
        root.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
        root.setAttribute('width', Math.round(rect.pixelWidth));
        root.setAttribute('height', Math.round(rect.pixelHeight));
        root.setAttribute('viewBox', `${round(rect.x)} ${round(rect.y)} ${round(rect.width)} ${round(rect.height)}`);

        // The font travels with the file, other computers do not have it
        if (this.elements.some(element => element.text)) {
            const style = document.createElementNS(SVG_NS, 'style');
            style.textContent = `@font-face{font-family:'${HANDWRITING_FAMILY}';src:url(${HANDWRITING_FONT})}`;
            root.appendChild(style);
        }

        const background = document.createElementNS(SVG_NS, 'rect');
        background.setAttribute('x', round(rect.x));
        background.setAttribute('y', round(rect.y));
        background.setAttribute('width', round(rect.width));
        background.setAttribute('height', round(rect.height));
        background.setAttribute('fill', this.canvasBackground());
        root.appendChild(background);

        // Rough.js needs a host element to read ownerDocument from; a detached svg root is
        // enough and the generated groups are collected from the return value.
        const surface = rough.svg(root);
        for (const element of this.elements) {
            const node = this.createSVGNode(element, surface);
            if (node) root.appendChild(node);
        }

        const source = new XMLSerializer().serializeToString(root);
        const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${source}`], { type: 'image/svg+xml;charset=utf-8' });
        this.download(URL.createObjectURL(blob), 'drawing.svg', true);
        this.toast('SVG exported.');
    },

    createSVGNode(element, surface) {
        if (element.type === 'text') return this.createSVGText(element);

        if (element.type === 'image') {
            if (!element.src) return null;
            const bounds = this.getElementBounds(element);
            const image = document.createElementNS(SVG_NS, 'image');
            // A namespaced attribute, not one literally called "xlink:href": strict SVG readers
            // (Inkscape and friends) ignore the latter. The newer plain "href" beside it would only
            // write the whole picture into the file a second time.
            image.setAttributeNS(XLINK_NS, 'xlink:href', element.src);
            image.setAttribute('x', round(bounds.x));
            image.setAttribute('y', round(bounds.y));
            image.setAttribute('width', round(bounds.width));
            image.setAttribute('height', round(bounds.height));
            image.setAttribute('preserveAspectRatio', 'none');
            return image;
        }

        const drawables = this.getCachedDrawables(element);
        if (!drawables.length) return null;
        const anchor = this.drawAnchor(element);
        const group = document.createElementNS(SVG_NS, 'g');
        const scale = element.scale ? ` scale(${element.scale})` : '';
        group.setAttribute('transform', `translate(${round(anchor.x)} ${round(anchor.y)})${scale}`);
        for (const drawable of drawables) {
            for (const set of drawable.sets) {
                const node = surface.draw({ ...drawable, sets: [set] });
                if (set.dash) node.setAttribute('stroke-dasharray', set.dash.join(' '));
                group.appendChild(node);
            }
        }
        if (!element.text) return group;
        const labelled = document.createElementNS(SVG_NS, 'g');
        labelled.append(group, this.createSVGText(element));
        return labelled;
    },

    // Text is real SVG text, so it stays selectable and searchable in the exported file
    createSVGText(element) {
        const { x, y, fontSize, lines, centered } = this.textLayout(element);
        const enlarged = Math.max(1, fontSize / TEXT_LARGE_FONT);
        const text = document.createElementNS(SVG_NS, 'text');
        if (enlarged > 1) text.setAttribute('transform', `scale(${enlarged})`);
        text.setAttribute('x', round(x / enlarged));
        if (centered) text.setAttribute('text-anchor', 'middle');
        text.setAttribute('font-family', FONT_STACK);
        text.setAttribute('font-size', round(fontSize / enlarged));
        text.setAttribute('fill', this.textColor(element));
        text.setAttribute('xml:space', 'preserve');
        lines.forEach((line, index) => {
            const span = document.createElementNS(SVG_NS, 'tspan');
            span.setAttribute('x', round(x / enlarged));
            // Every line gets its own position: a relative step is skipped on an empty line
            span.setAttribute('y', round((y + this.lineBaseline(fontSize) + index * fontSize * TEXT_LINE_HEIGHT) / enlarged));
            span.textContent = line;
            text.appendChild(span);
        });
        return text;
    },

    exportProject() {
        // The plain array stays compatible with projects saved by older versions
        const blob = new Blob([JSON.stringify(this.elements, null, 2)], { type: 'application/json' });
        this.download(URL.createObjectURL(blob), 'drawing.json', true);
        this.toast('Project exported as JSON.');
    },

    download(href, filename, revokeObjectUrl = false) {
        const link = document.createElement('a');
        link.href = href;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        // Late, because an iPhone asks first and only reads the file when the answer is yes
        if (revokeObjectUrl) setTimeout(() => URL.revokeObjectURL(href), 60 * 1000);
    },

    importDrawing(event) {
        const input = event.target;
        const file = input.files && input.files[0];
        input.value = '';                 // let the same file be chosen again right away
        if (file) this.importFile(file);
    },

    // Pictures land where they are dropped, a project replaces the drawing as the import button does.
    // Without this the browser would leave the page and open the file.
    handleDrop(e) {
        const files = [...e.dataTransfer.files];
        if (!files.length) return;            // dragged text belongs to the open label
        e.preventDefault();
        if (this.getOpenModalId()) return;
        const project = files.find(file => /\.json$/i.test(file.name));
        if (project) {
            this.importFile(project);
            return;
        }
        const { x, y } = this.getWorldPos(e);
        files.forEach((file, index) => {
            const beside = index * 20 / this.zoomLevel;     // several pictures do not hide each other
            this.addImageFile(file, { x: x + beside, y: y + beside });
        });
    },

    importFile(file) {
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const parsed = JSON.parse(e.target.result);
                if (!Array.isArray(parsed)) throw new Error('the file does not contain a shape list');
                const imported = this.sanitizeElements(parsed);
                if (!imported.length) throw new Error('no readable shapes in the file');

                this.finishTextEdit();
                const replaced = this.elements.length > 0;
                this.elements = imported;
                this.selectElement(null);
                this.saveState();
                this.fitToContent();      // the project may be laid out for another canvas size
                if (imported.length < parsed.length) {
                    this.toast(`${imported.length} shape(s) imported, ${parsed.length - imported.length} skipped.`, 'error');
                } else {
                    this.toast(replaced ? 'Drawing imported - Undo (Ctrl+Z) brings the previous one back.' : 'Drawing imported.');
                }
            } catch (error) {
                console.error('Import error:', error);
                this.toast(`Import failed: ${error.message}`, 'error');
            }
        };
        reader.onerror = () => this.toast('Import failed: the file could not be read.', 'error');
        reader.readAsText(file);
    },

    // Returns a data URL small enough for the autosave: the original one if it already is
    shrinkImage(image, dataUrl) {
        const width = image.naturalWidth;
        const height = image.naturalHeight;
        if (dataUrl.length <= IMAGE_MAX_CHARS || !width || !height) return dataUrl;

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        let scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(width, height));
        let mime = null;
        for (;;) {
            canvas.width = Math.max(1, Math.round(width * scale));
            canvas.height = Math.max(1, Math.round(height * scale));
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            if (!mime) {
                // JPEG is far smaller but has no transparency
                const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
                mime = 'image/jpeg';
                for (let i = 3; i < pixels.length; i += 4) {
                    if (pixels[i] < 255) { mime = 'image/png'; break; }
                }
            }
            const result = canvas.toDataURL(mime, 0.9);
            if (result.length <= IMAGE_MAX_CHARS || Math.max(canvas.width, canvas.height) <= 200) {
                return result.length < dataUrl.length ? result : dataUrl;
            }
            scale *= 0.75;
        }
    },

    addImage(event) {
        const input = event.target;
        const file = input.files && input.files[0];
        input.value = '';                 // let the same file be picked again
        if (file) this.addImageFile(file);
    },

    // center: where the middle of the picture goes, the middle of the screen without it
    addImageFile(file, center = null) {
        if (!file.type.startsWith('image/')) {
            this.toast('That file is not an image.', 'error');
            return;
        }
        // A picture is embedded as a data URL in the autosave and in exported projects; a large one
        // is made smaller by shrinkImage()
        const reader = new FileReader();
        reader.onload = (e) => {
            const image = new Image();
            image.onload = () => {
                this.finishTextEdit();
                const view = this.visibleArea();
                const centerX = center ? center.x : view.x + view.width / 2;
                const centerY = center ? center.y : view.y + view.height / 2;
                const defaultWidth = IMAGE_NEW_WIDTH / this.zoomLevel;   // same on-screen size at any zoom
                const defaultHeight = image.naturalWidth
                    ? (image.naturalHeight / image.naturalWidth) * defaultWidth
                    : defaultWidth;

                const element = this.createElement('image',
                    centerX - defaultWidth / 2, centerY - defaultHeight / 2,
                    centerX + defaultWidth / 2, centerY + defaultHeight / 2);
                element.src = this.shrinkImage(image, e.target.result);

                this.elements.push(element);
                this.selectElement(element);
                this.saveState();
                this.redraw();
                this.toast(element.src === e.target.result
                    ? 'Image added to the canvas.'
                    : 'Image added at a reduced size, so the autosave can keep it.');
            };
            image.onerror = () => this.toast('The image could not be decoded.', 'error');
            image.src = e.target.result;
        };
        reader.onerror = () => this.toast('The image file could not be read.', 'error');
        reader.readAsDataURL(file);
    }
});
