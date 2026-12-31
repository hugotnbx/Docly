# Testing

| Command | What it checks | Time |
|---|---|---|
| `npm run typecheck` | Types in the engine, main process and tests | 10 s |
| `npm test` | Every operation on real files, checking the content of the results | 20–75 s |
| `npm run test:e2e` | The built app, driven through its interface | 1 min |
| `npm run test:packaged` | The packaged `Docly.exe`, with no developer tools on its path | 1–2 min |

Run `npm run build` before the end-to-end tests and `npm run package` before the packaged tests. All tests use generated files and work inside `tests/.tmp`.

## Results for 1.0.0 (31 December 2026)

After removing unused files and dependencies, and a full rebuild:

| Suite | Result |
|---|---|
| Type check | Pass |
| Unit and integration | 121 of 121 passed |
| End to end | 24 of 24 passed |
| Packaged app | 5 of 5 passed |

One end-to-end run showed a compression as failed and did not fail again in 20 repeats. Its message matched a flaw found in the code: a finished job was reported as failed when the list of recent files could not be written. That is fixed and has its own test. The log of the failing run was gone, so the link is very likely but not proven.

### Large files, in the packaged app

Test PC: 8 logical processors, 32 GB of memory. The PDF is 305 MB with 49 full-page photos. Memory is the highest total of all Docly processes and counts shared memory more than once.

| Task | Time | Memory | Longest pause of the window |
|---|---|---|---|
| Open in the page editor, until the first thumbnail | 2.4 s | 1.7 GB | 41 ms |
| Compress (305 MB to 43 MB) | 50 s | 2.6 GB | 21 ms |
| Rotate all pages | 7 s | 1.5 GB | 32 ms |
| 60 photos of 12 megapixels to one PDF | 12 s | 1.5 GB | 98 ms |

A 1,500-page PDF is also opened, edited and saved in the end-to-end tests.

## Reports by phase

| Phase | Done | Bugs found and fixed | Still limited |
|---|---|---|---|
| 1. Research | Stack chosen; licences checked; downloads verified by SHA-256 | – | HEIC uses the patented HEVC codec |
| 2. Interface | All pages, three themes, drag and drop, settings | Overflow, focus ring and contrast details | – |
| 3. Core functions | Conversions, merge, split, page editor | Antivirus blocking the final rename; Word bullets not recognised | PDF to Word is a reconstruction; no OCR |
| 4. Advanced functions | Compress, stamps, protection, batches | Wrong password reported as success by qpdf; font crash in stamps | Stamps lack CJK and emoji |
| 5. Testing and polish | End-to-end and large-file tests | Slow thumbnails; unsaved edits lost on close; slow first file; shifted columns in Word; no recovery after an interface crash | – |
| 6. Packaging | App and installer built; the app tested | Two libraries failed once bundled; packaging failed on the icon's download marks | Not signed |

## Not tested

- **The installer.** `Docly-Setup-1.0.0.exe` was built but not run. Installing, shortcuts and uninstalling need a manual check.
- Dragging from the real Explorer. Tests send the same events, with real files.
- The Windows file dialogs themselves. Tests supply the answer they would give.
- Opening converted files in Microsoft Word. LibreOffice opens them correctly.
- Documents that link to a network share (`\\server\...`). Web links are tested: opening them contacts no server.
- An independent security review.
- Other PCs, Windows on Arm, screen readers, and high-contrast mode.
