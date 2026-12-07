# EduSpace

A Goodnotes-style digital notebook that runs in the browser (iPad Safari, desktop, mobile).
Notebooks, handwriting, PDF reading/annotation, a 50/50 split workspace, autosave and PDF export.

## Stack (all free / open source)
Next.js (App Router) · React · TypeScript · Tailwind CSS · PDF.js (`pdfjs-dist`, legacy build for older Safari) ·
pdf-lib (export) · lucide-react (icons) · Canvas 2D + Pointer Events · IndexedDB.
No backend is needed for the app itself: all documents stay on the device.

## Layout
- `src/lib/engine` – drawing engine (render, geometry, hit-testing, partial erase, text layout, images)
- `src/lib/notebook/session.ts` – notebook engine: pages, undo/redo, reorder, autosave
- `src/lib/storage` – IndexedDB layer + library operations (create/duplicate/move/delete/import)
- `src/lib/pdf` – PDF.js loader · `src/lib/export` – PDF export · `src/lib/settings.ts` – localStorage prefs
- `src/components/library` – home screen · `src/components/workspace` – panels, page canvas, floating toolbar
- `e2e/eduspace.e2e.mjs` – Playwright end-to-end suite (35 checks)

## Run
`npm install && npm run build && npm start` (or `npm run dev`). Tests: see header of `e2e/eduspace.e2e.mjs`.

## Hosting (free)
It is a static-capable client app: Vercel/Netlify/Cloudflare Pages free tiers work (free-tier bandwidth/build limits apply).
The template's Postgres `/api/health` route is only a health check and is not used by the app.

## Honest limitations
- Data lives in this browser's IndexedDB (per device/browser, no sync). Clearing site data or Safari's
  7-day storage eviction for non-installed sites can delete it – add to Home Screen and keep exports. Persistent storage is requested but not guaranteed.
- Palm rejection is best-effort only: touches within 0.7s of Pencil input are ignored and, once a Pencil is detected, finger drawing is switched off (toggle in toolbar settings). Native-level rejection is not available to web apps. Apple Pencil pressure is used when Safari reports it; tilt, hover and double-tap are not supported. I could not test on real iPad hardware – tests used Chromium with synthetic touch and pen-type pointer events.
- PDF text selection/search is not implemented; highlighting is freehand ink. Notebook export is rasterised (2x); annotated PDFs keep original vector pages with the ink as an overlay image. Rotated PDF pages are handled but untested.
- Page reordering uses drag-and-drop on desktop and move up/down buttons for touch.
