/* Drawsio v6.1 - shared constants and tiny helpers - loaded first, everything else reads these
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: nothing.
   Every other js/ module reads the constants declared here. */
// Single source of truth for the version shown in the title bar, the About dialog and the
// document title, and for the autosave payload.
const APP_VERSION = '6.1';
const STORAGE_KEYS = { theme: 'drawsio.theme', session: 'drawsio.session' };
const DAMAGED_SESSION_KEY = 'drawsio.damaged';   // an autosave that could not be read, see keepDamagedSession()
// Names used up to v3.1, only read once to move an existing drawing over (see migrateStorage)
const OLD_STORAGE_KEYS = { theme: 'opendraw.theme', session: 'opendraw.session' };
const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const MAX_HISTORY = 100;        // undo snapshots kept (each snapshot is the whole drawing)
const MAX_HISTORY_CHARS = 12 * 1024 * 1024;   // ...and the total size of those snapshots
const REPEAT_PAUSE = 1000;      // milliseconds; the same change again within this time is one undo step
const MIN_SHAPE_SIZE = 4;       // screen pixels; a shorter drag counts as a click, not a shape
const PEN_MIN_STEP = 1.5;       // screen pixels between two recorded points of a pen stroke
const DOUBLE_TAP_TIME = 400;    // milliseconds between two taps of a finger that belong together
const DOUBLE_TAP_REACH = 30;    // ...and how far they may be apart, in screen pixels
const TEXT_LINE_HEIGHT = 1.2;   // must match the line-height of .text-input so both align
const TEXT_DEFAULT_SIZE = 24;   // text inside shapes, and labels in old files without a size
const TEXT_NEW_LABEL_SIZE = 36; // a label written with the text tool
// Shown as -100% (the widest view) to 100% (the closest one, where shapes have their real size), with
// 0% in the middle: from there it is as far to one end as to the other
const MIN_ZOOM = 0.0004;
const ZERO_ZOOM = 0.02;
const MAX_ZOOM = 1;
const ZOOM_STEP = 10;           // of the - and + buttons, on that scale
const WHEEL_ZOOM = 1.1;         // zoom factor of one notch of the mouse wheel
const WHEEL_NOTCH = 50;         // pixels a notch reports at least; a touchpad sends many smaller steps
const PINCH_SPEED = 5;          // pinching on a touchpad reports even smaller ones, as Ctrl + wheel
const MAX_SCALE = 1 / MIN_ZOOM; // see newScale()
const TEXT_MIN_WIDTH = 20;      // a label keeps a clickable box even when it is short
const TEXT_MIN_FONT = 4;
const TEXT_MAX_FONT = TEXT_NEW_LABEL_SIZE * MAX_SCALE;   // a new label at the smallest zoom
const TEXT_LARGE_FONT = 5000;   // browsers paint no letters above 10000; from here on they are enlarged instead
// Text inside a shape: the part of the box it may use (left, top, width, height as fractions). It is
// written at the default label size and only gets smaller when it would not fit.
const TEXT_AREAS = {
    rectangle: [0, 0, 1, 1],
    circle: [0.15, 0.15, 0.7, 0.7],
    triangle: [0.25, 0.5, 0.5, 0.5],
    cylinder: [0, 0.22, 1, 0.56],     // between the two ellipses, their lines would cross it out
    cloud: [0.2, 0.25, 0.65, 0.55],
    star: [0.25, 0.36, 0.5, 0.38],
    person: [0.04, 0.6, 0.92, 0.4],
    heart: [0.12, 0.18, 0.76, 0.42],
    bulb: [0.25, 0.27, 0.5, 0.36],
    bubble: [0, 0, 1, 0.78],
    scroll: [0.24, 0.03, 0.58, 0.73]
};
const SHAPE_TEXT_PADDING = 6;   // world units between that area and the text
const SHAPE_TEXT_MIN_FONT = 8;
// A freshly clicked label needs a visible target to type into, not a caret-sized sliver
const EDITOR_MIN_WIDTH = 160;   // world units
const EDITOR_WIDTH_PER_FONT = 6;   // ... or this many characters of the label's font size
const EDITOR_PAD_X = 12;        // room for the caret and the last typed glyph
const EDITOR_PAD_Y = 8;
const EDITOR_MIN_LINES = 1.6;   // the box shows that a second line would fit
const LAYER_MIN_SHAPES = 40;    // from here on the shapes at rest are painted once per gesture, see restingLayers()
const SNAPSHOT_MARGIN = 0.3;    // how far the picture used while panning reaches out of the screen, as a part of it
const SNAPSHOT_MAX_STRETCH = 2; // zoomed further than this it is painted again
const VIEW_REST_TIME = 150;     // milliseconds without panning or zooming until everything is painted sharp
const HANDLE_SIZE = 8;          // on-screen size of a resize handle, in CSS pixels
const HANDLE_GRAB_PADDING = 4;  // extra reach around a handle so it is easy to grab
const HANDWRITING_FAMILY = 'Patrick Hand';   // its data is in lib/patrick-hand.js
// All text in a drawing; the others stand in for the few characters the handwriting font lacks.
// Must match .text-input in css/editor.css
const FONT_STACK = `'${HANDWRITING_FAMILY}', 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif`;
const VALID_TYPES = ['rectangle', 'circle', 'line', 'triangle', 'cylinder', 'cloud', 'star', 'person', 'heart', 'check', 'cross', 'bulb', 'bubble', 'scroll', 'bolt', 'arrow', 'pen', 'text', 'image'];
const FILLABLE_TYPES = ['rectangle', 'circle', 'triangle', 'cylinder', 'cloud', 'star', 'person', 'heart', 'check', 'cross', 'bulb', 'bubble', 'scroll', 'bolt'];
// Heart and cloud: a start point and the curves from there (two control points and an end each), as fractions
const HEART_START = [0.5, 0.25];
const HEART_CURVES = [
    [[0.5, 0.1], [0.38, 0], [0.25, 0]],
    [[0.1, 0], [0, 0.13], [0, 0.32]],
    [[0, 0.6], [0.3, 0.8], [0.5, 1]],
    [[0.7, 0.8], [1, 0.6], [1, 0.32]],
    [[1, 0.13], [0.9, 0], [0.75, 0]],
    [[0.62, 0], [0.5, 0.1], [0.5, 0.25]]
];
const CLOUD_START = [0.2, 0.7];
const CLOUD_CURVES = [
    [[-0.1, 0.9], [0.1, 0.3], [0.4, 0.2]],
    [[0.8, -0.1], [1.1, 0.2], [0.9, 0.5]],
    [[1.2, 0.8], [0.8, 1.1], [0.5, 0.9]],
    [[0.2, 1.1], [0, 0.9], [0.2, 0.7]]
];
// The same outline as corners
const curveCorners = (start, curves) => curves.flatMap(([a, b, end], i) => {
    const from = i ? curves[i - 1][2] : start;
    return Array.from({ length: 8 }, (_, step) => {
        const t = step / 8, s = 1 - t;
        return [0, 1].map(k => s ** 3 * from[k] + 3 * s * s * t * a[k] + 3 * s * t * t * b[k] + t ** 3 * end[k]);
    });
});
// Corners as fractions of the box. The star is a regular one, stretched to touch all four sides.
const POLYGONS = {
    triangle: [[0.5, 0], [0, 1], [1, 1]],
    star: Array.from({ length: 10 }, (_, i) => {
        const radius = i % 2 ? 0.42 : 1;
        const angle = (i * 36 - 90) * Math.PI / 180;
        const halfWidth = Math.cos(Math.PI / 10);
        const bottom = Math.cos(Math.PI / 5);
        return [(radius * Math.cos(angle) + halfWidth) / (halfWidth * 2), (radius * Math.sin(angle) + 1) / (1 + bottom)];
    }),
    check: [[0, 0.58], [0.15, 0.42], [0.37, 0.66], [0.84, 0], [1, 0.13], [0.4, 1]],
    cross: [[0, 0.2], [0.2, 0], [0.5, 0.3], [0.8, 0], [1, 0.2], [0.7, 0.5], [1, 0.8], [0.8, 1], [0.5, 0.7], [0.2, 1], [0, 0.8], [0.3, 0.5]],
    bolt: [[0.62, 0], [0, 0.58], [0.42, 0.58], [0.3, 1], [1, 0.38], [0.56, 0.38]],
    // Only for the hit test: the bubble is painted with round corners, heart and cloud from their curves
    bubble: [[0, 0], [1, 0], [1, 0.78], [0.42, 0.78], [0.18, 1], [0.22, 0.78], [0, 0.78]],
    heart: curveCorners(HEART_START, HEART_CURVES),
    cloud: curveCorners(CLOUD_START, CLOUD_CURVES)
};
// Light bulb, all as fractions: the rays around it are lines from one point to another
const BULB_RAYS = [
    [0.5, 0.1, 0.5, 0], [0.25, 0.19, 0.18, 0.11], [0.75, 0.19, 0.82, 0.11],
    [0.13, 0.43, 0, 0.43], [0.87, 0.43, 1, 0.43]
];
const BULB_HALO = 0.86;                                       // the rays end within this height
const BULB_BASE = { x: 0.38, y: 0.76, width: 0.24, height: 0.24 };
const BULB_GLASS_START = [0.38, 0.76];
const BULB_GLASS_CURVES = [
    [[0.38, 0.66], [0.22, 0.62], [0.22, 0.44]],
    [[0.22, 0.27], [0.35, 0.17], [0.5, 0.17]],
    [[0.65, 0.17], [0.78, 0.27], [0.78, 0.44]],
    [[0.78, 0.62], [0.62, 0.66], [0.62, 0.76]]
];
const BUBBLE_BODY = 0.78;       // height of the speech bubble without its tail
const BUBBLE_CORNER = 0.2;      // corner radius, as a part of the shorter side
const SCROLL_CURL = 0.12;       // radius of the curled ends of the scroll, as a part of the shorter side
// Person: the head is an ellipse on the centre line, the shoulders fill the box below it
const PERSON_HEAD = { width: 0.46, height: 0.44 };
const PERSON_SHOULDERS = 0.5;   // where they begin
const PERSON_BODY_START = [0, 0.82];
const PERSON_BODY_CURVES = [
    [[0, 0.6], [0.2, PERSON_SHOULDERS], [0.5, PERSON_SHOULDERS]],
    [[0.8, PERSON_SHOULDERS], [1, 0.6], [1, 0.82]]
];
// These two have gaps between their parts, see isInHollow(): the parts as corners, and single lines
const GAPPED_SHAPES = {
    bulb: {
        parts: [
            [...curveCorners(BULB_GLASS_START, BULB_GLASS_CURVES), [0.62, 0.76]],
            [[0.38, 0.76], [0.62, 0.76], [0.62, 1], [0.38, 1]]
        ],
        lines: BULB_RAYS
    },
    person: {
        parts: [
            Array.from({ length: 32 }, (_, i) => [
                0.5 + PERSON_HEAD.width / 2 * Math.cos(i * Math.PI / 16),
                PERSON_HEAD.height / 2 * (1 + Math.sin(i * Math.PI / 16))
            ]),
            [[0, 1], ...curveCorners(PERSON_BODY_START, PERSON_BODY_CURVES), [1, 0.82], [1, 1]]
        ],
        lines: []
    }
};
const MAX_COORDINATE = 1e9;     // world units; a damaged project file must not push the view to infinity
const TOOL_SHORTCUTS = { v: 'select', r: 'rectangle', c: 'circle', l: 'line', a: 'arrow', k: 'connector', p: 'pen', t: 'text', e: 'eraser' };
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
    start: 'crosshair', end: 'crosshair',   // the two ends of a line or arrow
    bendX: 'ew-resize', bendY: 'ns-resize'  // the middle piece of an angled one
};
const ARROW_KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const CLIPBOARD_MARK = 'Drawsio';   // what the system clipboard gets for shapes without text
const PASTE_MAX_TEXT = 10000;       // characters
const PASTE_TEXT_WIDTH = 600;       // screen pixels; longer lines of pasted text are wrapped
const NUDGE_STEP = 1;           // screen pixels an arrow key moves the selection
const NUDGE_STEP_LARGE = 10;    // ... together with Shift
const SNAP_REACH = 6;           // screen pixels; a dragged shape this close to alignment jumps into it
const CONNECTION_GAP = 4;       // world units between a shape and the end of a line that holds on to it
const CONNECTION_SPACING = 20;  // world units between lines that connect the same two shapes, plus their width
const ELBOW_STRAIGHTEN = 12;    // world units; an angled line with a smaller step than this runs straight
const ELBOW_END_ROOM = 15;      // world units its middle piece, moved by hand, keeps from both ends
// Angled lines that go around shapes, see findDetour()
const DETOUR_MARGINS = [20, 6]; // world units they keep from the shapes they go around, less where it is narrow
const DETOUR_TOUCH = 3;         // ... and how close a shape has to be to stand in the way
const DETOUR_BEND_COST = 40;    // a bend is worth a way this much longer
const DETOUR_TRIES = 12;
const DETOUR_DIRECTIONS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
// The fixed points a connector can be put on, in the order of these directions
const CONNECTION_SIDES = ['right', 'bottom', 'left', 'top'];
const CONNECTION_POINT_REACH = 12;   // screen pixels; an end dropped this close to one stays on it
const CONNECTION_POINT_SIZE = 4;     // screen pixels, radius of the mark
const GUIDE_COLOR = '#ec4899';  // alignment lines, readable on both canvases
const SELECTION_COLOR = '#3b82f6';   // matches --btn-active-bg
const EXPORT_FORMATS = ['png', 'jpg', 'svg', 'pdf', 'json'];   // the choices the export dialog offers
const EXPORT_PADDING = 16;           // CSS pixels of breathing room around an exported drawing
// Browsers return an empty file for a canvas that is too large; bigger drawings are scaled down
const EXPORT_MAX_SIDE = 16384;       // pixels
const EXPORT_MAX_AREA = 64 * 1024 * 1024;   // pixels
const EXPORT_MIN_AREA = 1024 * 1024;        // a browser that refuses even this many cannot export at all
const PDF_POINTS_PER_PIXEL = 4 / 3;
const PDF_MAX_SIDE = 10800;          // pixels; the longest side a PDF page can have (14400 points)
// A larger picture is re-encoded when it is added: the browser grants the autosave only about
// 5 million characters for the whole drawing
const IMAGE_MAX_CHARS = 1.5 * 1000 * 1000;   // length of the embedded data URL
const IMAGE_MAX_SIDE = 2000;                 // pixels, first attempt when shrinking
const IMAGE_NEW_WIDTH = 100;                 // screen pixels, a picture that was just added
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
