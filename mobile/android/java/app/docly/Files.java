package app.docly;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Saves results in Download/Docly through the media store of Android. An app needs no permission for files it makes itself. */
final class Files {
  private static final Uri DOWNLOADS = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
  static final String FOLDER = Environment.DIRECTORY_DOWNLOADS + "/Docly";

  private static final class Unfinished {
    final Uri address; final OutputStream out;
    Unfinished(Uri address, OutputStream out) { this.address = address; this.out = out; }
  }
  private final ContentResolver resolver;
  private final Map<String, Unfinished> open = new HashMap<>();
  private int next = 1;

  Files(Context context) { resolver = context.getContentResolver(); }

  /** The page can only name downloads, not any other content on the device. */
  static Uri own(String address) {
    Uri uri = Uri.parse(address);
    try { return ContentUris.withAppendedId(DOWNLOADS, ContentUris.parseId(uri)).equals(uri) ? uri : null; } catch (RuntimeException e) { return null; }
  }

  private static String safe(String name) {
    String clean = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
    if (clean.isEmpty() || clean.startsWith(".")) clean = "_" + clean;
    return clean;
  }
  static String path(String folder) { return FOLDER + (folder.isEmpty() ? "" : "/" + safe(folder)) + "/"; }

  private boolean any(String where, String... values) {
    try (Cursor c = resolver.query(DOWNLOADS, new String[] { MediaStore.Downloads._ID }, where, values, null)) { return c != null && c.moveToFirst(); }
  }

  String freeName(String folder, String name, boolean isFolder) {
    String wanted = safe(name);
    int dot = isFolder ? -1 : wanted.lastIndexOf('.');
    String base = dot > 0 ? wanted.substring(0, dot) : wanted, ending = dot > 0 ? wanted.substring(dot) : "";
    for (int i = 1; ; i++) {
      String candidate = i == 1 ? wanted : base + " (" + i + ")" + ending;
      boolean taken = isFolder
          ? any(MediaStore.Downloads.RELATIVE_PATH + "=?", path(candidate))
          : any(MediaStore.Downloads.RELATIVE_PATH + "=? AND " + MediaStore.Downloads.DISPLAY_NAME + "=?", path(folder), candidate);
      if (!taken) return candidate;
    }
  }

  synchronized String begin(String folder, String name) throws IOException {
    String clean = safe(name), type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(clean.substring(clean.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT));
    ContentValues values = new ContentValues();
    values.put(MediaStore.Downloads.DISPLAY_NAME, clean);
    values.put(MediaStore.Downloads.RELATIVE_PATH, path(folder));
    values.put(MediaStore.Downloads.MIME_TYPE, type == null ? "application/octet-stream" : type);
    values.put(MediaStore.Downloads.IS_PENDING, 1); // Other apps do not see it until it is complete.
    Uri address = resolver.insert(DOWNLOADS, values);
    if (address == null) throw new IOException("The media store did not accept the file");
    OutputStream out;
    try {
      out = resolver.openOutputStream(address, "w");
      if (out == null) throw new FileNotFoundException(address.toString());
    } catch (IOException | RuntimeException e) { resolver.delete(address, null, null); throw e; }
    String id = String.valueOf(next++);
    open.put(id, new Unfinished(address, out));
    return id;
  }

  private Unfinished unfinished(String id) throws IOException {
    Unfinished file = open.get(id);
    if (file == null) throw new IOException("This file is not being written");
    return file;
  }
  synchronized void write(String id, byte[] data) throws IOException { unfinished(id).out.write(data); }

  synchronized String finish(String id) throws IOException {
    Unfinished file = unfinished(id);
    file.out.close();
    ContentValues values = new ContentValues();
    values.put(MediaStore.Downloads.IS_PENDING, 0);
    resolver.update(file.address, values, null, null);
    open.remove(id);
    return file.address.toString();
  }

  synchronized void discard(String idOrAddress) {
    Unfinished file = open.remove(idOrAddress);
    if (file != null) try { file.out.close(); } catch (IOException e) { /* It is deleted next. */ }
    Uri address = file == null ? own(idOrAddress) : file.address;
    if (address != null) resolver.delete(address, null, null);
  }
  /** When the page is gone, nobody will finish these. */
  synchronized void discardUnfinished() { for (String id : open.keySet().toArray(new String[0])) discard(id); }

  boolean exists(String address) {
    Uri uri = own(address);
    if (uri == null) return false;
    try (var file = resolver.openFileDescriptor(uri, "r")) { return file != null; } catch (IOException | RuntimeException e) { return false; }
  }
  String type(Uri address) { String t = resolver.getType(address); return t == null ? "*/*" : t; }
}
