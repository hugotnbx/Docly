package app.docly;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Answers every address that the page asks for. The pages live inside the app and nothing is ever loaded from a network:
 * the app has no permission to use one, and any address outside this site is refused here as well.
 */
final class Site {
  /** Android reserves this name for pages that come from an app. It does not exist on the internet. */
  static final String HOST = "appassets.androidplatform.net", START = "https://" + HOST + "/";
  private static final Map<String, String> TYPES = new HashMap<>();
  static {
    String[] all = { "html", "text/html", "js", "text/javascript", "css", "text/css", "wasm", "application/wasm", "png", "image/png", "ttf", "font/ttf", "txt", "text/plain", "ico", "image/x-icon" };
    for (int i = 0; i < all.length; i += 2) TYPES.put(all[i], all[i + 1]);
  }

  private final Context context;
  private final Received received;
  private final Map<String, String> headers = new HashMap<>();

  Site(Context context, Received received) throws IOException {
    this.context = context;
    this.received = received;
    headers.put("Content-Security-Policy", text(context.getAssets().open("web/csp.txt")));
    headers.put("X-Content-Type-Options", "nosniff");
    headers.put("Referrer-Policy", "no-referrer");
    headers.put("Cache-Control", "no-store");
  }

  static boolean owns(Uri uri) { return "https".equals(uri.getScheme()) && HOST.equals(uri.getAuthority()); }

  WebResourceResponse answer(WebResourceRequest request) {
    Uri uri = request.getUrl();
    if (!owns(uri)) return refuse(403, "Forbidden");
    List<String> path = uri.getPathSegments();
    try {
      if (path.size() == 2 && path.get(0).equals("received")) return document(received.address(path.get(1)));
      if (path.size() == 2 && path.get(0).equals("saved")) return document(Files.own(path.get(1)));
      String name = path.isEmpty() ? "index.html" : String.join("/", path), type = TYPES.get(name.substring(name.lastIndexOf('.') + 1));
      if (type == null || path.contains("..")) return refuse(404, "Not Found");
      return new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, 200, "OK", headers, context.getAssets().open("web/" + name));
    } catch (IOException | RuntimeException e) {
      return refuse(404, "Not Found");
    }
  }

  private WebResourceResponse document(Uri address) throws IOException {
    if (address == null) return refuse(404, "Not Found");
    InputStream in = context.getContentResolver().openInputStream(address);
    if (in == null) return refuse(404, "Not Found");
    String type = context.getContentResolver().getType(address);
    return new WebResourceResponse(type == null ? "application/octet-stream" : type, null, 200, "OK", headers, in);
  }

  private WebResourceResponse refuse(int code, String reason) {
    return new WebResourceResponse("text/plain", "utf-8", code, reason, headers, new ByteArrayInputStream(new byte[0]));
  }

  private static String text(InputStream in) throws IOException {
    try (in) {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] part = new byte[8192];
      for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
      return new String(out.toByteArray(), StandardCharsets.UTF_8).trim();
    }
  }
}
