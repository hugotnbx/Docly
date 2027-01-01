# Architecture

Docly is an Electron app with an Angular interface. The interface has no access to files; a separate engine process does the document work.

```
Interface (Angular, sandboxed)
   │  window.docly: typed calls only
Main process: windows, dialogs, settings, job queue, file permissions
   │  messages
   ├─ Engine "worker": conversions and edits ──► qpdf, LibreOffice
   ├─ Engine "preview": thumbnails and the viewer
   └─ Engine "photos": removes backgrounds ──► ONNX Runtime
```

A damaged document can stop an engine process, but not the app: the job fails with a message and the next one starts a new engine. Previews have their own engine, so they stay quick during long jobs. So has the AI for photos, because it needs the most memory.

## Folders

| Folder | Content |
|---|---|
| `src/app` | Interface: `pages`, `ui` (shared controls), `state` (stores, tool list) |
| `shared` | Types used by all processes, page range parsing, default settings |
| `electron/main` | Main process |
| `electron/preload` | The only bridge between interface and main process |
| `mobile` | What the Android app has instead of `electron/main` and `electron/preload`, see [Android](#android) |
| `electron/engine` | `operations` (one per tool), `tools` (wrappers for the libraries), `layout` (PDF to Word analysis), `core` (output, errors, stamping) |
| `scripts` | Build, vendor download, licence notices |
| `resources` | The official logo |
| `vendor` | qpdf and LibreOffice, downloaded by `npm run vendor` |

## Annotations

`src/app/pages/annotate` shows the pages as pictures with an SVG layer on top. Saving sends the list of items to the `annotate` operation, which draws them on a transparent PDF and lays it over the chosen pages with qpdf. Screen and PDF use the same shapes (`shared/annotation-shapes.ts`), the same bundled fonts and the same line breaks, so the result matches what was on screen. Positions are in points from the top left of the page as displayed.

A text is a list of runs, each with its own style (`runs.ts`). `rich-text.ts` edits them: the browser handles the caret and selection, but every change goes to the runs first and is then drawn again. The fonts are listed in `shared/annotation-shapes.ts`. Most ship with LibreOffice; the two handwritten ones are in `resources/fonts`. All use the same line metrics on screen and in the PDF, whatever the font file says.

The document's own text comes from PDFium with the position of each character (`page-text.ts`), so it can be selected on top of the picture of the page.

### Signatures

A drawn signature is turned into one filled outline whose width follows the speed of the pen (`signature-ink.ts`). A typed name becomes an outline of its letters, and a photo loses its paper background; the engine does both (`electron/engine/signature.ts`). All of them are placed as annotations.

On a computer, saved signatures are encrypted with a key that belongs to the user's account on the system (`safeStorage` of Electron). Where a Linux system has no keyring, signatures are never written to the disk: they last until Docly closes, and the dialog says so. On Android they are in the private storage of the app, which is left out of backups.

## QR codes

`shared/qr.ts` builds the text of a code, checks it, and draws it as one SVG path. The interface and the `qr-code` operation both use it, so the preview and the saved file are the same. A code with a logo uses the highest error correction and leaves out the modules behind the logo. The codes hold their content themselves: there is no server behind them.

The saved list is encrypted like signatures. Without a keyring it is stored as it is, readable only by the user. On Android it is in the private storage of the app.

## Edit logo

`electron/engine/tools/split-logo.ts` finds the elements of a picture in these steps:

1. Pixels that look like all of their neighbours are joined into areas. Colours are compared in OKLab, where equal distances look equally different. A gradient is one area.
2. Pixels in between belong to the area whose colour they show most. Thin lines, which have no pixels like their neighbours, are found as pixels that are no mix of the areas beside them.
3. Small and similar areas are joined. Thin strips in a colour between those of their two neighbours are blurred edges, and are dissolved. JPG files are full of them.
4. Each area gets one colour, a gradient, or its own pixels. Areas that look the same get exactly the same colour.
5. An element continues under those that lie on it, so that these can be moved or deleted. The inside of a letter stays a hole.
6. `trace.ts` follows the edges between the pixels and draws them with few curves and sharp corners.

`shared/logo.ts` holds the geometry of the elements and their SVG. The interface changes the elements; the `edit-logo` operation writes them as PNG, SVG or PDF. An SVG from Docly has one line of a fixed form per element. It is only read back as elements when writing it again gives exactly the same file. Any other SVG is drawn as a picture first, without scripts and without loading anything it refers to, and is then separated.

## Removing backgrounds

1. `electron/main/model.ts` downloads the model when the user asks. It uses a session of its own that can only reach GitHub, sends no cookies or details about the computer, and accepts the file only if its size and SHA-256 are as expected.
2. `electron/engine/tools/subject.ts` runs the model on a copy of the photo of 1024 × 1024 pixels. The result says how much of each pixel belongs to the subject. It is scaled to the size of the photo, and the old background is taken out of the colours along the edge.
3. The interface shows the cut-out on a canvas and paints the brush strokes on it. The `remove-background` operation repeats the strokes on the full-size photo.

The model is ISNet (general use). BiRefNet cuts out somewhat better, but needed 6 GB of memory instead of 0.85 GB. It is released from memory after a minute without work.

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
| ONNX Runtime, ISNet model | Finds the subject of a photo without a server or a graphics card | MIT, Apache-2.0 |
| uqr | Calculates QR codes | MIT |
| qpdf-wasm, jSquash (MozJPEG), utif2 | Stand in for native programs on Android | Apache-2.0 / MIT |
| pdf-lib (Cantoo fork), fontkit, docx | Creates PDF overlays and Word files | MIT |

LGPL parts ship as separate files in `resources/app.asar.unpacked`, so they can be replaced. In the Android app, libheif is a file of its own in `assets/web`.

## Windows and Linux

Both systems share the same code. These parts differ:

| Part | Windows | Linux |
|---|---|---|
| Window background | Mica | Solid colour |
| Paths | Upper and lower case are the same | They are different |
| Stopping LibreOffice | `taskkill` on the process tree | Signal to the process group |
| `npm run vendor` | Extracts the LibreOffice MSI | Extracts the LibreOffice `.deb` packages |
| Packages | NSIS installer | `.deb` and AppImage |

## Android

The app is a window with a web view (`mobile/android`, plain Java without libraries) that shows the same interface and runs the same engine inside the page:

```
Interface (Angular)
   │  window.docly: the same typed calls
Bridge (mobile/bridge): settings, job queue, chosen files
   ├─ Web worker "worker": conversions and edits ──► qpdf, PDFium, MozJPEG, libheif as WebAssembly
   ├─ Web worker "viewer": thumbnails and the viewer
   └─ DoclyNative (Java): saving, sharing, opening, received files
```

- **Engine.** The source in `electron/engine` is shared. When it is bundled for the browser, `scripts/mobile-bundle.mjs` swaps the parts of Node.js and the native libraries for the stand-ins in `mobile/engine`: files in memory, qpdf as WebAssembly, and the picture functions of the browser instead of sharp.
- **Addresses.** Everything is served by `Site.java` from inside the app. There is no internet permission, and requests to any other address are refused. A service worker answers the addresses of page previews.
- **Files.** The system's file picker gives access to single files. Results go to `Download/Docly` through the media store, hidden from other apps until they are complete.
- **No AI.** The bundle leaves out ONNX Runtime, and the interface does not show the tool.
- **Layout.** Style sheets switch to the phone layout below 840 × 480 pixels, which a desktop window never reaches.
- **Build.** `scripts/build-android.mjs` calls the tools of the Android SDK directly; there is no Gradle.

**Signing key.** Phones only accept an update that is signed with the same key as the installed version. The key is in `signing/docly-android.p12` with its password in `signing/password.txt`. Git ignores this folder: keep a copy in a safe place, because a lost key cannot be replaced. `node scripts/make-android-key.mjs` creates one where none exists. GitHub reads it from the secrets `ANDROID_KEY` (the file in base64) and `ANDROID_KEY_PASSWORD`.

## Automatic tests and releases

`.github/workflows/ci.yml` tests every push on Windows and Linux, and the Android engine and pages on Linux. `release.yml` builds, tests and publishes a version when a tag such as `v1.2.0` is pushed.

## Security and privacy

- The interface runs sandboxed, with a strict content policy and no network access. The main process blocks every request that is not Docly's own. The one exception is the download of the AI model, which the main process does itself.
- Only files the user picked, dropped or opened with Docly can be read. Only chosen locations, or the originals' folder, can be written.
- Passwords reach qpdf through a temporary argument file in the job's private folder, not the command line. They are not logged or stored.
- The log records operations and error details, not document contents. It can include file paths.
- The packaged program cannot be started as a plain Node.js process, and refuses debugger options.

## Where data is kept

Settings, recent files, window position, logs and temporary files are in `%APPDATA%\Docly` on Windows and `~/.config/Docly` on Linux. Saved signatures (`signatures.json`), QR codes (`qr-codes.json`) and the AI model (`models`) are there too. Temporary files are removed after each job and at startup. The recent list holds 10 files at most, and the log is replaced when it reaches 2 MB, keeping one older copy. The Activity page is only in memory. Set `DOCLY_USER_DATA` to use another folder, as the tests do.
