package app.docly;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import java.io.IOException;
import java.util.ArrayList;
import org.json.JSONArray;
import org.json.JSONException;

/** The few things that the page cannot do itself. mobile/bridge/native.ts describes them. Only pages of this app can load, so only they can call this. */
final class Bridge {
  private static final String TAG = "Docly";
  private final MainActivity activity;
  private final Files files;
  private final Received received;

  Bridge(MainActivity activity, Files files, Received received) { this.activity = activity; this.files = files; this.received = received; }

  private interface Work { String run() throws IOException; }
  /** An answer that begins with "!" explains a problem. */
  private static String attempt(Work work) {
    try { return work.run(); } catch (IOException | RuntimeException e) { Log.w(TAG, "Saving failed", e); return "!" + e; }
  }

  @JavascriptInterface public String version() { return activity.version(); }
  @JavascriptInterface public String freeName(String folder, String name, boolean isFolder) { return files.freeName(folder, name, isFolder); }
  @JavascriptInterface public String begin(String folder, String name) { return attempt(() -> files.begin(folder, name)); }
  @JavascriptInterface public String write(String id, String base64) { return attempt(() -> { files.write(id, Base64.decode(base64, Base64.DEFAULT)); return ""; }); }
  @JavascriptInterface public String finish(String id) { return attempt(() -> files.finish(id)); }
  @JavascriptInterface public void discard(String idOrAddress) { attempt(() -> { files.discard(idOrAddress); return ""; }); }
  @JavascriptInterface public boolean exists(String address) { return files.exists(address); }
  @JavascriptInterface public String received() { return received.take(); }
  @JavascriptInterface public void dark(boolean on) { activity.runOnUiThread(() -> activity.dark(on)); }
  @JavascriptInterface public void busy(boolean on) { activity.runOnUiThread(() -> activity.busy(on)); }
  @JavascriptInterface public void log(String text) { Log.i(TAG, text); }

  private boolean start(Intent intent) {
    try { activity.startActivity(intent); return true; } catch (ActivityNotFoundException | SecurityException e) { return false; }
  }

  @JavascriptInterface public boolean open(String address) {
    Uri uri = Files.own(address);
    return uri != null && start(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, files.type(uri)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
  }
  @JavascriptInterface public boolean openFolder(String folder) {
    String path = Files.path(folder);
    Uri uri = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:" + path.substring(0, path.length() - 1));
    return start(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, DocumentsContract.Document.MIME_TYPE_DIR).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
  }
  @JavascriptInterface public boolean share(String addresses) {
    ArrayList<Uri> list = new ArrayList<>();
    try {
      JSONArray all = new JSONArray(addresses);
      for (int i = 0; i < all.length(); i++) { Uri uri = Files.own(all.getString(i)); if (uri != null) list.add(uri); }
    } catch (JSONException e) { return false; }
    if (list.isEmpty()) return false;
    String type = files.type(list.get(0));
    for (Uri uri : list) if (!type.equals(files.type(uri))) type = "*/*";
    Intent send = new Intent(list.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE).setType(type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    if (list.size() == 1) send.putExtra(Intent.EXTRA_STREAM, list.get(0)); else send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, list);
    ClipData clip = ClipData.newRawUri(null, list.get(0));
    for (Uri uri : list.subList(1, list.size())) clip.addItem(new ClipData.Item(uri));
    send.setClipData(clip); // Passes on the permission to read the files.
    return start(Intent.createChooser(send, null));
  }
}
