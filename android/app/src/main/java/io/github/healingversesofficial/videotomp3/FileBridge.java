package io.github.healingversesofficial.videotomp3;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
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
import java.nio.charset.StandardCharsets;

/**
 * Lets the page save and share finished files. For one file the page calls
 * {@link #begin}, waits for window.onAndroidFile("ready"), sends the contents
 * with {@link #write}, and calls {@link #end}. See app/js/save.js.
 */
final class FileBridge {
    private static final long DAY = 24 * 60 * 60 * 1000L;

    private final Activity activity;
    private final WebView web;
    // The page calls from its own thread, Android's screens answer on the main one.
    private OutputStream out;
    private Uri target;
    private File shared;
    private boolean askedForPlace;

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

    private synchronized void beginSharing(String name) {
        File all = new File(activity.getCacheDir(), "shared");
        long now = System.currentTimeMillis();
        // Another app may still be reading a recent one.
        deleteOlder(all, now - DAY);
        File folder = new File(all, String.valueOf(now));
        folder.mkdirs();
        File file = new File(folder, fitting(new File(name).getName()));
        try {
            out = new FileOutputStream(file);
            shared = file;
            tellPage("ready");
        } catch (IOException e) {
            tellPage("failed");
        }
    }

    private static void deleteOlder(File folder, long time) {
        File[] files = folder.listFiles();
        if (files == null) return;
        for (File file : files) {
            if (file.isDirectory()) deleteOlder(file, time);
            if (file.lastModified() < time) file.delete(); // a folder goes only once it is empty
        }
    }

    /** Shortens a name to the 255 bytes a file name can have, keeping its extension. */
    private static String fitting(String name) {
        int dot = Math.max(name.lastIndexOf('.'), 0);
        String base = name.substring(0, dot);
        String ext = name.substring(dot);
        while (!base.isEmpty() && (base + ext).getBytes(StandardCharsets.UTF_8).length > 255) {
            base = base.substring(0, base.offsetByCodePoints(base.length(), -1));
        }
        return base + ext;
    }

    private void askForPlace(String name) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(typeOf(name))
                .putExtra(Intent.EXTRA_TITLE, name);
        try {
            activity.startActivityForResult(intent, MainActivity.SAVE_FILE);
            askedForPlace = true;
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

    /** Returns false when this page never asked: the one that did is gone, with its file. */
    synchronized boolean onPlaceChosen(Uri uri) {
        boolean asked = askedForPlace;
        askedForPlace = false;
        if (uri == null) {
            tellPage("declined");
            return asked;
        }
        if (asked) {
            try {
                out = activity.getContentResolver().openOutputStream(uri, "wt");
            } catch (IOException | RuntimeException e) {
                out = null;
            }
            if (out != null) {
                target = uri;
                tellPage("ready");
                return true;
            }
            tellPage("failed");
        }
        // Android has already made an empty file there. One with contents is the person's own.
        if (isEmpty(uri)) delete(uri);
        return asked;
    }

    private boolean isEmpty(Uri uri) {
        String[] size = {OpenableColumns.SIZE};
        try (Cursor row = activity.getContentResolver().query(uri, size, null, null, null)) {
            return row != null && row.moveToFirst() && !row.isNull(0) && row.getLong(0) == 0;
        } catch (RuntimeException e) {
            return false;
        }
    }

    private void delete(Uri uri) {
        try {
            DocumentsContract.deleteDocument(activity.getContentResolver(), uri);
        } catch (IOException | RuntimeException e) {
            // The storage does not allow deleting; the person is still told of the failure.
        }
    }

    @JavascriptInterface
    public synchronized boolean write(String base64) {
        try {
            out.write(Base64.decode(base64, Base64.DEFAULT));
            return true;
        } catch (IOException | RuntimeException e) {
            return false; // most often the storage is full
        }
    }

    /** Finishes the file, or removes it when the page could not send all of it. */
    @JavascriptInterface
    public synchronized boolean end(boolean complete) {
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
            delete(place);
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
