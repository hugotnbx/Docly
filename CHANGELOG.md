# Changelog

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
