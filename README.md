<img src="logo.svg" width="96" height="96" alt="Drawsio logo">

# Drawsio

Create hand-drawn style diagrams. Drawsio is free, open source and runs entirely in your browser: no installation, no account, no server.

**[Try it now: farukguler.com/drawsio](https://farukguler.com/drawsio/)**

![A diagram drawn in Drawsio: a user reaches a web server and its database through the internet](exports/ornek-cizim.png)

## Getting started

Use it online at the address above, or run it on your own computer:

1. Download the project (**Code > Download ZIP**, then extract it) or clone it:

   ```sh
   git clone https://github.com/faruk-guler/drawsio.git
   ```

2. Open `index.html` in a modern browser.

There is nothing to build, and it works offline. To host it, copy the folder to any static web server.

## Features

- Rectangle, circle, triangle, cylinder, cloud, star, person, heart, check mark, cross, light bulb, lightning bolt, speech bubble, scroll, line, arrow, freehand pen and text
- Text inside shapes that stays centered and moves with the shape
- Images from your computer
- Stroke color, stroke width, dashed lines, fill color or no fill
- Arrows with one or two heads
- Select several shapes to move, style, copy or delete them together
- Alignment lines: a shape you move snaps to the edges and centers of the others
- Undo and redo, copy, paste and duplicate, bring forward and send backward
- Zoom, pan and fit to drawing; zoom buttons in the corner, a click on the percentage goes back to 100%
- Light and dark theme
- Export to PNG, JPG and PDF (1x, 2x or 3x resolution), SVG and JSON

## Saving your work

The drawing is saved automatically in the browser you are using. It stays on your computer and is lost if you clear the browser's site data.

To keep a copy or move a drawing to another computer, export it as **JSON Project** and open that file with the import button. The other formats are pictures and cannot be edited again in Drawsio.

The automatic save holds about 5 MB. Drawsio shrinks large images when you add them and warns you when the space is full.

## Shortcuts

| Key | Action |
| --- | --- |
| V, R, C, L, A, P, T, E | Select, Rectangle, Circle, Line, Arrow, Pen, Text, Eraser |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Drag the shape you just drew | Move it, without changing the tool |
| Shift + drag | Draw on top of the shape you just drew |
| Ctrl while moving | Move freely, without snapping to other shapes |
| Drag on empty canvas | Select every shape inside the frame |
| Shift + click | Add a shape to the selection or remove it |
| Ctrl+A | Select all |
| Ctrl+C / X / V / D | Copy / cut / paste / duplicate |
| Page Up / Page Down | Bring forward / send backward |
| Delete or Backspace | Remove the selected shapes |
| Mouse wheel | Zoom at the cursor |
| Shift + mouse wheel | Pan sideways |
| Space + drag, middle or right button drag | Pan the canvas |
| Two fingers on a touch screen | Pinch to zoom, drag to pan |
| Ctrl+0 / Shift+1 | Reset view / fit drawing |
| Double click | Write inside a shape, edit a text, or add one on empty canvas |
| Enter / Shift+Enter | Save the text / start a new line |
| Esc | Deselect, cancel the text or close a dialog |

## Project structure

| Path | Contents |
| --- | --- |
| `index.html` | The page and its toolbar |
| `logo.svg` | The logo, also used as the tab icon |
| `css/` | Styles |
| `js/` | Application code; `config.js` holds the shared settings |
| `lib/` | Bundled libraries and the handwriting font |
| `exports/` | The drawing above as PNG, SVG, PDF and JSON; import `ornek-proje.json` to try it |

## License

Drawsio is licensed under the GNU General Public License v3.0. See [LICENSE](LICENSE).

It includes two libraries under the MIT license and a font under the SIL Open Font License:

- [Rough.js](https://github.com/rough-stuff/rough) draws the hand-drawn style ([license](lib/rough.LICENSE.txt))
- [Patrick Hand](https://fonts.google.com/specimen/Patrick+Hand) by Patrick Wagesreiter is the handwriting font ([license](lib/patrick-hand.LICENSE.txt))
- [jsPDF](https://github.com/parallax/jsPDF) creates the PDF files (license at the top of `lib/jspdf.umd.min.js`)

## Author

faruk-guler - www.farukguler.com
