/* Drawsio v4.0 - shared constants and tiny helpers - loaded first, everything else reads these
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: nothing.
   Every other js/ module reads the constants declared here. */
// Single source of truth for the version shown in the title bar, the About dialog and the
// document title, and for the autosave payload.
const APP_VERSION = '4.0';
const STORAGE_KEYS = { theme: 'drawsio.theme', session: 'drawsio.session' };
// Names used up to v3.1, only read once to move an existing drawing over (see migrateStorage)
const OLD_STORAGE_KEYS = { theme: 'opendraw.theme', session: 'opendraw.session' };
const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const MAX_HISTORY = 100;        // undo snapshots kept (each snapshot is the whole drawing)
const MAX_HISTORY_CHARS = 12 * 1024 * 1024;   // ...and the total size of those snapshots
const MIN_SHAPE_SIZE = 4;       // screen pixels; a shorter drag counts as a click, not a shape
const PEN_MIN_STEP = 1.5;       // screen pixels between two recorded points of a pen stroke
const TEXT_LINE_HEIGHT = 1.2;   // must match the line-height of .text-input so both align
const TEXT_DEFAULT_SIZE = 24;   // text inside shapes, and labels in old files without a size
const TEXT_NEW_LABEL_SIZE = 36; // a label written with the text tool
const TEXT_MIN_WIDTH = 20;      // a label keeps a clickable box even when it is short
const TEXT_MIN_FONT = 4;
const TEXT_MAX_FONT = 512;
// Text inside a shape: the part of the box it may use (left, top, width, height as fractions). It is
// written at the default label size and only gets smaller when it would not fit.
const TEXT_AREAS = {
    rectangle: [0, 0, 1, 1],
    circle: [0.15, 0.15, 0.7, 0.7],
    triangle: [0.25, 0.5, 0.5, 0.5],
    cylinder: [0, 0.25, 1, 0.65],
    cloud: [0.2, 0.25, 0.65, 0.55],
    star: [0.25, 0.36, 0.5, 0.38],
    person: [0.04, 0.6, 0.92, 0.4]
};
const SHAPE_TEXT_PADDING = 6;   // world units between that area and the text
const SHAPE_TEXT_MIN_FONT = 8;
// A freshly clicked label needs a visible target to type into, not a caret-sized sliver
const EDITOR_MIN_WIDTH = 160;   // world units
const EDITOR_WIDTH_PER_FONT = 6;   // ... or this many characters of the label's font size
const EDITOR_PAD_X = 12;        // room for the caret and the last typed glyph
const EDITOR_PAD_Y = 8;
const EDITOR_MIN_LINES = 1.6;   // the box shows that a second line would fit
const HANDLE_SIZE = 8;          // on-screen size of a resize handle, in CSS pixels
const HANDLE_GRAB_PADDING = 4;  // extra reach around a handle so it is easy to grab
const HANDWRITING_FAMILY = 'Patrick Hand';   // its data is in lib/patrick-hand.js
// All text in a drawing; the others stand in for the few characters the handwriting font lacks.
// Must match .text-input in css/editor.css
const FONT_STACK = `'${HANDWRITING_FAMILY}', 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif`;
const VALID_TYPES = ['rectangle', 'circle', 'line', 'triangle', 'cylinder', 'cloud', 'star', 'person', 'arrow', 'pen', 'text', 'image'];
const FILLABLE_TYPES = ['rectangle', 'circle', 'triangle', 'cylinder', 'cloud', 'star', 'person'];
// Corners as fractions of the box. The star is a regular one, stretched to touch all four sides.
const POLYGONS = {
    triangle: [[0.5, 0], [0, 1], [1, 1]],
    star: Array.from({ length: 10 }, (_, i) => {
        const radius = i % 2 ? 0.42 : 1;
        const angle = (i * 36 - 90) * Math.PI / 180;
        const halfWidth = Math.cos(Math.PI / 10);
        const bottom = Math.cos(Math.PI / 5);
        return [(radius * Math.cos(angle) + halfWidth) / (halfWidth * 2), (radius * Math.sin(angle) + 1) / (1 + bottom)];
    })
};
// Person: the head is an ellipse on the centre line, the shoulders fill the box below it
const PERSON_HEAD = { width: 0.46, height: 0.44 };
const PERSON_SHOULDERS = 0.5;   // where they begin
const MAX_COORDINATE = 1e6;     // world units; a damaged project file must not push the view to infinity
const TOOL_SHORTCUTS = { v: 'select', r: 'rectangle', c: 'circle', l: 'line', a: 'arrow', p: 'pen', t: 'text', e: 'eraser' };
// Defaults used when the theme changes: a black stroke would be invisible on the dark canvas.
const THEME_DEFAULTS = {
    light: { stroke: '#000000', canvas: '#ffffff' },
    dark: { stroke: '#f5f5f5', canvas: '#2c2c2c' }
};
// Contrast ratios (WCAG formula, 1 = identical): a stroke below the first one can hardly be seen on
// the dark canvas and is painted lighter, up to the second one
const STROKE_MIN_CONTRAST = 2;
const STROKE_LIFTED_CONTRAST = 3;
const HANDLE_CURSORS = {
    tl: 'nwse-resize', br: 'nwse-resize',
    tr: 'nesw-resize', bl: 'nesw-resize',
    tm: 'ns-resize', bm: 'ns-resize',
    ml: 'ew-resize', mr: 'ew-resize',
    start: 'crosshair', end: 'crosshair'   // the two ends of a line or arrow
};
const SNAP_REACH = 6;           // screen pixels; a dragged shape this close to alignment jumps into it
const GUIDE_COLOR = '#ec4899';  // alignment lines, readable on both canvases
const SELECTION_COLOR = '#3b82f6';   // matches --btn-active-bg
const EXPORT_FORMATS = ['png', 'jpg', 'svg', 'pdf', 'json'];   // the choices the export dialog offers
const EXPORT_PADDING = 16;           // CSS pixels of breathing room around an exported drawing
// Browsers return an empty file for a canvas that is too large; bigger drawings are scaled down
const EXPORT_MAX_SIDE = 16384;       // pixels
const EXPORT_MAX_AREA = 64 * 1024 * 1024;   // pixels
// A larger picture is re-encoded when it is added: the browser grants the autosave only about
// 5 million characters for the whole drawing
const IMAGE_MAX_CHARS = 1.5 * 1000 * 1000;   // length of the embedded data URL
const IMAGE_MAX_SIDE = 2000;                 // pixels, first attempt when shrinking
const DASH_BASE = 4;                 // world units; dashes and gaps are this plus twice the line width
// Style switches: element property -> its toolbar button
const STYLE_TOGGLES = { dashed: 'dashedBtn', bothEnds: 'bothEndsBtn' };
// Arrow head: grows with the line thickness, keeps a sharp angle, and shrinks on short arrows
const ARROW_HEAD_BASE = 18;
const ARROW_HEAD_PER_STROKE = 2;
const ARROW_HEAD_ANGLE = Math.PI / 7;      // ~26 degrees half angle
const ARROW_HEAD_MAX_RATIO = 0.4;          // never eat more than 40% of the shaft
const LEGACY_ARROW_HEAD = 10;              // size older projects stored for every arrow
// Short numeric form for the SVG writer - raw floats make the files hard to read
const round = (value) => Math.round(Number(value) * 100) / 100;
