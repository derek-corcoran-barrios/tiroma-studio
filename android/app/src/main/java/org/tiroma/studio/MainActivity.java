package org.tiroma.studio;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintManager;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.webkit.*;
import android.widget.TextView;
import android.widget.Toast;

import com.chaquo.python.PyObject;
import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;

import java.io.*;
import java.util.*;
import java.util.concurrent.*;

public final class MainActivity extends Activity {
    private static final int OPEN = 1, SAVE = 2;
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private final Map<String, File> staged = new ConcurrentHashMap<>();
    private File outgoing;
    private ValueCallback<Uri[]> choosing;
    private WebView view;
    private PyObject backend;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        TextView welcome = new TextView(this);
        welcome.setBackgroundColor(Color.rgb(32, 56, 44));
        welcome.setTextColor(Color.rgb(250, 232, 194));
        welcome.setGravity(Gravity.CENTER);
        welcome.setTextSize(24);
        welcome.setText("Tiróma Studio");
        setContentView(welcome);
        worker.execute(() -> {
            try {
                if (!Python.isStarted()) Python.start(new AndroidPlatform(getApplication()));
                backend = Python.getInstance().getModule("mobile");
                backend.callAttr("start", new File(getFilesDir(), "library").getAbsolutePath());
                runOnUiThread(() -> { if (!isDestroyed()) openStudio(); });
            } catch (Exception error) {
                Log.e("Tiroma", "Startup failed", error);
                runOnUiThread(() -> welcome.setText("Studio could not start. Check free space and restart the app."));
            }
        });
        worker.scheduleWithFixedDelay(() -> {
            if (backend == null) return;
            try { backend.callAttr("backup"); }
            catch (Exception error) { notifyUser("Automatic backup failed. Check storage in Settings."); }
        }, 10, 45, TimeUnit.SECONDS);
    }

    private void openStudio() {
        view = new WebView(this);
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);
        view.setBackgroundColor(Color.rgb(32, 56, 44));
        view.setFitsSystemWindows(true);
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            view.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets safe = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                        | android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                v.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return android.view.WindowInsets.CONSUMED;
            });
        }
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setBlockNetworkLoads(true);
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                return handle(req);
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError error) {
                if (req.isForMainFrame()) notifyUser("Could not open Studio. Please restart the app.");
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> result, FileChooserParams opts) {
                if (choosing != null) choosing.onReceiveValue(null);
                choosing = result;
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
                pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, opts.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                startActivityForResult(pick, OPEN);
                return true;
            }
        });
        view.addJavascriptInterface(new Documents(), "TiromaAndroid");
        setContentView(view);
        view.loadUrl("https://localhost/");
    }

    private WebResourceResponse handle(WebResourceRequest req) {
        Uri uri = req.getUrl();
        if (!"https".equals(uri.getScheme()) || !"localhost".equals(uri.getAuthority()))
            return new WebResourceResponse("text/plain", "UTF-8", null);
        String path = uri.getEncodedPath();
        if (uri.getEncodedQuery() != null) path += "?" + uri.getEncodedQuery();
        String bodyId = "", type = "";
        for (Map.Entry<String,String> header : req.getRequestHeaders().entrySet()) {
            if ("X-Tiroma-Body".equalsIgnoreCase(header.getKey())) bodyId = header.getValue();
            if ("Content-Type".equalsIgnoreCase(header.getKey())) type = header.getValue();
        }
        File body = staged.remove(bodyId);
        try {
            if (!bodyId.isEmpty() && body == null) throw new IOException("Missing request body");
            List<PyObject> response = backend.callAttr("request", req.getMethod(), path, type,
                    body == null ? "" : body.getAbsolutePath()).asList();
            int status = response.get(0).toInt();
            Map<String,String> headers = new HashMap<>();
            headers.put("X-Content-Type-Options", "nosniff");
            headers.put("Content-Security-Policy", response.get(2).toString() + "; frame-src 'none'");
            headers.put("Cache-Control", "no-store");
            return new WebResourceResponse(response.get(1).toString(), "UTF-8", status,
                    status == 200 ? "OK" : "Studio response", headers,
                    new ByteArrayInputStream(response.get(3).toJava(byte[].class)));
        } catch (Exception error) {
            Log.e("Tiroma", "Local request failed", error);
            return new WebResourceResponse("application/json", "UTF-8", 500, "Local request failed",
                    null, new ByteArrayInputStream("{\"detail\":\"Local request failed.\"}".getBytes()));
        } finally {
            if (body != null) body.delete();
        }
    }

    // The page only gets random handles. It cannot select filesystem paths or destinations.
    public final class Documents {
        @JavascriptInterface public String begin() {
            try {
                String id = UUID.randomUUID().toString();
                staged.put(id, File.createTempFile("tiroma-", ".tmp", getCacheDir()));
                return id;
            } catch (IOException e) { return ""; }
        }
        @JavascriptInterface public boolean append(String id, String encoded) {
            File file = staged.get(id);
            if (file == null || file.length() > 257L * 1024 * 1024 || encoded.length() > 360000) return false;
            try (OutputStream out = new FileOutputStream(file, true)) {
                out.write(Base64.decode(encoded, Base64.DEFAULT));
                return true;
            } catch (IOException | IllegalArgumentException e) { return false; }
        }
        @JavascriptInterface public void discard(String id) {
            File file = staged.remove(id);
            if (file != null) file.delete();
        }
        @JavascriptInterface public void save(String id, String filename) {
            File file = staged.remove(id);
            if (file == null) return;
            runOnUiThread(() -> {
                if (outgoing != null) {
                    file.delete();
                    notifyUser("Finish the previous save first.");
                    return;
                }
                outgoing = file;
                Intent pick = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType(filename.endsWith(".md") ? "text/markdown" :
                        filename.endsWith(".json") ? "application/json" : "application/octet-stream");
                pick.putExtra(Intent.EXTRA_TITLE, filename.replaceAll("[/\\\\]", "_"));
                startActivityForResult(pick, SAVE);
            });
        }
        @JavascriptInterface public void print() {
            runOnUiThread(() -> ((PrintManager)getSystemService(PRINT_SERVICE)).print(
                    "Tiróma manuscript", view.createPrintDocumentAdapter("Manuscript"), null));
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == OPEN && choosing != null) {
            List<Uri> files = new ArrayList<>();
            if (result == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    for (int i = 0; i < data.getClipData().getItemCount(); i++)
                        files.add(data.getClipData().getItemAt(i).getUri());
                } else if (data.getData() != null) files.add(data.getData());
            }
            files.removeIf(uri -> uri == null || !"content".equals(uri.getScheme()));
            choosing.onReceiveValue(files.isEmpty() ? null : files.toArray(new Uri[0]));
            choosing = null;
        } else if (code == SAVE && outgoing != null) {
            File file = outgoing;
            outgoing = null;
            if (result != RESULT_OK || data == null || data.getData() == null) {
                file.delete();
                notifyUser("Save canceled.");
                return;
            }
            Uri uri = data.getData();
            worker.execute(() -> {
                try (InputStream in = new FileInputStream(file);
                     OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                    if (out == null) throw new IOException();
                    byte[] buffer = new byte[65536];
                    int n;
                    while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
                } catch (IOException | RuntimeException e) {
                    notifyUser("Could not save the file. Choose another location.");
                    return;
                } finally { file.delete(); }
                notifyUser("Saved to the selected location.");
            });
        }
    }

    private void notifyUser(String text) {
        runOnUiThread(() -> Toast.makeText(this, text, Toast.LENGTH_LONG).show());
    }

    @Override protected void onDestroy() {
        worker.shutdownNow();
        for (File file : staged.values()) file.delete();
        if (outgoing != null) outgoing.delete();
        if (view != null) view.destroy();
        super.onDestroy();
    }
}
