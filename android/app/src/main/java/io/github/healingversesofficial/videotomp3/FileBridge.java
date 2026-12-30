package io.github.healingversesofficial.videotomp3;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Lets the page save and share finished files. For one file the page calls
 * {@link #begin}, waits for window.onAndroidFile("ready"), sends the contents
 * with {@link #write}, and calls {@link #end}. See app/js/save.js.
 */
final class FileBridge {
    private final Activity activity;
    private final WebView web;
    private volatile OutputStream out;
    private volatile Uri target;
    private volatile File shared;

    FileBridge(Activity activity, WebView web) {
        this.activity = activity;
        this.web = web;
    }

    @JavascriptInterface
    public void begin(String name, boolean share) {
        activity.runOnUiThread(() -> {
            if (share) beginSharing(name);
            else askForPlace(name);
        });
    }

    private void beginSharing(String name) {
        File folder = new File(activity.getCacheDir(), "shared");
        File[] old = folder.listFiles();
        if (old != null) for (File file : old) file.delete();
        folder.mkdirs();
        try {
            shared = new File(folder, new File(name).getName());
            out = new FileOutputStream(shared);
            tellPage("ready");
        } catch (IOException e) {
            tellPage("failed");
        }
    }

    private void askForPlace(String name) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(typeOf(name))
                .putExtra(Intent.EXTRA_TITLE, name);
        try {
            activity.startActivityForResult(intent, MainActivity.SAVE_FILE);
        } catch (ActivityNotFoundException e) {
            tellPage("failed");
        }
    }

    /** The type Android itself gives this extension: any other makes it add a second extension. */
    private static String typeOf(String name) {
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(java.util.Locale.ROOT);
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return type != null ? type : "application/octet-stream";
    }

    void onPlaceChosen(Uri uri) {
        if (uri == null) {
            tellPage("declined");
            return;
        }
        try {
            target = uri;
            out = activity.getContentResolver().openOutputStream(uri, "wt");
            tellPage(out != null ? "ready" : "failed");
        } catch (IOException | RuntimeException e) {
            tellPage("failed");
        }
    }

    @JavascriptInterface
    public boolean write(String base64) {
        try {
            out.write(Base64.decode(base64, Base64.DEFAULT));
            return true;
        } catch (IOException | RuntimeException e) {
            return false; // most often the storage is full
        }
    }

    /** Finishes the file, or removes it when the page could not send all of it. */
    @JavascriptInterface
    public boolean end(boolean complete) {
        boolean ok = complete;
        try {
            out.close();
        } catch (IOException | RuntimeException e) {
            ok = false;
        }
        File file = shared;
        Uri place = target;
        out = null;
        shared = null;
        target = null;
        if (file != null) {
            if (ok) activity.runOnUiThread(() -> share(file));
            else file.delete();
        } else if (!ok && place != null) {
            try {
                DocumentsContract.deleteDocument(activity.getContentResolver(), place);
            } catch (IOException | RuntimeException e) {
                // The storage does not allow deleting; the page still reports the failure.
            }
        }
        return ok;
    }

    private void share(File file) {
        Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".files", file);
        Intent send = new Intent(Intent.ACTION_SEND)
                .setType(typeOf(file.getName()))
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri(null, uri));
        activity.startActivity(Intent.createChooser(send, null));
    }

    @JavascriptInterface
    public void keepAwake(boolean on) {
        activity.runOnUiThread(() -> {
            if (on) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    private void tellPage(String state) {
        web.evaluateJavascript("window.onAndroidFile?.('" + state + "')", null);
    }
}
