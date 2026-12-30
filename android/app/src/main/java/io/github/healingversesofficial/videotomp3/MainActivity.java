package io.github.healingversesofficial.videotomp3;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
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
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

/** Shows the website packed into the app, and gives it a file picker. */
public class MainActivity extends Activity {
    private static final int PICK_FILES = 1;
    static final int SAVE_FILE = 2;

    private WebView web;
    private FileBridge files;
    private ValueCallback<Uri[]> picking;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // The engine needs WebAssembly SIMD, which came with version 91.
        if (webViewVersion() < 91) {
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
            // the whole app would close; instead it starts afresh and says why.
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                Toast.makeText(MainActivity.this, R.string.page_ended, Toast.LENGTH_LONG).show();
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
                        .putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"video/*", "audio/*"})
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
        View top = new View(this);
        View bottom = new View(this);
        top.setBackgroundResource(R.color.band);
        bottom.setBackgroundResource(R.color.dark);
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

    private static void setHeight(View view, int height) {
        view.getLayoutParams().height = height;
        view.requestLayout();
    }

    private static int webViewVersion() {
        try {
            String name = WebView.getCurrentWebViewPackage().versionName;
            return Integer.parseInt(name.substring(0, name.indexOf('.')));
        } catch (RuntimeException e) {
            return 0; // no WebView installed, or it is switched off
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == PICK_FILES && picking != null) {
            picking.onReceiveValue(result == RESULT_OK && data != null ? pickedFiles(data) : null);
            picking = null;
        } else if (request == SAVE_FILE && files != null) {
            files.onPlaceChosen(result == RESULT_OK && data != null ? data.getData() : null);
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
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
