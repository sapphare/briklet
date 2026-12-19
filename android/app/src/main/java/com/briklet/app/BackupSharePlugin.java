package com.briklet.app;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/**
 * Shares a backup JSON file through the Android share sheet.
 *
 * The file is written atomically inside the cache backups directory (the
 * {@code backups} cache-path in file_paths.xml), exposed through FileProvider,
 * and sent with ACTION_SEND. Target selection is detected through the
 * manifest-declared BackupShareResultReceiver (explicit component,
 * non-exported), correlated by requestId + token in its static registry;
 * dismissal is detected when the activity resumes after the chooser
 * closes without that broadcast. No storage permissions are requested.
 * Internal failures are logged with Log.e only — paths and backup content
 * never cross back to JS.
 */
@CapacitorPlugin(name = "BackupSharePlugin")
public class BackupSharePlugin extends Plugin {

    private static final String TAG = "BackupSharePlugin";
    private static final String BACKUPS_DIR = "backups";
    private static final long MAX_FILE_AGE_MS = 24L * 60L * 60L * 1000L;
    private static final Pattern SAFE_FILENAME = Pattern.compile("^[A-Za-z0-9._-]+\\.json$");
    // The chosen-target broadcast normally lands just before onResume; this
    // grace period avoids cancelling a share that was just picked.
    private static final long CANCEL_GRACE_MS = 300L;

    private final AtomicBoolean shareInProgress = new AtomicBoolean(false);
    private final AtomicInteger requestCounter = new AtomicInteger(0);
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private String pendingRegistryKey;
    private PluginCall pendingCall;
    private int pendingRequestId;
    private Runnable pendingCancelTask;
    private boolean chooserLaunched;
    private boolean targetChosen;

    @PluginMethod
    public void shareBackup(PluginCall call) {
        String filename = call.getString("filename");
        String content = call.getString("content");
        String title = call.getString("title");

        if (!isSafeFilename(filename)) {
            call.reject("Invalid backup filename");
            return;
        }
        if (content == null || content.isEmpty()) {
            call.reject("Missing backup content");
            return;
        }
        if (!shareInProgress.compareAndSet(false, true)) {
            call.reject("A backup share is already in progress");
            return;
        }

        try {
            Context context = getContext();
            File backupsDir = new File(context.getCacheDir(), BACKUPS_DIR);
            if (!backupsDir.exists() && !backupsDir.mkdirs()) {
                throw new IOException("Could not create backups directory");
            }
            // Drop stale exports before writing a new one so a file that is
            // still being read by another app is never deleted mid-share.
            cleanupStaleBackups(backupsDir);

            File file = writeAtomically(backupsDir, filename, content);
            Uri uri = FileProvider.getUriForFile(
                context, context.getPackageName() + ".fileprovider", file);

            String chooserTitle = (title == null || title.isEmpty()) ? filename : title;
            int requestId = requestCounter.incrementAndGet();
            String registryKey = BackupShareResultReceiver.register(requestId, () -> {
                synchronized (BackupSharePlugin.this) {
                    targetChosen = true;
                }
                finishPending("shared");
            });
            String token = BackupShareResultReceiver.tokenOf(registryKey);

            // Explicit component + FLAG_MUTABLE, unconditional: the chooser
            // system process must be able to fill in the chosen-target
            // extras on Android 14-16 (API 34-36), and an explicit
            // non-exported manifest receiver cannot be blocked or lost
            // the way a dynamic registration can.
            Intent chosenIntent = new Intent(context, BackupShareResultReceiver.class);
            chosenIntent.setAction(context.getPackageName() + ".BACKUP_SHARE_RESULT");
            chosenIntent.putExtra(BackupShareResultReceiver.EXTRA_REQUEST_ID, requestId);
            chosenIntent.putExtra(BackupShareResultReceiver.EXTRA_TOKEN, token);
            PendingIntent sender = PendingIntent.getBroadcast(
                context, requestId, chosenIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);

            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType("application/json");
            sendIntent.putExtra(Intent.EXTRA_STREAM, uri);
            sendIntent.putExtra(Intent.EXTRA_SUBJECT, chooserTitle);
            sendIntent.putExtra(Intent.EXTRA_TITLE, chooserTitle);
            ClipData clipData = ClipData.newUri(context.getContentResolver(), filename, uri);
            sendIntent.setClipData(clipData);
            sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(sendIntent, chooserTitle, sender.getIntentSender());
            // The chooser wraps the send intent; mirror the grant + clip
            // onto the chooser itself so targets that read the outer
            // intent still get clean read access to the backup URI.
            chooser.setClipData(clipData);
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            synchronized (this) {
                pendingRegistryKey = registryKey;
                pendingCall = call;
                pendingRequestId = requestId;
                pendingCancelTask = null;
                chooserLaunched = false;
                targetChosen = false;
            }

            Activity activity = getActivity();
            if (activity != null) {
                activity.startActivity(chooser);
            } else {
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(chooser);
            }
            synchronized (this) {
                chooserLaunched = true;
            }
        } catch (Exception e) {
            // Log internally (never the backup payload or a filesystem
            // path to JS) and always release the in-progress gate so a
            // failed launch can never wedge later exports.
            Log.e(TAG, "shareBackup failed", e);
            cleanupPending();
            shareInProgress.set(false);
            call.reject("Could not share backup");
        }
    }

    @Override
    protected void handleOnResume() {
        // The chooser closed. If a target was picked, the broadcast has
        // normally already resolved the call; re-check after a short grace
        // period and only then report cancellation. The task is scoped to
        // the request that scheduled it so a stale timer can never cancel a
        // later export that started inside the grace window.
        Runnable cancelTask;
        synchronized (this) {
            if (pendingCall == null || !chooserLaunched || targetChosen) {
                return;
            }
            final int resumeRequestId = pendingRequestId;
            if (pendingCancelTask != null) {
                mainHandler.removeCallbacks(pendingCancelTask);
            }
            cancelTask = () -> {
                boolean stillPending;
                synchronized (BackupSharePlugin.this) {
                    stillPending = pendingCall != null
                        && chooserLaunched
                        && !targetChosen
                        && pendingRequestId == resumeRequestId;
                }
                if (stillPending) {
                    finishPending("cancelled");
                }
            };
            pendingCancelTask = cancelTask;
        }
        mainHandler.postDelayed(cancelTask, CANCEL_GRACE_MS);
    }

    @Override
    protected void handleOnDestroy() {
        PluginCall call;
        String registryKey;
        Runnable cancelTask;
        synchronized (this) {
            call = pendingCall;
            registryKey = pendingRegistryKey;
            cancelTask = pendingCancelTask;
            pendingCall = null;
            pendingRegistryKey = null;
            pendingCancelTask = null;
            pendingRequestId = 0;
            chooserLaunched = false;
            targetChosen = false;
        }
        if (cancelTask != null) {
            mainHandler.removeCallbacks(cancelTask);
        }
        BackupShareResultReceiver.unregister(registryKey);
        shareInProgress.set(false);
        if (call != null) {
            // Settle the JS promise instead of leaving it hanging if the
            // host activity dies while the chooser is pending.
            try {
                call.reject("Share interrupted");
            } catch (RuntimeException ignored) {
                // Bridge/JS context already gone; nothing left to settle.
            }
        }
    }

    private static boolean isSafeFilename(String filename) {
        return filename != null
            && SAFE_FILENAME.matcher(filename).matches()
            && !filename.contains("..")
            && !filename.contains("/")
            && !filename.contains("\\");
    }

    private static void cleanupStaleBackups(File backupsDir) {
        File[] files = backupsDir.listFiles();
        if (files == null) {
            return;
        }
        long cutoff = System.currentTimeMillis() - MAX_FILE_AGE_MS;
        for (File file : files) {
            if (file.isFile() && file.lastModified() < cutoff) {
                file.delete();
            }
        }
    }

    private static File writeAtomically(File dir, String filename, String content) throws IOException {
        File target = new File(dir, filename);
        // Defence in depth on top of the filename pattern: the export must
        // stay directly inside the backups directory.
        if (!dir.getCanonicalFile().equals(target.getCanonicalFile().getParentFile())) {
            throw new IOException("Invalid backup path");
        }

        File temp = File.createTempFile("backup-", ".tmp", dir);
        boolean written = false;
        try {
            try (OutputStream out = new FileOutputStream(temp)) {
                out.write(content.getBytes(StandardCharsets.UTF_8));
                out.flush();
                if (out instanceof FileOutputStream) {
                    ((FileOutputStream) out).getFD().sync();
                }
            }
            written = true;
        } finally {
            if (!written) {
                temp.delete();
            }
        }

        if (temp.renameTo(target)) {
            return target;
        }
        // Fallback for filesystems where rename refuses an existing target:
        // copy to a second synced temp and rename that over the target, so
        // the target is never truncated in place and no partial file can be
        // left under the real name. Both temps are deleted in finally.
        File copyTemp = null;
        try {
            copyTemp = File.createTempFile("backup-copy-", ".tmp", dir);
            copyFile(temp, copyTemp);
            if (!copyTemp.renameTo(target)) {
                throw new IOException("Could not install backup file");
            }
            return target;
        } finally {
            temp.delete();
            if (copyTemp != null) {
                copyTemp.delete();
            }
        }
    }

    private static void copyFile(File source, File target) throws IOException {
        try (InputStream in = new FileInputStream(source);
             FileOutputStream out = new FileOutputStream(target)) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
            out.flush();
            out.getFD().sync();
        }
    }

    /** Resolves the pending call exactly once and unregisters its callback. */
    private void finishPending(String status) {
        PluginCall call;
        String registryKey;
        Runnable cancelTask;
        synchronized (this) {
            call = pendingCall;
            registryKey = pendingRegistryKey;
            cancelTask = pendingCancelTask;
            pendingCall = null;
            pendingRegistryKey = null;
            pendingCancelTask = null;
            pendingRequestId = 0;
            chooserLaunched = false;
            targetChosen = false;
        }
        if (cancelTask != null) {
            mainHandler.removeCallbacks(cancelTask);
        }
        BackupShareResultReceiver.unregister(registryKey);
        shareInProgress.set(false);
        if (call != null) {
            JSObject result = new JSObject();
            result.put("status", status);
            call.resolve(result);
        }
    }

    /**
     * Unregisters the pending receiver without settling its call. Only the
     * shareBackup catch path uses this, and it rejects the call itself right
     * after, so the promise settles exactly once.
     */
    private void cleanupPending() {
        String registryKey;
        Runnable cancelTask;
        synchronized (this) {
            registryKey = pendingRegistryKey;
            cancelTask = pendingCancelTask;
            pendingCall = null;
            pendingRegistryKey = null;
            pendingCancelTask = null;
            pendingRequestId = 0;
            chooserLaunched = false;
            targetChosen = false;
        }
        if (cancelTask != null) {
            mainHandler.removeCallbacks(cancelTask);
        }
        BackupShareResultReceiver.unregister(registryKey);
    }
}
