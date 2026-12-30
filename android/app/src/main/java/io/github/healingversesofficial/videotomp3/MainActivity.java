package io.github.healingversesofficial.videotomp3;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Shows the website packed into the app, and gives it a file picker. */
public class MainActivity extends Activity {
    private static final int PICK_FILES = 1;
    static final int SAVE_FILE = 2;

    /** The page was lost with its files, and the person has not been told yet. */
    private static boolean pageLost;

    private WebView web;
    private View top;
    private View bottom;
    private FileBridge files;
    private ValueCallback<Uri[]> picking;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // The page needs AbortSignal.throwIfAborted, which came with version 100.
        if (webViewVersion() < 100) {
            Toast.makeText(this, R.string.old_webview, Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        web = new WebView(this);
        files = new FileBridge(this, web);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.addJavascriptInterface(files, "AndroidApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return SiteFiles.answer(getAssets(), request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !SiteFiles.HOST.equals(request.getUrl().getHost());
            }

            // Android ends the page's process when memory runs out. Without this
            // the whole app would close; instead it starts afresh. The message
            // waits for onResume, as Android drops those from the background.
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                pageLost = true;
                recreate();
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picking != null) picking.onReceiveValue(null);
                picking = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*")
                        .putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"video/*", "audio/*",
                                // What Android calls .rmvb and types it does not know, such as .vob.
                                "application/vnd.rn-realmedia", "application/vnd.rn-realmedia-vbr", "application/octet-stream"})
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(intent, PICK_FILES);
                } catch (ActivityNotFoundException e) {
                    picking = null;
                    return false;
                }
                return true;
            }
        });

        // Coloured strips behind the system bars, with the page between them.
        top = new View(this);
        bottom = new View(this);
        colourStrips();
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.addView(top, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0));
        root.addView(web, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        root.addView(bottom, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0));
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                setHeight(top, bars.top);
                setHeight(bottom, bars.bottom);
                view.setPadding(bars.left, 0, bars.right, 0);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);

        // Back leaves the app but keeps a running conversion and unsaved files.
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, () -> moveTaskToBack(true));
        }
        web.loadUrl("https://" + SiteFiles.HOST + "/index.html");
    }

    @SuppressLint("GestureBackNavigation") // Android 12 and older; newer versions use the callback above.
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        moveTaskToBack(true);
    }

    private void colourStrips() {
        top.setBackgroundColor(getColor(R.color.band));
        bottom.setBackgroundColor(getColor(R.color.dark));
    }

    @Override
    public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        if (web == null) return;
        // The WebView reads light or dark from the theme.
        getTheme().applyStyle(R.style.App, true);
        colourStrips();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pageLost && web != null) Toast.makeText(this, R.string.page_ended, Toast.LENGTH_LONG).show();
        pageLost = false;
    }

    private static void setHeight(View view, int height) {
        view.getLayoutParams().height = height;
        view.requestLayout();
    }

    /** The Chromium version. The package's own version is no use: Huawei numbers its WebView differently. */
    private int webViewVersion() {
        try {
            Matcher version = Pattern.compile("Chrome/(\\d+)").matcher(WebSettings.getDefaultUserAgent(this));
            return version.find() ? Integer.parseInt(version.group(1)) : 0;
        } catch (RuntimeException e) {
            return 0; // no WebView installed, or it is switched off
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        // The page that asked can be gone by now, if memory ran out behind Android's screen.
        boolean chosen = result == RESULT_OK && data != null;
        if (request == PICK_FILES) {
            if (picking != null) picking.onReceiveValue(chosen ? pickedFiles(data) : null);
            else if (chosen) pageLost = true;
            picking = null;
        } else if (request == SAVE_FILE && files != null) {
            if (!files.onPlaceChosen(chosen ? data.getData() : null) && chosen) pageLost = true;
        }
    }

    private static Uri[] pickedFiles(Intent data) {
        ClipData many = data.getClipData();
        if (many == null) return data.getData() == null ? null : new Uri[] {data.getData()};
        Uri[] uris = new Uri[many.getItemCount()];
        for (int i = 0; i < uris.length; i++) uris[i] = many.getItemAt(i).getUri();
        return uris;
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
            files.end(false); // removes a file the page was still writing
        }
        super.onDestroy();
    }
}
