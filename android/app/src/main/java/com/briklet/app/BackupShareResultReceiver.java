package com.briklet.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Manifest-declared receiver for backup share-sheet target selection.
 *
 * Declared with android:exported="false" and reached only through an
 * explicit-component intent wrapped in a mutable PendingIntent on the
 * chooser, so the callback cannot be lost to dynamic-registration limits
 * or blocked by another app. Pending callbacks live in a static registry
 * keyed by requestId + a random token; every entry is removed on first
 * delivery or when the plugin unregisters it (finish/cancel/destroy),
 * so the registry can never leak across shares.
 */
public class BackupShareResultReceiver extends BroadcastReceiver {

    private static final String TAG = "BackupShareResult";

    public static final String EXTRA_REQUEST_ID = "briklet.backup.REQUEST_ID";
    public static final String EXTRA_TOKEN = "briklet.backup.TOKEN";

    private static final Map<String, Runnable> PENDING = new ConcurrentHashMap<>();

    private static String keyFor(int requestId, String token) {
        return requestId + ":" + token;
    }

    /** Registers a one-shot callback; returns the registry key to unregister with. */
    public static String register(int requestId, Runnable onChosen) {
        String token = UUID.randomUUID().toString();
        String key = keyFor(requestId, token);
        PENDING.put(key, onChosen);
        return key;
    }

    /** Removes a pending callback without delivering it (leak guard). */
    public static void unregister(String key) {
        if (key != null) {
            PENDING.remove(key);
        }
    }

    public static String tokenOf(String key) {
        int sep = key == null ? -1 : key.indexOf(':');
        return sep >= 0 ? key.substring(sep + 1) : null;
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) {
            return;
        }
        int requestId = intent.getIntExtra(EXTRA_REQUEST_ID, -1);
        String token = intent.getStringExtra(EXTRA_TOKEN);
        if (requestId < 0 || token == null) {
            return;
        }
        Runnable callback = PENDING.remove(keyFor(requestId, token));
        if (callback == null) {
            // Stale or duplicate delivery (e.g. after cancel): ignore.
            return;
        }
        try {
            callback.run();
        } catch (RuntimeException e) {
            Log.e(TAG, "backup share result callback failed", e);
        }
    }
}
