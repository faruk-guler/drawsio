/* Drawsio v4.0 - start-up: builds the app and reports a fatal error instead of failing silently
   Classic script (no import/export) so the page keeps working from file://.
   Load order is defined in index.html; this file expects: js/config.js, js/app-core.js.
   Shared constants live in js/config.js. */
// Text is measured when a drawing is opened, so the font has to be there first. It is part of the page
// and takes a moment, not a download; without it the next font in FONT_STACK is used.
async function loadHandwriting() {
    try {
        const font = new FontFace(HANDWRITING_FAMILY, `url(${HANDWRITING_FONT})`);
        document.fonts.add(await font.load());
    } catch (error) {
        console.warn('The handwriting font could not be loaded.', error);
    }
}

// Initialize the app when DOM is loaded
document.addEventListener('DOMContentLoaded', async () => {
    await loadHandwriting();
    try {
        window.drawingApp = new DrawingApp();
    } catch (error) {
        // A start-up failure used to leave the app looking alive but dead to input;
        // at least say what went wrong instead of failing silently.
        console.error('Drawsio could not start:', error);
        const stack = document.getElementById('toastStack');
        if (stack) {
            const note = document.createElement('div');
            note.className = 'toast error';
            note.textContent = `Drawsio could not start: ${error.message}`;
            stack.appendChild(note);
        }
    }
});

// The right button is used for panning, and a pan can end over the toolbar: the menu of the browser
// only opens where there is text to copy or paste
document.addEventListener('contextmenu', (e) => {
    if (!e.target.closest('.text-input, .modal')) e.preventDefault();
});
