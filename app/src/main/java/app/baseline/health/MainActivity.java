// SPDX-License-Identifier: GPL-3.0-only
package app.baseline.health;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.health.connect.HealthConnectManager;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Hosts the bundled UI and bridges it to Health Connect. Nothing here touches a network. */
public final class MainActivity extends Activity {
    private static final String HOME = "file:///android_asset/index.html";
    private static final String HEALTH_PREFIX = "android.permission.health.";
    private static final int REQ_PERMISSIONS = 1;
    private static final int REQ_EXPORT = 2;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private WebView web;
    private HealthStore store;
    private String pendingExport;
    private FrameLayout root;
    private int bottomInset; // CSS pixels

    @Override
    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        HealthConnectManager hc = getSystemService(HealthConnectManager.class);
        if (hc != null) store = new HealthStore(hc, executor, getPackageName());

        final boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        int surface = systemColor(night ? "system_surface_dark" : "system_surface_light", getColor(R.color.bg));
        getWindow().setBackgroundDrawable(new ColorDrawable(surface));
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);

        web = new WebView(this);
        web.setBackgroundColor(surface);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false); // bundled assets still load
        s.setAllowContentAccess(false);
        s.setBlockNetworkLoads(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) {
                return true; // the UI is a single page; nothing may navigate away from it
            }
        });
        web.addJavascriptInterface(new Bridge(), "Native");

        root = new FrameLayout(this);
        root.setBackgroundColor(surface);
        root.addView(web);
        root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets in) {
                // The UI draws behind the gesture bar itself; only the keyboard shrinks it.
                int bottom = in.getSystemWindowInsetBottom(), bar = in.getStableInsetBottom();
                boolean keyboard = bottom > bar;
                v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(),
                        in.getSystemWindowInsetRight(), keyboard ? bottom : 0);
                bottomInset = keyboard ? 0 : Math.round(bottom / getResources().getDisplayMetrics().density);
                js("window.App && App.inset(" + bottomInset + ")");
                return in.consumeSystemWindowInsets();
            }
        });
        setContentView(root);
        int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
        if (!night) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | 0x10 /* LIGHT_NAVIGATION_BAR */;
        root.setSystemUiVisibility(flags);
        web.loadUrl(HOME + (isPrivacyIntent(getIntent()) ? "#privacy" : ""));
    }

    /** Wallpaper colours are looked up by name, so a missing one just falls back. */
    private int systemColor(String name, int fallback) {
        int id = getResources().getIdentifier(name, "color", "android");
        return id == 0 ? fallback : getColor(id);
    }

    /** UI token, then the android.R.color name it comes from (without the _light or _dark suffix). */
    private static final String[][] ROLES = {
            {"primary", "primary"}, {"on-primary", "on_primary"},
            {"primary-c", "primary_container"}, {"on-primary-c", "on_primary_container"},
            {"secondary-c", "secondary_container"}, {"on-secondary-c", "on_secondary_container"},
            {"tertiary", "tertiary"}, {"on-tertiary", "on_tertiary"},
            {"tertiary-c", "tertiary_container"}, {"on-tertiary-c", "on_tertiary_container"},
            {"surface", "surface"}, {"sc-low", "surface_container_low"}, {"sc", "surface_container"},
            {"sc-high", "surface_container_high"}, {"sc-highest", "surface_container_highest"},
            {"on-surface", "on_surface"}, {"on-surface-v", "on_surface_variant"},
            {"outline", "outline"}, {"outline-v", "outline_variant"},
            {"error", "error"}, {"error-c", "error_container"}, {"on-error-c", "on_error_container"},
    };

    private JSONObject themeColors(String mode) throws JSONException {
        JSONObject out = new JSONObject();
        for (String[] role : ROLES) putColor(out, role[0], "system_" + role[1] + "_" + mode);
        for (int shade : new int[] {100, 300, 500, 700}) putColor(out, "a" + shade, "system_accent1_" + shade);
        return out;
    }

    private void putColor(JSONObject out, String key, String name) throws JSONException {
        int id = getResources().getIdentifier(name, "color", "android");
        if (id != 0) out.put(key, String.format(Locale.ROOT, "#%06x", getColor(id) & 0xFFFFFF));
    }

    private static boolean isPrivacyIntent(Intent i) {
        return i != null && "android.intent.action.VIEW_PERMISSION_USAGE".equals(i.getAction());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (isPrivacyIntent(intent)) js("App.show('privacy')");
    }

    @Override protected void onResume() {
        super.onResume();
        js("window.App && App.resume()");
    }

    @Override protected void onDestroy() {
        web.destroy();
        executor.shutdown();
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("!!(window.App && App.back())", new ValueCallback<String>() {
            @Override public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) finish();
            }
        });
    }

    private void js(String code) {
        web.evaluateJavascript(code, null);
    }

    private void reply(final int id, final JSONObject result) {
        runOnUiThread(new Runnable() {
            @Override public void run() {
                if (!isDestroyed()) js("App.reply(" + id + "," + result + ")");
            }
        });
    }

    private List<String> declaredHealthPermissions() {
        List<String> out = new ArrayList<>();
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), PackageManager.GET_PERMISSIONS);
            for (String p : info.requestedPermissions) if (p.startsWith(HEALTH_PREFIX)) out.add(p);
        } catch (PackageManager.NameNotFoundException impossible) {
            throw new IllegalStateException(impossible);
        }
        return out;
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        if (code == REQ_PERMISSIONS) js("window.App && App.permissionsChanged()");
    }

    @Override protected void onActivityResult(int code, int result, final Intent data) {
        if (code != REQ_EXPORT) return;
        final String text = pendingExport;
        pendingExport = null;
        if (result != RESULT_OK || data == null || data.getData() == null || text == null) return;
        final Uri uri = data.getData();
        executor.execute(new Runnable() {
            @Override public void run() {
                String message = "Saved.";
                try (OutputStream out = getContentResolver().openOutputStream(uri, "w")) {
                    out.write(text.getBytes(StandardCharsets.UTF_8));
                } catch (Exception e) {
                    message = "Couldn't save the file: " + e.getMessage();
                }
                final String m = JSONObject.quote(message);
                runOnUiThread(new Runnable() {
                    @Override public void run() {
                        if (!isDestroyed()) js("App.toast(" + m + ")");
                    }
                });
            }
        });
    }

    /** Called from assets/app.js on a WebView thread. */
    private final class Bridge {
        @JavascriptInterface public String theme() throws JSONException {
            return new JSONObject().put("light", themeColors("light")).put("dark", themeColors("dark")).toString();
        }

        @JavascriptInterface public int inset() {
            return bottomInset;
        }

        /** Units, day tags and experiments: the only things kept outside Health Connect. */
        @JavascriptInterface public String load() {
            return getSharedPreferences("baseline", MODE_PRIVATE).getString("state", "{}");
        }

        @JavascriptInterface public void save(String state) {
            getSharedPreferences("baseline", MODE_PRIVATE).edit().putString("state", state).apply();
        }

        @JavascriptInterface public String status() throws JSONException {
            JSONArray granted = new JSONArray();
            for (String p : declaredHealthPermissions()) {
                if (checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED) {
                    granted.put(p.substring(HEALTH_PREFIX.length()));
                }
            }
            return new JSONObject().put("available", store != null).put("granted", granted).toString();
        }

        /** history=true asks for records older than 30 days; Android shows that as its own screen. */
        @JavascriptInterface public void requestPermissions(final boolean history) {
            final List<String> wanted = new ArrayList<>();
            for (String p : declaredHealthPermissions()) {
                if (p.endsWith("READ_HEALTH_DATA_HISTORY") == history) wanted.add(p);
            }
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    MainActivity.this.requestPermissions(wanted.toArray(new String[0]), REQ_PERMISSIONS);
                }
            });
        }

        @JavascriptInterface public void openHealthConnect() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    try {
                        startActivity(new Intent("android.health.connect.action.MANAGE_HEALTH_PERMISSIONS")
                                .putExtra("android.intent.extra.PACKAGE_NAME", getPackageName()));
                    } catch (ActivityNotFoundException | SecurityException e) {
                        try {
                            startActivity(new Intent("android.health.connect.action.HEALTH_HOME_SETTINGS"));
                        } catch (ActivityNotFoundException | SecurityException e2) {
                            js("App.toast('Open Android Settings and search for Health Connect.')");
                        }
                    }
                }
            });
        }

        /** op: daily | hourly | records | sources | insert | delete. The answer arrives through App.reply(id, json). */
        @JavascriptInterface public void call(final int id, String op, String metric, String args) {
            HealthStore.Callback cb = new HealthStore.Callback() {
                @Override public void done(JSONObject result) {
                    reply(id, result);
                }
            };
            try {
                if (store == null) throw new IllegalStateException("Health Connect isn't available on this device");
                JSONObject a = new JSONObject(args);
                switch (op) {
                    case "daily": store.daily(metric, a.getString("from"), a.getString("to"), cb); break;
                    case "hourly": store.hourly(metric, a.getString("day"), cb); break;
                    case "records": store.records(metric, a.getString("from"), a.getString("to"), cb); break;
                    case "sources": store.sources(metric, a.getString("from"), a.getString("to"),
                            a.optBoolean("hourly"), cb); break;
                    case "insert": store.insert(metric, a, cb); break;
                    case "delete": store.delete(metric, a.getString("id"), cb); break;
                    default: throw new IllegalArgumentException("Unknown operation " + op);
                }
            } catch (Exception | LinkageError e) {
                reply(id, HealthStore.error(e));
            }
        }

        @JavascriptInterface public void export(final String name, final String text) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    pendingExport = text;
                    try {
                        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                                .addCategory(Intent.CATEGORY_OPENABLE)
                                .setType("text/csv")
                                .putExtra(Intent.EXTRA_TITLE, name), REQ_EXPORT);
                    } catch (ActivityNotFoundException e) {
                        pendingExport = null;
                        js("App.toast('No file picker is available on this device.')");
                    }
                }
            });
        }
    }
}
