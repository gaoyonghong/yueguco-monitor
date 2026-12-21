package com.yueguco.monitor;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/** 前台常驻服务：保活 + 定时唤醒 WebView 内 JS 轮询 + 心跳 watchdog + 网络恢复触发 */
public class MonitorService extends Service {

    private static final String TAG = "YGC-SVC";
    static volatile android.webkit.WebView appWebView = null;
    private final Handler main = new Handler(Looper.getMainLooper());
    private ScheduledExecutorService scheduler;
    private PowerManager.WakeLock wakeLock;

    // watchdog 状态
    private volatile long lastSeenTick = 0;         // 最近一次读到 JS 心跳的时间（本机时间）
    // v31：后台 WebView 的 setInterval 会被系统节流到分钟级，90秒太容易误判；
    // 放宽到3分钟，且心跳已独立于 tick（见 engine.js startTicker），只有真停滞才触发。
    private static final long STALE_LIMIT_MS = 180000;
    private volatile boolean everSeenTick = false;   // 是否已经读到过有效心跳（避免首次误判）

    @Override
    public void onCreate() {
        super.onCreate();
        startAsForeground();
        acquireWakeLock();
        registerNetworkCallback();

        scheduler = Executors.newSingleThreadScheduledExecutor();
        // 每5秒唤醒一次 JS 轮询；WebView 在后台时 setInterval 会被节流，主动调用保证实时性
        scheduler.scheduleAtFixedRate(this::wakeAndWatch, 5, 5, TimeUnit.SECONDS);
        // 每30秒单独做一次心跳检测（读 localStorage.ygc_last_tick）
        scheduler.scheduleAtFixedRate(this::checkHeartbeat, 20, 30, TimeUnit.SECONDS);
    }

    /** 唤醒 JS 轮询。仅当引擎处于 running 时执行 tick（避免关闭监控后仍空跑） */
    private void wakeAndWatch() {
        main.post(() -> {
            android.webkit.WebView wv = appWebView;
            if (wv == null) return;
            try {
                // 先确认 running 开关；开启才 tick。注意 Engine.state.running 与用户按钮一致。
                // v31：优先走 Engine.poke()——它会补心跳、确保轮询在跑、并排队补偿一次 tick。
                // 直接调 tick() 会撞上互斥锁被丢弃，这是后台监控"突然不报"的根因之一。
                wv.evaluateJavascript(
                    "(function(){try{" +
                    "if(typeof Engine!=='undefined'&&typeof Engine.poke==='function'){Engine.poke();}" +
                    "else if(typeof Engine!=='undefined'&&Engine.state.running){Engine.tick();}" +
                    "}catch(e){}})()", null);
            } catch (Exception e) {
                Log.w(TAG, "tick wake: " + e.getMessage());
            }
        });
    }

    /** watchdog：读取 JS 写入的心跳时间戳。若长时间未更新，判定 JS 引擎停滞（后台被冻结/页面崩溃），
     *  主动重新触发一次 tick 并提示用户；连续多次停滞则重新加载页面恢复引擎。 */
    private void checkHeartbeat() {
        main.post(() -> {
            android.webkit.WebView wv = appWebView;
            if (wv == null) return;
            try {
                wv.evaluateJavascript(
                    "(function(){try{return localStorage.getItem('ygc_last_tick')||'0';}" +
                    "catch(e){return '0';}})()", value -> {
                        long parsedTs = 0L;
                        try {
                            if (value != null) parsedTs = Long.parseLong(value.replace("\"", "").trim());
                        } catch (Exception ignore) {}
                        final long jsTickTs = parsedTs;
                        final long nowMs = System.currentTimeMillis();
                        // JS 与本机共用系统时钟；心跳在 5-15 秒内应有更新
                        if (jsTickTs > 0 && nowMs - jsTickTs < STALE_LIMIT_MS) {
                            lastSeenTick = nowMs;   // 引擎存活
                            everSeenTick = true;
                            return;
                        }
                        if (!everSeenTick) {
                            // 尚未读到过任何心跳（页面刚加载/引擎还没跑起来），只唤醒不判停滞
                            try { wv.evaluateJavascript("typeof Engine!=='undefined'&&Engine.tick();", null); }
                            catch (Exception ignore) {}
                            return;
                        }
                        // 心跳陈旧：曾经存活过但现在停滞，可能是引擎被冻结。仅当 running 才处理。
                        wv.evaluateJavascript(
                            "(function(){try{return typeof Engine!=='undefined'&&Engine.state.running?'1':'0';}" +
                            "catch(e){return '0';}})()", runningVal -> {
                                boolean running = runningVal != null && runningVal.contains("1");
                                if (!running) return;  // 用户没开监控，不算异常
                                long staleFor = nowMs - lastSeenTick;
                                Log.w(TAG, "watchdog: JS心跳停滞, staleFor=" + staleFor + "ms, lastTs=" + jsTickTs);
                                // v31：先 poke 恢复（补心跳+重启轮询+补偿tick），不直接 reload 打断监控
                                try {
                                    wv.evaluateJavascript(
                                        "(function(){try{if(typeof Engine!=='undefined'&&typeof Engine.poke==='function')" +
                                        "{Engine.poke();}else if(typeof Engine!=='undefined'){Engine.tick();}}" +
                                        "catch(e){}})()", null);
                                } catch (Exception ignore) {}
                                // 仍停滞超过5分钟才彻底重载页面（最后手段）
                                if (staleFor > 5 * 60 * 1000) {
                                    notifyWatchdogRecover();
                                    try { wv.reload(); } catch (Exception ignore) {}
                                }
                            });
                    });
            } catch (Exception e) {
                Log.w(TAG, "checkHeartbeat: " + e.getMessage());
            }
        });
    }

    /** 网络恢复时立即触发一次行情刷新（WiFi/流量切换、断网重连后不必等下一轮） */
    private ConnectivityManager.NetworkCallback netCallback;
    private void registerNetworkCallback() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            netCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    super.onAvailable(network);
                    main.postDelayed(() -> {
                        android.webkit.WebView wv = appWebView;
                        if (wv == null) return;
                        try {
                            wv.evaluateJavascript(
                                "(function(){try{typeof API!=='undefined'&&API.clearCache&&API.clearCache();" +
                                "if(typeof Engine!=='undefined'&&typeof Engine.poke==='function'){Engine.poke();}" +
                                "else if(typeof Engine!=='undefined'){Engine.tick();}}catch(e){}})()", null);
                        } catch (Exception ignore) {}
                    }, 1500);
                }
            };
            cm.registerNetworkCallback(
                new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(),
                netCallback);
        } catch (Exception e) {
            Log.w(TAG, "registerNetworkCallback: " + e.getMessage());
        }
    }

    @SuppressWarnings("deprecation")
    private void acquireWakeLock() {
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm == null) return;
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "YGCMonitor::serviceTick");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire();
        } catch (Exception e) {
            Log.w(TAG, "acquireWakeLock: " + e.getMessage());
        }
    }

    private void startAsForeground() {
        final String CH = "ygc_keepalive";
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CH, "监控保活", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("保持月股池实时监控运行");
            if (nm != null) nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(this, CH)
                .setSmallIcon(R.drawable.ic_stat_up)
                .setContentTitle("月股池监控运行中")
                .setContentText("实时扫描成分股 · 快速拉升即时提醒")
                .setContentIntent(pi)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
        startForeground(1001, n);
    }

    /** watchdog 恢复提示（低频，仅引擎长时间停滞时） */
    private void notifyWatchdogRecover() {
        try {
            final String CH = "ygc_alerts";
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && nm.getNotificationChannel(CH) == null) {
                NotificationChannel ch = new NotificationChannel(CH, "打板预警", NotificationManager.IMPORTANCE_HIGH);
                ch.enableVibration(true);
                ch.setLightColor(Color.RED);
                nm.createNotificationChannel(ch);
            }
            Intent open = new Intent(this, MainActivity.class);
            PendingIntent pi = PendingIntent.getActivity(this, 7, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification n = new NotificationCompat.Builder(this, CH)
                    .setSmallIcon(R.drawable.ic_stat_up)
                    .setContentTitle("监控引擎已自动恢复")
                    .setContentText("检测到后台轮询停滞，已重新载入监控引擎")
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .build();
            nm.notify(2002, n);
        } catch (Exception e) {
            Log.w(TAG, "notifyWatchdogRecover: " + e.getMessage());
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;   // 被系统杀掉后自动重建服务
    }

    @Override
    public void onDestroy() {
        if (scheduler != null) scheduler.shutdownNow();
        try {
            if (netCallback != null) {
                ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null) cm.unregisterNetworkCallback(netCallback);
            }
        } catch (Exception ignore) {}
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
