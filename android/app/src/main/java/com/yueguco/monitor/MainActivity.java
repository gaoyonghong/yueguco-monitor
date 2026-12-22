package com.yueguco.monitor;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 主界面：WebView 承载 H5 监控台，原生层提供 HTTP 桥接 / 通知 / 保活 */
public class MainActivity extends AppCompatActivity {

    private static final String TAG = "YGC";
    private WebView webView;
    private final ExecutorService pool = Executors.newFixedThreadPool(8);
    private final Handler main = new Handler(Looper.getMainLooper());

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        webView = findViewById(R.id.webview);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setUserAgentString(s.getUserAgentString() + " YGCMonitor/1.0");
        s.setMediaPlaybackRequiresUserGesture(false);

        webView.setWebViewClient(new WebViewClient());
        // 自定义 JS 弹窗：避免系统默认弹窗标题显示 file:///android_asset/index.html。
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                final JsResult jsResult = result;
                if (isFinishing()) { jsResult.cancel(); return true; }
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("月股池监控")
                        .setMessage(message)
                        .setPositiveButton("确定", new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface dialog, int which) {
                                dialog.dismiss();
                                jsResult.confirm();
                            }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override public void onCancel(DialogInterface dialog) {
                                jsResult.cancel();
                            }
                        })
                        .show();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                final JsResult jsResult = result;
                if (isFinishing()) { jsResult.cancel(); return true; }
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle("月股池监控")
                        .setMessage(message)
                        .setPositiveButton("确定", new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface dialog, int which) {
                                dialog.dismiss();
                                jsResult.confirm();
                            }
                        })
                        .setNegativeButton("取消", new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface dialog, int which) {
                                dialog.dismiss();
                                jsResult.cancel();
                            }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override public void onCancel(DialogInterface dialog) {
                                jsResult.cancel();
                            }
                        })
                        .show();
                return true;
            }
        });
        webView.addJavascriptInterface(new JSBridge(), "AndroidBridge");
        webView.loadUrl("file:///android_asset/index.html");

        MonitorService.appWebView = webView;   // 供前台服务定时唤醒轮询
        requestNotifPermission();
        startForegroundServiceCompat();
        // WakeLock 由 MonitorService 持有（后台监控不依赖 Activity 生命周期）
    }

    private void requestNotifPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(this,
                        new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1001);
            }
        }
    }

    private void startForegroundServiceCompat() {
        Intent i = new Intent(this, MonitorService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(i);
        else startService(i);
    }

    /** JS 调用原生能力：HTTP 桥接 / 通知 / 震动 / 保活 */
    public class JSBridge {

        /** 实际 HTTP 请求（线程池内执行，不阻塞 UI） */
        private String doHttpGet(String url) {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setRequestMethod("GET");
                // v41：早盘多源热备要求快速失败切换，连接/读取超时收紧到4s/5s
                conn.setConnectTimeout(4000);
                conn.setReadTimeout(5000);
                // 开盘啦(longhuvip)只认移动端UA，桌面UA返回空；其余接口用默认UA
                if (url.contains("longhuvip")) {
                    conn.setRequestProperty("User-Agent",
                            "Dalvik/2.1.0 (Linux; U; Android 9; SHARK PRS-A0 Build/PQ3A.190605.01141736)");
                } else {
                    conn.setRequestProperty("User-Agent", "Mozilla/5.0 YGCMonitor/1.0");
                }
                // 按域名设置 Referer，避免部分接口(同花顺/东财)因 Referer 不符返回空
                String referer = "https://gu.qq.com/";
                if (url.contains("10jqka")) referer = "https://stockpage.10jqka.com.cn/";
                else if (url.contains("eastmoney")) referer = "https://quote.eastmoney.com/";
                else if (url.contains("longhuvip")) referer = "https://www.longhuvip.com/";
                else if (url.contains("sinajs.cn")) referer = "https://finance.sina.com.cn/";
                conn.setRequestProperty("Referer", referer);
                conn.setRequestProperty("Accept", "*/*");
                conn.setUseCaches(false);
                int code = conn.getResponseCode();
                // 腾讯 qt.gtimg.cn / 新浪 hq.sinajs.cn 返回 GBK 编码，须按 GBK 解码，否则股票名称乱码；
                // 其余接口（东财/同花顺/腾讯 ifzq JSON）均为 UTF-8。
                java.nio.charset.Charset charset = StandardCharsets.UTF_8;
                if (url.contains("qt.gtimg.cn") || url.contains("sinajs.cn")) {
                    try { charset = java.nio.charset.Charset.forName("GBK"); }
                    catch (Exception ignore) { charset = StandardCharsets.UTF_8; }
                }
                BufferedReader br = new BufferedReader(new InputStreamReader(
                        code == 200 ? conn.getInputStream() : conn.getErrorStream(), charset));
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
                br.close();
                return sb.toString();
            } catch (Exception e) {
                Log.w(TAG, "doHttpGet: " + e.getMessage());
                return "";
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        /** 兼容旧版：同步 HTTP GET（不推荐使用，会阻塞 WebView 主线程） */
        @JavascriptInterface
        public String httpGet(String url) {
            return doHttpGet(url);
        }

        /**
         * 异步 HTTP GET：在线程池执行，完成后回调 JS。
         * 解决同步桥接阻塞 WebView 主线程导致的卡顿。
         */
        @JavascriptInterface
        public void httpGetAsync(final String url, final String callbackId) {
            pool.execute(() -> {
                final String result = doHttpGet(url);
                main.post(() -> {
                    if (webView == null) return;
                    try {
                        // 用 JSONObject.quote 安全转义为 JS 字符串字面量
                        String js = "window.__httpCallback(" + org.json.JSONObject.quote(callbackId)
                                + "," + org.json.JSONObject.quote(result) + ")";
                        webView.evaluateJavascript(js, null);
                    } catch (Exception e) {
                        Log.w(TAG, "httpCallback: " + e.getMessage());
                    }
                });
            });
        }

        @JavascriptInterface
        public void notify(String level, String title, String body) {
            main.post(() -> showNotification(level, title, body));
        }

        @JavascriptInterface
        public void vibrate(String level) {
            main.post(() -> {
                try {
                    android.os.Vibrator v = (android.os.Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                    if (v == null) return;
                    long[] pattern = "critical".equals(level) ? new long[]{200, 100, 200, 100, 300}
                            : "warning".equals(level) ? new long[]{120, 80, 120} : new long[]{80};
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                        v.vibrate(android.os.VibrationEffect.createWaveform(pattern, -1));
                    else v.vibrate(pattern, -1);
                } catch (Exception ignored) {}
            });
        }

        /** 跳转同花顺查看个股/板块：复制代码(或板块名)→深链→包名启动→应用市场
         *  code=股票代码(个股)，name非空表示板块：复制板块名供搜索 */
        @JavascriptInterface
        public void openThs(String code, String mkt, String name) {
            main.post(() -> {
                try {
                    final boolean isBoard = name != null && !name.trim().isEmpty();
                    final String copyText = isBoard ? name : code;
                    final String copyLabel = isBoard ? "板块名称" : "股票代码";
                    try {
                        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                        if (cm != null) cm.setPrimaryClip(ClipData.newPlainText(copyLabel, copyText));
                    } catch (Exception ignored) {}

                    boolean launched = false;
                    // 个股深链：同花顺 hexin:// 系列（版本差异，逐个尝试）
                    if (!isBoard) {
                        String[] deeplinks = {
                                "hexin://stock/" + code,
                                "hexin://stockdetail?code=" + code,
                                "hexin://quote/" + code
                        };
                        for (String link : deeplinks) {
                            try {
                                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(link));
                                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                if (i.resolveActivity(getPackageManager()) != null) {
                                    startActivity(i);
                                    launched = true;
                                    break;
                                }
                            } catch (Exception ignored) {}
                        }
                    }
                    if (!launched) {
                        // 包名启动同花顺（官方包名 com.hexin.plat.android）
                        Intent app = getPackageManager().getLaunchIntentForPackage("com.hexin.plat.android");
                        if (app != null) {
                            app.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(app);
                            Toast.makeText(MainActivity.this,
                                    "已打开同花顺，" + copyLabel + " " + copyText + " 已复制，请粘贴搜索",
                                    Toast.LENGTH_LONG).show();
                            launched = true;
                        }
                    }
                    if (!launched) {
                        // 未安装：跳应用市场；失败则打开同花顺个股/板块网页
                        try {
                            Intent m = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.hexin.plat.android"));
                            m.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(m);
                        } catch (Exception e) {
                            String page = isBoard
                                    ? "https://q.10jqka.com.cn/"
                                    : "https://stockpage.10jqka.com.cn/" + code + "/";
                            Intent w = new Intent(Intent.ACTION_VIEW, Uri.parse(page));
                            w.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(w);
                        }
                        Toast.makeText(MainActivity.this,
                                "未检测到同花顺，" + copyLabel + " " + copyText + " 已复制", Toast.LENGTH_LONG).show();
                    }
                } catch (Exception e) {
                    Log.w(TAG, "openThs: " + e.getMessage());
                }
            });
        }

        /** 兼容旧调用：保留 openTdx，实际转到同花顺 */
        @JavascriptInterface
        public void openTdx(String code, String mkt) { openThs(code, mkt, ""); }

        @JavascriptInterface
        public boolean isNative() { return true; }

        @JavascriptInterface
        public void ping() { Log.d(TAG, "JSBridge ping"); }
    }

    private void showNotification(String level, String title, String body) {
        try {
            final String CH = "ygc_alerts";
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(CH, "打板预警", NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("月股池快速拉升与涨停预警");
                ch.enableVibration(true);
                ch.setLightColor(Color.RED);
                if (nm != null) nm.createNotificationChannel(ch);
            }
            Intent open = new Intent(this, MainActivity.class);
            PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            int icon = "critical".equals(level) ? R.drawable.ic_stat_alert : R.drawable.ic_stat_up;
            NotificationCompat.Builder b = new NotificationCompat.Builder(this, CH)
                    .setSmallIcon(icon)
                    .setContentTitle(title)
                    .setContentText(body.length() > 90 ? body.substring(0, 90) + "…" : body)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .setPriority("critical".equals(level) ? NotificationCompat.PRIORITY_MAX
                            : NotificationCompat.PRIORITY_HIGH)
                    .setVibrate("critical".equals(level) ? new long[]{200, 100, 200, 100, 300} : new long[]{120, 80, 120});
            if (nm != null) nm.notify((int) (System.currentTimeMillis() % 100000), b.build());
        } catch (Exception e) {
            Log.w(TAG, "notify: " + e.getMessage());
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (webView != null && webView.canGoBack()) {
                webView.goBack();
                return true;
            }
            // 关键修复：在根页面按返回键不销毁 Activity，而是切到后台。
            // 否则 onDestroy 会置空 appWebView，前台服务失去 JS 引擎，监控停止。
            // 切后台后 WebView 仍在、服务仍每5秒唤醒 tick，监控持续运行。
            moveTaskToBack(true);
            Toast.makeText(this, "已切到后台，监控继续运行", Toast.LENGTH_SHORT).show();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    /** 退到后台：不置空 appWebView，WebView 仍在进程内，服务可继续唤醒 JS 引擎 */
    @Override
    protected void onStop() {
        super.onStop();
        // 不置空 appWebView：WebView 仍在进程内，服务可继续 evaluateJavascript 唤醒监控
    }

    /** 重新回到前台：确保服务持有最新的 WebView 引用 */
    @Override
    protected void onRestart() {
        super.onRestart();
        if (webView != null) MonitorService.appWebView = webView;
    }

    @Override
    protected void onDestroy() {
        // 仅在 Activity 真正销毁时置空（如系统回收）。正常情况下按返回键走 moveTaskToBack，
        // 不触发 onDestroy，监控不中断。
        if (MonitorService.appWebView == webView) MonitorService.appWebView = null;
        pool.shutdown();
        super.onDestroy();
    }
}
