package io.github.healingversesofficial.videotomp3;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Map;

/** Answers every request of the page from the files inside the app. */
final class SiteFiles {
    /** Reserved by Google for this use, so it can never be a real website. */
    static final String HOST = "appassets.androidplatform.net";

    private static final Map<String, String> TYPES = Map.of(
            "html", "text/html", "js", "text/javascript", "css", "text/css",
            "json", "application/json", "webmanifest", "application/manifest+json",
            "wasm", "application/wasm", "svg", "image/svg+xml", "png", "image/png", "woff2", "font/woff2");

    private SiteFiles() {}

    static WebResourceResponse answer(AssetManager assets, Uri url) {
        String scheme = url.getScheme();
        if ("blob".equals(scheme) || "data".equals(scheme)) return null;
        String path = url.getPath();
        if (HOST.equals(url.getHost()) && path != null) {
            String type = TYPES.get(path.substring(path.lastIndexOf('.') + 1));
            try {
                if (type != null) return new WebResourceResponse(type, "utf-8", assets.open("www" + path));
            } catch (IOException e) {
                // Falls through to "not found".
            }
        }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
    }
}
