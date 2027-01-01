<p align="center"><img src="public/logo-320.png" width="120" alt="Docly logo"></p>
<h1 align="center">Docly</h1>
<p align="center">Convert files to and from PDF, edit, annotate and sign PDFs, make QR codes, recolour logos and cut out photos, on your own computer or phone.<br>No account, no upload. Everything works offline.</p>

<p align="center"><img src=".github/images/home.png" width="820" alt="The Docly home page"></p>

## Download

| System | File | For |
|---|---|---|
| **Windows** | [**Docly-windows-x64-Setup-1.4.0.exe**](../../releases/download/v1.4.0/Docly-windows-x64-Setup-1.4.0.exe) | Windows 11, 64-bit |
| **Linux** | [**Docly-linux-x64-1.4.0.deb**](../../releases/download/v1.4.0/Docly-linux-x64-1.4.0.deb) | Ubuntu, Debian, Linux Mint and similar, 64-bit |
| **Linux** | [**Docly-linux-x64-1.4.0.AppImage**](../../releases/download/v1.4.0/Docly-linux-x64-1.4.0.AppImage) | Other distributions, 64-bit |
| **Android** | [**Docly-android-1.4.0.apk**](../../releases/download/v1.4.0/Docly-android-1.4.0.apk) | Phones and tablets with Android 10 or later |

These links lead to the latest version. For older versions and release notes, see [**all releases**](../../releases).

## Install

### Windows

1. Download `Docly-windows-x64-Setup-1.4.0.exe` and open it.
2. Windows may show "Windows protected your PC", because the installer is not signed. Choose **More info**, then **Run anyway**.
3. Follow the steps. Docly is installed for your user account only and needs no administrator rights.

To remove it, open **Settings › Apps › Installed apps**, find Docly and choose **Uninstall**.

### Ubuntu, Debian and Linux Mint

In the folder that contains the download, run:

```bash
sudo apt install ./Docly-linux-x64-1.4.0.deb
```

Docly then appears in your applications menu. To remove it, run `sudo apt remove docly`.

### Other Linux distributions

```bash
chmod +x Docly-linux-x64-1.4.0.AppImage
./Docly-linux-x64-1.4.0.AppImage
```

To remove it, delete the file.

- **On Ubuntu 24.04 or later, use the `.deb` file instead.** These versions block the sandbox that isolates the app's interface, so the AppImage runs without that protection. The `.deb` keeps it.
- **If you see a FUSE error,** install the `fuse3` package.

### Android

1. On the phone, download `Docly-android-1.4.0.apk` and open it.
2. Android asks whether your browser may install apps, because Docly does not come from an app store. Allow it for this once.
3. Choose **Install**. Play Protect may add a warning about an unknown developer.

<p align="center"><img src=".github/images/android.png" width="700" alt="Docly on Android: the home page, drawing a signature, and the signature on a document"></p>

If Docly asks for a newer *Android System WebView*, update it in your app store. To remove Docly, hold its icon and choose **Uninstall**. Your files in `Download/Docly` stay.

### Update

Docly does not update itself. Install the newer version over the old one; your settings are kept.

Each release includes `SHA256SUMS.txt`, so you can check that a download is intact.

## Features

| Area | Tools |
|---|---|
| Convert | Images to PDF, documents to PDF, PDF to images, PDF to Word, PDF to text |
| Organize | Page editor (reorder, rotate, delete, duplicate, insert, replace, extract), merge, split, rotate |
| Annotate | Read a PDF, copy its text, and add text in 15 fonts, images, pen and highlighter strokes, arrows and shapes anywhere on its pages |
| Sign | Draw your signature, type your name, or use a photo of a signature on paper, and place it on any page |
| Optimize | Compress, with the size before and after |
| Photos | Remove the background of one or many photos, correct the result with a brush, and choose a transparent, coloured or picture background (Windows and Linux) |
| Logos | Separate a logo or flat drawing into elements, then recolour, move, resize, rotate, group or delete each one. Save as transparent PNG, SVG or PDF |
| QR codes | Codes for links, text, Wi-Fi, contacts, e-mail and phone numbers, with your colours and logo, as PNG, SVG or PDF. Kept in a list to change or reuse |
| More tools | Watermark, page numbers, header and footer, document info, protect, unlock |

You can drop files anywhere, process many at once, follow each file, cancel, and retry the ones that failed. The theme follows the system, or can be set to light or dark.

**Your originals are safe.** Docly writes new files next to them and never replaces an existing file, unless you pick that file in the Save dialog of the page editor or Annotate and confirm.

**Removing backgrounds needs one download.** The AI model (179 MB, from GitHub) is not in the installer. Docly downloads it when you press **Download** in that tool, and checks that it is the right file. After that, the tool works offline. Your photos never leave your computer, and you can remove the model in Settings.

### On Android

The Android version has the same tools and the same engine, with these differences:

- Word, Excel, PowerPoint, OpenDocument and text files cannot be converted to PDF. That needs LibreOffice, which has no version for this.
- Backgrounds of photos cannot be removed. The AI needs more memory than an app on a phone gets.
- New files are always saved in `Download/Docly`. From there you can share them.
- PDFs and images can be opened or shared from other apps with Docly.
- Docly has no permission to use the internet, or to look at your other files.

### Supported formats

| Conversion | Formats | Quality |
|---|---|---|
| Images → PDF | JPG, PNG, WEBP, BMP, TIFF (all pages), GIF (first or all frames), HEIC/HEIF | Full |
| Documents → PDF | DOCX, XLSX, PPTX, ODT, ODS, ODP, RTF, TXT, CSV, and the older DOC, XLS, PPT | Good. The built-in LibreOffice does the conversion, so line breaks and fonts can differ from Microsoft Office |
| PDF → images | JPG, PNG, WEBP, TIFF | Full |
| Photo → photo without background | From all image formats above, to PNG, WEBP or JPG | Good with a clear subject. Hair, glass and busy scenes may need the brush |
| Logo → separate elements | From all image formats above and SVG, to PNG, SVG or PDF | Good for flat drawings. Gradients become one element; photos are not suited |
| PDF → text | TXT | Full, for PDFs that contain text |
| PDF → Word | DOCX | Partial. Text, headings, lists, tables with borders, pictures and column positions are rebuilt; complex layouts will differ |

### Known limits

- No text recognition (OCR): a scanned PDF has no text to extract or turn into Word.
- PDF files over 2 GB are refused.
- A signature is a picture on the page. It is not a digital signature with a certificate, so it does not prove who signed or that the document is unchanged.
- Annotations and signatures become part of the page when you save. They can no longer be moved or removed afterwards, so keep the original.
- Annotate offers the fonts that come with Docly, not those installed on your computer. Text is copied from one page at a time.
- Added text, watermarks, page numbers and headers cannot show Chinese, Japanese, Korean or emoji characters.
- Merging keeps the bookmarks of the first file only.
- Any edit invalidates a digital signature. Docly says so when it happens.
- A QR code holds its content itself. Changing or deleting it in Docly does not affect copies you already printed or shared. An image cannot be put in a code; link to it instead.
- Edit logo finds elements by their colour and shape. Text becomes shapes: it can be recoloured and moved, but not retyped. What an element covered is not in the picture, so the element below simply continues there. Shadows, textures and poor JPGs give more elements than you may want; the **Detail** slider helps.
- Removing backgrounds uses about 850 MB of memory while it works. Photos can have up to 100 megapixels.
- HEIC uses the HEVC codec, which is covered by patents in some countries.

## Development

You need Node.js 24 on Windows 11 or 64-bit Linux. On Linux, `unzip` and `dpkg-deb` are also needed.

```bash
npm install
npm run vendor    # downloads qpdf and LibreOffice, and checks their SHA-256
npm start
```

The Android app also needs Java 17 or later and the Android SDK (platform 36, build tools 36), found through `JAVA_HOME` and `ANDROID_HOME`.

| Command | Purpose |
|---|---|
| `npm run typecheck` | Type check |
| `npm test` | Unit and integration tests |
| `npm run test:e2e` | Drives the built app (run `npm run build` first) |
| `npm run package` | Builds the installers for the current system in `release` |
| `npm run test:packaged` | Drives the packaged app |
| `npm run build:mobile` | Builds the pages and the engine of the Android app |
| `npm run test:mobile` | Tests them in a browser window the size of a phone |
| `npm run package:android` | Builds the APK in `release`. Needs the [signing key](ARCHITECTURE.md#android) |
| `npm run test:android` | Drives the app on an emulator (run `node scripts/build-android.mjs --debug` first) |

### Publish a new version

Docly uses [semantic versioning](https://semver.org): fixes raise the last number, new features the middle one, and breaking changes the first.

1. Describe the changes in [CHANGELOG.md](CHANGELOG.md), under a heading with the new version, such as `## 1.3.0`, and commit.
2. Run `npm version 1.3.0`. This updates `package.json` and the download links above, commits, and creates the tag `v1.3.0`.
3. Run `git push --follow-tags`.

GitHub then builds and tests the Windows, Linux and Android versions, and publishes them under [Releases](../../releases) with the notes from the changelog. If a test fails, nothing is published.

More: [ARCHITECTURE.md](ARCHITECTURE.md) · [TESTING.md](TESTING.md) · [CHANGELOG.md](CHANGELOG.md)
