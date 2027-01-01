# Changelog

## 1.4.0

### Added
- Edit logo: open a logo, icon or flat drawing, and Docly separates it into elements on layers of their own. Change the colour of one element, or replace a colour everywhere. Move, resize, rotate, reorder, group, duplicate, hide and delete elements, cut one out of another, and fill holes. Save the logo or only some of its elements as a transparent PNG, as SVG or as PDF. An SVG saved by Docly can be opened again to continue. Everything happens on your device, without AI and without a download.

## 1.3.0

### Added
- QR codes: make codes for links, text, Wi-Fi, contacts, e-mail and phone numbers, with your own colours and a logo. Save them as PNG, SVG or PDF. Your codes stay in a list on your device, where you can change, duplicate and delete them. They never expire, because the content is in the code itself. For the same reason, a code that is already printed cannot be changed or switched off.
- Remove background, on Windows and Linux: cut people, animals and objects out of one or many photos. Make the background transparent, give it a colour, or use another picture. A brush removes or brings back what the AI got wrong. The AI runs on your computer: Docly downloads its model once (179 MB, from GitHub) when you ask for it, and never sends your photos anywhere.

## 1.2.1

### Fixed
- Fields in dialogs can now be clicked and typed in: the name for a typed signature, and the password of a protected PDF in the page editor and Annotate.
- The password dialog opens again after it was closed without a password.
- A password that is typed very fast, as a password manager does, is no longer ignored.

## 1.2.0

### Added
- Sign PDF: draw a signature, type your name in one of four handwritten styles, or use a photo of a signature on paper. Place it on any page, move it, resize it and change its colour. Docly can remember signatures on your device; on a computer they are stored encrypted, which on Linux needs a keyring such as GNOME Keyring or KWallet. A signature is a picture on the page, not a digital signature with a certificate.
- Docly for Android 10 and later, as an APK. It has every tool except the conversion of Office and text documents, works without internet access, and opens PDFs and images that other apps share.

### Fixed
- Files that cannot be used are now explained when they are chosen on the Home page or opened from another app, instead of being ignored.

## 1.1.0

### Added
- Annotate PDF: read a document page by page, and add text, images, pen and highlighter strokes, lines, arrows, rectangles and ellipses anywhere on it. Everything you add can be moved, resized, restyled and undone until you save. The original content is not redrawn.
- 15 fonts for added text. Any part of a text can have its own font, size, colour, bold and italic.
- The text of a PDF can be selected and copied in Annotate, unless its author forbids copying.

### Changed
- Text in the app can be selected with the mouse and copied.
- Activity shows the 20 latest results, and older ones on request. The saved list of recent files keeps 10 entries instead of 30.
- The names of the installers contain the version.

## 1.0.0

First release.

### Added
- Conversions: images, Office, OpenDocument and text files to PDF; PDF to images, Word and text.
- Page editor with drag and drop, multiple selection, undo and redo, viewer and zoom.
- Merge, split, rotate, compress, watermark, page numbers, header and footer, document info, protect and unlock.
- Batches with progress, cancel and retry per file; activity and recent files.
- Light and dark themes, or the same as the system.
- Windows installer, and `.deb` and AppImage packages for Linux. None needs other software.

### Fixed before release
- Large PDFs in the editor showed no thumbnails until all pages were rendered. They now appear one by one.
- Closing the window lost unsaved page edits without asking.
- The first file opened after startup waited for the engine to start. The engines now start with the window.
- A finished job could be shown as failed when Windows briefly blocked the list of recent files.
- PDF to Word moved values into the wrong column in tables without borders.
- The window stayed blank if the interface process crashed. It now reloads.
