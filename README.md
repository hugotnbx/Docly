<p align="center"><img src="public/logo-320.png" width="120" alt="Docly logo"></p>
<h1 align="center">Docly</h1>
<p align="center">Convert files to and from PDF, and edit PDF pages, on your own computer.<br>No account, no upload, no internet connection needed.</p>

<p align="center"><img src=".github/images/home.png" width="820" alt="The Docly home page"></p>

## Download

| System | File | For |
|---|---|---|
| **Windows** | [**Docly-windows-x64-Setup-1.1.0.exe**](../../releases/download/v1.1.0/Docly-windows-x64-Setup-1.1.0.exe) | Windows 11, 64-bit |
| **Linux** | [**Docly-linux-x64-1.1.0.deb**](../../releases/download/v1.1.0/Docly-linux-x64-1.1.0.deb) | Ubuntu, Debian, Linux Mint and similar, 64-bit |
| **Linux** | [**Docly-linux-x64-1.1.0.AppImage**](../../releases/download/v1.1.0/Docly-linux-x64-1.1.0.AppImage) | Other distributions, 64-bit |

These links lead to the latest version. For older versions and release notes, see [**all releases**](../../releases). While this repository is private, you must be signed in to GitHub with access to it.

## Install

### Windows

1. Download `Docly-windows-x64-Setup-1.1.0.exe` and open it.
2. Windows may show "Windows protected your PC", because the installer is not signed. Choose **More info**, then **Run anyway**.
3. Follow the steps. Docly is installed for your user account only and needs no administrator rights.

To remove it, open **Settings › Apps › Installed apps**, find Docly and choose **Uninstall**.

### Ubuntu, Debian and Linux Mint

In the folder that contains the download, run:

```bash
sudo apt install ./Docly-linux-x64-1.1.0.deb
```

Docly then appears in your applications menu. To remove it, run `sudo apt remove docly`.

### Other Linux distributions

```bash
chmod +x Docly-linux-x64-1.1.0.AppImage
./Docly-linux-x64-1.1.0.AppImage
```

To remove it, delete the file.

- **On Ubuntu 24.04 or later, use the `.deb` file instead.** These versions block the sandbox that isolates the app's interface, so the AppImage runs without that protection. The `.deb` keeps it.
- **If you see a FUSE error,** install the `fuse3` package.

### Update

Docly does not update itself. Install the newer version over the old one; your settings are kept.

Each release includes `SHA256SUMS.txt`, so you can check that a download is intact.

## Features

| Area | Tools |
|---|---|
| Convert | Images to PDF, documents to PDF, PDF to images, PDF to Word, PDF to text |
| Organize | Page editor (reorder, rotate, delete, duplicate, insert, replace, extract), merge, split, rotate |
| Annotate | Read a PDF, copy its text, and add text in 15 fonts, images, pen and highlighter strokes, arrows and shapes anywhere on its pages |
| Optimize | Compress, with the size before and after |
| More tools | Watermark, page numbers, header and footer, document info, protect, unlock |

You can drop files anywhere, process many at once, follow each file, cancel, and retry the ones that failed. The theme follows the system, or can be set to light or dark.

**Your originals are safe.** Docly writes new files next to them and never replaces an existing file, unless you pick that file in the Save dialog of the page editor or Annotate and confirm.

### Supported formats

| Conversion | Formats | Quality |
|---|---|---|
| Images → PDF | JPG, PNG, WEBP, BMP, TIFF (all pages), GIF (first or all frames), HEIC/HEIF | Full |
| Documents → PDF | DOCX, XLSX, PPTX, ODT, ODS, ODP, RTF, TXT, CSV, and the older DOC, XLS, PPT | Good. The built-in LibreOffice does the conversion, so line breaks and fonts can differ from Microsoft Office |
| PDF → images | JPG, PNG, WEBP, TIFF | Full |
| PDF → text | TXT | Full, for PDFs that contain text |
| PDF → Word | DOCX | Partial. Text, headings, lists, tables with borders, pictures and column positions are rebuilt; complex layouts will differ |

### Known limits

- No text recognition (OCR): a scanned PDF has no text to extract or turn into Word.
- PDF files over 2 GB are refused.
- Annotations become part of the page when you save. They can no longer be moved or removed afterwards, so keep the original.
- Annotate offers the fonts that come with Docly, not those installed on your computer. Text is copied from one page at a time.
- Added text, watermarks, page numbers and headers cannot show Chinese, Japanese, Korean or emoji characters.
- Merging keeps the bookmarks of the first file only.
- Any edit invalidates a digital signature. Docly says so when it happens.
- HEIC uses the HEVC codec, which is covered by patents in some countries.

## Development

You need Node.js 24 on Windows 11 or 64-bit Linux. On Linux, `unzip` and `dpkg-deb` are also needed.

```bash
npm install
npm run vendor    # downloads qpdf and LibreOffice, and checks their SHA-256
npm start
```

| Command | Purpose |
|---|---|
| `npm run typecheck` | Type check |
| `npm test` | Unit and integration tests |
| `npm run test:e2e` | Drives the built app (run `npm run build` first) |
| `npm run package` | Builds the installers for the current system in `release` |
| `npm run test:packaged` | Drives the packaged app |

### Publish a new version

Docly uses [semantic versioning](https://semver.org): fixes raise the last number, new features the middle one, and breaking changes the first.

1. Describe the changes in [CHANGELOG.md](CHANGELOG.md), under a heading with the new version, such as `## 1.1.0`, and commit.
2. Run `npm version 1.1.0`. This updates `package.json` and the download links above, commits, and creates the tag `v1.1.0`.
3. Run `git push --follow-tags`.

GitHub then builds and tests the Windows and Linux versions, and publishes them under [Releases](../../releases) with the notes from the changelog. If a test fails, nothing is published.

More: [ARCHITECTURE.md](ARCHITECTURE.md) · [TESTING.md](TESTING.md) · [CHANGELOG.md](CHANGELOG.md)
