package app.docly;

import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Files that other apps opened with Docly or shared with it. */
final class Received {
  private static final int MOST = 100;
  private final Context context;
  private final Map<String, Uri> addresses = new HashMap<>();
  private final List<String> waiting = new ArrayList<>();
  private int next = 1;

  Received(Context context) { this.context = context; }

  /** Remembers the files of an intent. True when there are any. */
  @SuppressWarnings("deprecation") // The replacement does not exist before Android 13.
  synchronized boolean add(Intent intent) {
    String action = intent == null ? null : intent.getAction();
    Set<Uri> found = new LinkedHashSet<>();
    if (Intent.ACTION_VIEW.equals(action)) found.add(intent.getData());
    if (Intent.ACTION_SEND.equals(action)) found.add(intent.getParcelableExtra(Intent.EXTRA_STREAM));
    if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
      List<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
      if (list != null) found.addAll(list);
      ClipData clip = intent.getClipData();
      for (int i = 0; found.isEmpty() && clip != null && i < clip.getItemCount(); i++) found.add(clip.getItemAt(i).getUri());
    }
    boolean any = false;
    for (Uri uri : found) {
      // Only documents that another app provides. A plain path could point into Docly's own private files.
      if (uri == null || !"content".equals(uri.getScheme()) || addresses.size() >= MOST) continue;
      String id = String.valueOf(next++);
      addresses.put(id, uri);
      waiting.add(id);
      any = true;
    }
    return any;
  }

  synchronized Uri address(String id) { return addresses.get(id); }

  /** The files that the page has not heard of yet, as a JSON list. */
  synchronized String take() {
    JSONArray list = new JSONArray();
    for (String id : waiting) {
      try { list.put(new JSONObject().put("id", id).put("name", name(addresses.get(id)))); } catch (JSONException e) { throw new IllegalStateException(e); }
    }
    waiting.clear();
    return list.toString();
  }

  private String name(Uri uri) {
    String name = null, type = null;
    try (Cursor c = context.getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
      if (c != null && c.moveToFirst() && !c.isNull(0)) name = c.getString(0);
    } catch (RuntimeException e) { /* Some apps do not tell the name. */ }
    try { type = context.getContentResolver().getType(uri); } catch (RuntimeException e) { /* Nor the type. */ }
    String ending = MimeTypeMap.getSingleton().getExtensionFromMimeType(type);
    if (name == null || name.trim().isEmpty()) name = "Document";
    return name.lastIndexOf('.') > 0 || ending == null ? name : name + "." + ending;
  }
}
