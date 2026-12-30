# KEYSTONE BIM

Design studio for drawing buildings on plan and seeing them in 3D: walls, doors, windows, columns, storeys, AutoCAD-style drafting, foundations, quantities, IFC and DXF export, print to PDF. Also opens IFC models and PDF drawings (`viewer.html`).

## Files
- `index.html`, `studio.js`, `model.js`, `ifcwrite.js`, `dxf.js` — the design studio
- `viewer.html`, `draw.js`, `trace.js` — the PDF & IFC viewer
- `lib/` — three.js, web-ifc, pdf.js, jsPDF
- `desktop/` — the Windows app (Electron). It updates itself from `main`: only changed files are downloaded.

## Windows installer
Actions → Build Windows app → Run workflow. The installer appears under Releases (`KEYSTONE-BIM-Setup.exe`).
It is rebuilt by itself only when `desktop/` changes; changes to the studio reach the installed app on its next start.
