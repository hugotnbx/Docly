package app.docly;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerWebSettings;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/** The window of Docly: a web view with the interface and the engine, both from the app itself. */
public final class MainActivity extends Activity {
  private static final String TAG = "Docly";
  private static final int CHOOSE = 1;
  /** The interface uses features that older versions of Android System WebView do not have. */
  private static final int OLDEST_WEBVIEW = 120;

  private FrameLayout frame;
  private WebView web;
  private Files files;
  private Received received;
  private ValueCallback<Uri[]> choosing;

  @SuppressWarnings("deprecation") // Android 15 and later always draw behind the bars. Before that, the window has to ask for it.
  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    frame = new FrameLayout(this);
    setContentView(frame);
    files = new Files(this);
    received = new Received(this);
    if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
    frame.setOnApplyWindowInsetsListener((v, insets) -> { avoidBars(v, insets); return insets; });
    if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
    if (state == null) received.add(getIntent());

    PackageInfo engine = WebView.getCurrentWebViewPackage();
    int version = engine == null ? 0 : number(engine.versionName);
    if (version < OLDEST_WEBVIEW) { explain(version); return; }
    try { start(new Site(this, received)); } catch (IOException e) { throw new IllegalStateException(e); }
  }

  private static int number(String version) {
    try { return Integer.parseInt(version.split("\\.")[0]); } catch (RuntimeException e) { return 0; }
  }

  private void explain(int version) {
    TextView text = new TextView(this);
    text.setText("Docly needs a newer version of Android System WebView.\n\nUpdate “Android System WebView” and “Google Chrome” in your app store, then open Docly again.\n\nInstalled: " + (version == 0 ? "none" : version) + ". Needed: " + OLDEST_WEBVIEW + ".");
    text.setGravity(Gravity.CENTER);
    text.setTextSize(17);
    int space = Math.round(32 * getResources().getDisplayMetrics().density);
    text.setPadding(space, space, space, space);
    frame.addView(text);
  }

  private void start(Site site) {
    WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
    web = new WebView(this);
    web.setBackgroundColor(Color.TRANSPARENT);
    web.setOverScrollMode(View.OVER_SCROLL_NEVER);
    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true); // Settings, signatures and the list of recent files. Private to this app.
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setGeolocationEnabled(false);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    settings.setSupportMultipleWindows(false);
    settings.setBlockNetworkLoads(true);
    settings.setTextZoom(100); // The layout has fixed sizes. Pages can be enlarged with two fingers.

    web.setWebViewClient(new WebViewClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) { return site.answer(request); }
      @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) { return !Site.owns(request.getUrl()); }
      @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        Log.w(TAG, "The page stopped. Crashed: " + detail.didCrash());
        close();
        if (!isFinishing()) recreate();
        return true;
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> done, FileChooserParams params) { return choose(done, params); }
    });
    ServiceWorkerController workers = ServiceWorkerController.getInstance();
    workers.setServiceWorkerClient(new ServiceWorkerClient() {
      @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) { return site.answer(request); }
    });
    ServiceWorkerWebSettings limits = workers.getServiceWorkerWebSettings();
    limits.setAllowContentAccess(false);
    limits.setAllowFileAccess(false);
    limits.setBlockNetworkLoads(true);

    web.addJavascriptInterface(new Bridge(this, files, received), "DoclyNative");
    frame.addView(web);
    web.loadUrl(Site.START);
  }

  // Files
  private boolean choose(ValueCallback<Uri[]> done, WebChromeClient.FileChooserParams params) {
    if (choosing != null) choosing.onReceiveValue(null);
    choosing = done;
    List<String> types = new ArrayList<>();
    for (String t : params.getAcceptTypes()) if (t.contains("/")) types.add(t);
    Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
        .setType(types.size() == 1 ? types.get(0) : "*/*")
        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
    if (types.size() > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
    try { startActivityForResult(pick, CHOOSE); return true; } catch (ActivityNotFoundException e) { choosing = null; return false; }
  }
  @Override protected void onActivityResult(int request, int result, Intent data) {
    if (request != CHOOSE || choosing == null) return;
    List<Uri> chosen = new ArrayList<>();
    if (result == RESULT_OK && data != null) {
      if (data.getClipData() != null) for (int i = 0; i < data.getClipData().getItemCount(); i++) chosen.add(data.getClipData().getItemAt(i).getUri());
      else if (data.getData() != null) chosen.add(data.getData());
    }
    choosing.onReceiveValue(chosen.isEmpty() ? null : chosen.toArray(new Uri[0]));
    choosing = null;
  }
  @Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    if (received.add(intent) && web != null) web.evaluateJavascript("window.doclyReceived && doclyReceived()", null);
  }

  // Window
  private void avoidBars(View v, WindowInsets insets) {
    if (Build.VERSION.SDK_INT < 30) return; // Older versions keep the window clear of the bars and the keyboard themselves.
    Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
    v.setPadding(i.left, i.top, i.right, i.bottom);
  }
  @SuppressWarnings("deprecation") // Android 15 and later ignore the bar colours: the bars are transparent there.
  void dark(boolean on) {
    int color = on ? 0xff1b1b24 : 0xffeff0f8;
    frame.setBackgroundColor(color);
    getWindow().setStatusBarColor(color);
    getWindow().setNavigationBarColor(color);
    if (Build.VERSION.SDK_INT >= 30) {
      int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
      WindowInsetsController bars = getWindow().getInsetsController();
      if (bars != null) bars.setSystemBarsAppearance(on ? 0 : light, light);
    } else getWindow().getDecorView().setSystemUiVisibility(on ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
  }
  void busy(boolean on) {
    if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
  }
  String version() {
    try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (PackageManager.NameNotFoundException e) { return ""; }
  }

  private void back() {
    if (web == null) { finish(); return; }
    // The open document stays in memory: Docly only moves to the background.
    web.evaluateJavascript("!!window.doclyBack && doclyBack()", handled -> { if (!"true".equals(handled)) moveTaskToBack(true); });
  }
  @SuppressWarnings("deprecation") // Android 12 and older.
  @Override public void onBackPressed() { back(); }

  private void close() {
    if (choosing != null) { choosing.onReceiveValue(null); choosing = null; }
    if (web != null) { frame.removeView(web); web.destroy(); web = null; }
    files.discardUnfinished();
    busy(false);
  }
  @Override protected void onDestroy() { close(); super.onDestroy(); }
}
