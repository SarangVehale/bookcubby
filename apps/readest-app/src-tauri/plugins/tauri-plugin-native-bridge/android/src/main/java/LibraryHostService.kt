package com.readest.native_bridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.Process

/**
 * Keeps the built-in library server running while the app is in the
 * background, so the person's other devices can sync with this one. It does
 * nothing else: the server itself lives in the app's native code, and this
 * only stops Android from stopping the process.
 *
 * The notification is required by Android and says what is happening. Opening
 * it brings the app forward; its action stops the service (hosting stays
 * switched on and resumes when the app is opened again).
 */
class LibraryHostService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSharing()
            return START_NOT_STICKY
        }
        startInForeground()
        acquireWakeLock()
        // Not restarted by the system on its own: the app starts it when hosting is on.
        return START_NOT_STICKY
    }

    private fun startInForeground() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.library_host_channel),
                NotificationManager.IMPORTANCE_LOW,
            )
            channel.setShowBadge(false)
            manager.createNotificationChannel(channel)
        }
        val open = PendingIntent.getActivity(
            this,
            0,
            packageManager.getLaunchIntentForPackage(packageName),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stop = PendingIntent.getService(
            this,
            1,
            Intent(this, LibraryHostService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val builder =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL_ID)
            else Notification.Builder(this)
        val notification = builder
            .setContentTitle(getString(R.string.library_host_title))
            .setContentText(getString(R.string.library_host_text))
            .setSmallIcon(applicationInfo.icon)
            .setContentIntent(open)
            .setOngoing(true)
            .addAction(Notification.Action.Builder(0, getString(R.string.library_host_stop), stop).build())
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bookcubby:library-host").apply {
            setReferenceCounted(false)
            // Never held forever by mistake; the app renews it by starting the service again.
            acquire(WAKE_LOCK_MS)
        }
    }

    /** Android 15 limits how long a data-sync service may run; stop cleanly when told. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSharing()
    }

    private fun stopSharing() {
        stopSelf()
        // With the window already closed the process only exists to share.
        if (HostLifecycle.windowClosed) {
            Handler(Looper.getMainLooper()).postDelayed({
                if (HostLifecycle.windowClosed) Process.killProcess(Process.myPid())
            }, 500)
        }
    }

    override fun onDestroy() {
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL_ID = "library-host"
        private const val NOTIFICATION_ID = 4721
        private const val ACTION_STOP = "com.readest.native_bridge.STOP_LIBRARY_HOST"
        private const val WAKE_LOCK_MS = 6L * 60 * 60 * 1000
    }
}
