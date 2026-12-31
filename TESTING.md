# Testing

| Command | What it checks | Time |
|---|---|---|
| `npm run typecheck` | Types in the engine, main process and tests | 10 s |
| `npm test` | Every operation on real files, checking the content of the results | 20–75 s |
| `npm run test:e2e` | The built app, driven through its interface | 1 min |
| `npm run test:packaged` | The packaged app, with no developer tools on its path | 1–2 min |

Run `npm run build` before the end-to-end tests and `npm run package` before the packaged tests. All tests use generated files and work inside `tests/.tmp`. Set `DOCLY_EXE` to test an installed copy instead of the unpacked build.

GitHub runs the first three on Windows Server 2025 and Ubuntu 24.04 at every push. Before a release is published, it also installs and tests each package.

## Results for 1.0.0 (31 December 2026)

| Suite | Windows | Ubuntu 24.04 |
|---|---|---|
| Type check | Pass | Pass |
| Unit and integration | 121 of 121 passed | 121 of 121 passed |
| End to end | 24 of 24 passed | 24 of 24 passed |
| Packaged app | 5 of 5 passed | 4 of 4 passed |
| Installer | Installs, creates shortcuts, passes the packaged tests, and uninstalls completely | `.deb` installs, passes the packaged tests and uninstalls. AppImage passes the packaged tests |

The packaged test that Linux skips reads the name and icon stored in `Docly.exe`.

One end-to-end run showed a compression as failed and did not fail again in 20 repeats. Its message matched a flaw found in the code: a finished job was reported as failed when the list of recent files could not be written. That is fixed and has its own test. The log of the failing run was gone, so the link is very likely but not proven.

### Annotate (added for 1.1.0)

The engine tests place text, pictures and drawings and measure where they appear in the saved PDF, on normal, turned and trimmed pages. The interface tests compare a screenshot of the page with the saved PDF. They also cover moving, resizing, undo, long text, dropped images, replacing the original, a 1,500-page document, typing straight after a click, styling part of a text, every font, and copying the document's text.

On Windows, 132 of 132 engine tests, 38 of 38 interface tests and 5 of 5 tests of the packaged app passed on 31 December 2026.

### Large files, in the packaged app

Test PC: Windows 11, 8 logical processors, 32 GB of memory. The PDF is 305 MB with 49 full-page photos. Memory is the highest total of all Docly processes and counts shared memory more than once.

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
| 6. Packaging | Windows installer, `.deb` and AppImage built and tested | Two libraries failed once bundled; packaging failed on the icon's download marks; the AppImage needed the outdated FUSE 2 | Not signed; the AppImage has no sandbox on Ubuntu 24.04 and later |

## Not tested

- The installer's own windows. The tests install silently, on Windows Server 2025 rather than Windows 11.
- Linux distributions other than Ubuntu 24.04, and Linux on a real desktop. The tests use a virtual screen.
- Annotating with a pen or a touch screen. The tests use a mouse.
- Dragging from the real Explorer or a Linux file manager. Tests send the same events, with real files.
- The system's file dialogs themselves. Tests supply the answer they would give.
- Opening converted files in Microsoft Word. LibreOffice opens them correctly.
- Documents that link to a network share (`\\server\...`). Web links are tested: opening them contacts no server.
- An independent security review.
- Other PCs, Arm processors, screen readers, and high-contrast mode.
