package com.omorfotechlabs.tariro.studio;

import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Plain HTTP requests from the app's native side, for the phone-camera link: the phone sends its
 * camera's pictures to Tariro Studio on a computer on the same Wi-Fi or hotspot (http://, a local
 * address). The web view refuses such requests from the app's secure page (mixed content and local
 * network checks), so they go through Java instead. Only http and https URLs; nothing is stored.
 */
@CapacitorPlugin(name = "TariroNet")
public class TariroNetPlugin extends Plugin {
    /** A few requests at once (a ping and pictures); never on the plugin's own thread. */
    private final ExecutorService pool = Executors.newFixedThreadPool(3);

    @PluginMethod
    public void request(PluginCall call) {
        String url = call.getString("url", "");
        String method = call.getString("method", "GET");
        String data = call.getString("data", null);
        String contentType = call.getString("contentType", "application/octet-stream");
        int timeout = call.getInt("timeout", 8000);
        if (!(url.startsWith("http://") || url.startsWith("https://")) || !("GET".equals(method) || "POST".equals(method))) {
            call.reject("Only GET and POST to http(s) addresses.");
            return;
        }
        pool.execute(() -> {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(timeout);
                c.setReadTimeout(timeout);
                c.setRequestMethod(method);
                c.setUseCaches(false);
                if ("POST".equals(method)) {
                    byte[] body = data != null ? Base64.decode(data, Base64.DEFAULT) : new byte[0];
                    c.setDoOutput(true);
                    c.setFixedLengthStreamingMode(body.length);
                    c.setRequestProperty("Content-Type", contentType);
                    try (OutputStream out = c.getOutputStream()) {
                        out.write(body);
                    }
                }
                int status = c.getResponseCode();
                InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                if (in != null) {
                    byte[] chunk = new byte[4096];
                    for (int n; (n = in.read(chunk)) > 0 && buf.size() < 65536; ) buf.write(chunk, 0, n);
                    in.close();
                }
                JSObject r = new JSObject();
                r.put("status", status);
                r.put("text", buf.toString("UTF-8"));
                call.resolve(r);
            } catch (Exception e) {
                call.reject(e.getClass().getSimpleName() + (e.getMessage() != null ? ": " + e.getMessage() : ""));
            } finally {
                if (c != null) c.disconnect();
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        pool.shutdownNow();
    }
}
