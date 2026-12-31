# Architecture

Docly is an Electron app with an Angular interface. The interface has no access to files; a separate engine process does the document work.

```
Interface (Angular, sandboxed)
   │  window.docly: typed calls only
Main process: windows, dialogs, settings, job queue, file permissions
   │  messages
   ├─ Engine "worker": conversions and edits ──► qpdf, LibreOffice
   └─ Engine "preview": thumbnails and the viewer
```

A damaged document can stop an engine process, but not the app: the job fails with a message and the next one starts a new engine. Previews have their own engine, so they stay quick during long jobs.

## Folders

| Folder | Content |
|---|---|
| `src/app` | Interface: `pages`, `ui` (shared controls), `state` (stores, tool list) |
| `shared` | Types used by all processes, page range parsing, default settings |
| `electron/main` | Main process |
| `electron/preload` | The only bridge between interface and main process |
| `electron/engine` | `operations` (one per tool), `tools` (wrappers for the libraries), `layout` (PDF to Word analysis), `core` (output, errors, stamping) |
| `scripts` | Build, vendor download, licence notices |
| `resources` | The official logo |
| `vendor` | qpdf and LibreOffice, downloaded by `npm run vendor` |

## Annotations

`src/app/pages/annotate` shows the pages as pictures with an SVG layer on top. Saving sends the list of items to the `annotate` operation, which draws them on a transparent PDF and lays it over the chosen pages with qpdf. Screen and PDF use the same shapes (`shared/annotation-shapes.ts`), the same bundled fonts and the same line breaks, so the result matches what was on screen. Positions are in points from the top left of the page as displayed.

A text is a list of runs, each with its own style (`runs.ts`). `rich-text.ts` edits them: the browser handles the caret and selection, but every change goes to the runs first and is then drawn again. The fonts are listed in `shared/annotation-shapes.ts`. Most ship with LibreOffice; the two handwritten ones are in `resources/fonts`. All use the same line metrics on screen and in the PDF, whatever the font file says.

The document's own text comes from PDFium with the position of each character (`page-text.ts`), so it can be selected on top of the picture of the page.

## How a job runs

1. The interface submits an operation, its input files and options.
2. The main process checks that the user chose every path, then queues the job. Two jobs run at a time.
3. The engine creates a private temporary folder and runs the operation there.
4. It opens each result to check that it is valid.
5. It copies results next to the final name as `.part`, then renames them. An existing name becomes `name (1)`. A failure or cancel removes everything.

To add a tool: write an operation in `electron/engine/operations` with `id`, `suffix` and `run`, register it in `operations/index.ts`, add its options to `shared/contracts.ts`, and add its entry to `src/app/state/tools.ts` with its fields in `tool-options`.

## Technology and reasons

| Choice | Reason | Licence |
|---|---|---|
| Electron 45, Angular 22, TypeScript | Reuses the project's existing Angular base; builds without extra SDKs | MIT |
| qpdf 12 | Merges, splits, encrypts and repairs without re-rendering pages | Apache-2.0 |
| PDFium (WebAssembly) | Chrome's renderer; reads large files in blocks | BSD-3 / Apache-2.0 |
| LibreOffice 26.2, trimmed | Converts Office files without Microsoft Office | MPL-2.0 |
| sharp, libheif-js | Image decoding, including HEIC | Apache-2.0 / LGPL-3.0 |
| pdf-lib (Cantoo fork), fontkit, docx | Creates PDF overlays and Word files | MIT |

LGPL parts ship as separate files in `resources/app.asar.unpacked`, so they can be replaced.

## Windows and Linux

Both systems share the same code. These parts differ:

| Part | Windows | Linux |
|---|---|---|
| Window background | Mica | Solid colour |
| Paths | Upper and lower case are the same | They are different |
| Stopping LibreOffice | `taskkill` on the process tree | Signal to the process group |
| `npm run vendor` | Extracts the LibreOffice MSI | Extracts the LibreOffice `.deb` packages |
| Packages | NSIS installer | `.deb` and AppImage |

`.github/workflows/ci.yml` tests every push on both systems. `release.yml` builds, tests and publishes a version when a tag such as `v1.2.0` is pushed.

## Security and privacy

- The interface runs sandboxed, with a strict content policy and no network access. The main process blocks every request that is not Docly's own.
- Only files the user picked, dropped or opened with Docly can be read. Only chosen locations, or the originals' folder, can be written.
- Passwords reach qpdf through a temporary argument file in the job's private folder, not the command line. They are not logged or stored.
- The log records operations and error details, not document contents. It can include file paths.
- The packaged program cannot be started as a plain Node.js process, and refuses debugger options.

## Where data is kept

Settings, recent files, window position, logs and temporary files are in `%APPDATA%\Docly` on Windows and `~/.config/Docly` on Linux. Temporary files are removed after each job and at startup. The recent list holds 10 files at most, and the log is replaced when it reaches 2 MB, keeping one older copy. The Activity page is only in memory. Set `DOCLY_USER_DATA` to use another folder, as the tests do.
