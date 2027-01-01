# Testing

| Command | What it checks | Time |
|---|---|---|
| `npm run typecheck` | Types in the engine, main process and tests | 10 s |
| `npm test` | Every operation on real files, checking the content of the results | 20–75 s |
| `npm run test:e2e` | The built app, driven through its interface | 1 min |
| `npm run test:packaged` | The packaged app, with no developer tools on its path | 1–2 min |
| `npm run test:mobile` | The Android engine and pages in a browser window the size of a phone | 1–2 min |
| `npm run test:android` | The Android app on an emulator, driven with real taps | 2–3 min |

Run `npm run build` before the end-to-end tests and `npm run package` before the packaged tests. All tests use generated files and work inside `tests/.tmp`. Only one uses the internet: the packaged test that downloads the AI model (179 MB) as a user would. Set `DOCLY_EXE` to test an installed copy instead of the unpacked build.

`npm run test:mobile` needs `npm run build:mobile` first. `npm run test:android` needs a running emulator and `node scripts/build-android.mjs --debug`. It refuses to use a real phone, and deletes nothing on the device.

GitHub runs the first three on Windows Server 2025 and Ubuntu 24.04 at every push, and the mobile tests on Ubuntu. Before a release is published, it also installs and tests each package.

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

### Sign and Android (added for 1.2.0)

Results of 1.2.1 on Windows 11, 1 January 2027:

| Suite | Result |
|---|---|
| Unit and integration | 140 of 140 passed |
| End to end | 43 of 43 passed |
| Packaged app | 5 of 5 passed |
| Android engine in a browser: the same tests as on the desktop, without Office conversions | 121 of 121 passed |
| Android pages at the size of a phone | 10 of 10 passed |
| Android app on an emulator (Android 16, web view 133) | 9 of 9 passed |

The emulator tests choose files with the picker of the system, type with the screen keyboard, sign with a finger, share from the Files app, use the back button, rotate the screen, stop and crash the app, and run every tool once. Two photos of 48 megapixels became a PDF in 3 seconds on the emulator; a phone takes longer.

The emulator showed a fault that the browser tests could not: after a quick stroke, the next tap was lost 76 times out of 90, because the web view took the stroke for a flick that scrolls. After the correction none of 90 was lost, and a test watches over it.

Version 1.2.0 had fields in dialogs that could not be clicked, which the tests missed because they filled them directly. The tests of dialogs now click and type as a person does. That showed a second fault: a password dialog that was closed did not open again, and a third: a password typed very fast was ignored.

One fault is not explained: on Windows, one of three Office files once failed to convert in the packaged app, while other tests were running. It did not come back in 12 further runs, alone, under load or from fresh copies. The packaged tests now print the error that Docly logged.

### QR codes and Remove background (added for 1.3.0)

Results on Windows 11, 1 January 2027:

| Suite | Result |
|---|---|
| Unit and integration | 182 of 182 passed |
| End to end | 52 of 52 passed |
| Packaged app | 8 of 8 passed |
| Android engine in a browser | 144 of 144 passed |
| Android pages at the size of a phone | 11 of 11 passed |
| Android app on an emulator | 10 of 10 passed |

QR codes are read back with a library that Docly does not use (jsQR): from the screen, and from the saved PNG, SVG and PDF, with and without a logo and colours.

Most tests of Remove background use a tiny model that the tests make themselves, and a server on the same computer that plays the part of GitHub. They check that nothing is downloaded before the user asks, that the request holds no cookies or details, that a wrong or interrupted download is refused and removed, and that the saved photo matches the screen after corrections with the brush. One test of the packaged app downloads the real model and cuts out a drawn ball. Four real photos were also cut out and looked at by eye: about one second each, with 0.85 GB of memory at most. Three came out clean; the one of plants in front of other plants did not.

Another test lists what is inside the package. It was added because a wrong line in the build settings made the packager collect the whole project folder, signing key included. That build stopped with an error and was never published.

### Edit logo (added for 1.4.0)

Results on Windows 11, 1 January 2027:

| Suite | Result |
|---|---|
| Unit and integration | 199 of 199 passed |
| End to end | 57 of 57 passed |
| Packaged app | 9 of 9 passed |
| Android engine in a browser | 160 of 160 passed |
| Android pages at the size of a phone | 12 of 12 passed |
| Android app on an emulator | 11 of 11 passed |

The engine tests separate a drawn sign with known shapes: sharp, at 40% of its size, and as a JPG of quality 70. Every time they expect exactly those shapes, in the right colours and with their edges in the right place. They also cover gradients, transparency, the five levels of detail, a picture that is not a logo, and files saved as PNG, SVG and PDF, whose pixels are checked. The same tests run in the Android engine. The interface tests compare the colours on screen after every change, and the saved files with them.

One run on the emulator, while all engine tests kept the computer busy, failed 2 of 11: after the app was stopped by force, a new QR code was gone, and the signature dialog did not open as expected. Alone, all 11 passed. Measured separately, the web view kept what was saved one second before a forced stop when the computer was idle, but lost it once after half a second under heavy load. That explains the lost QR code; the signature dialog is not fully explained. Saved signatures, QR codes and settings on Android have been stored in this way since 1.2.0.

These tests showed several faults during development: blurred edges that became elements, a shift of half a pixel when small pictures were enlarged, and an element that disappeared below the background.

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
- Docly on a real phone or tablet, and on Android 10 to 15. The emulator runs Android 16.
- Android phones with little memory, and very large PDFs on Android.
- Annotating or signing with a pen.
- Dragging from the real Explorer or a Linux file manager. Tests send the same events, with real files.
- The system's file dialogs themselves. Tests supply the answer they would give.
- Opening converted files in Microsoft Word. LibreOffice opens them correctly.
- QR codes with the camera of a real phone. Their text follows the usual formats for Wi-Fi, contacts and e-mail, but each phone decides what it does with them.
- Edit logo with many kinds of real logos. The samples are drawn by the tests, apart from Docly's own logo.
- Removing backgrounds on computers with less than 8 GB of memory, and how well it works on many kinds of photos.
- Documents that link to a network share (`\\server\...`). Web links are tested: opening them contacts no server.
- An independent security review.
- Other PCs, Arm processors, screen readers, and high-contrast mode.
