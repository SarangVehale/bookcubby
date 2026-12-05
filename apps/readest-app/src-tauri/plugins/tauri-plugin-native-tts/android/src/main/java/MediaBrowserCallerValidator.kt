package com.readest.native_tts

/**
 * Who is allowed to browse Readest's media tree.
 *
 * MediaPlaybackService is `android:exported="true"` because Android Auto can
 * only reach it that way, so *any* installed app can bind it and call
 * onGetRoot. The tree now carries library metadata (titles, authors, cover
 * URIs), which is reading history and must not be readable by whatever happens
 * to be on the device.
 *
 * The decision is a pure function over plain data so it can be unit-tested
 * without a device: the service reads the caller's identity from
 * PackageManager and hands it here.
 */
internal data class CallerIdentity(
    val packageName: String,
    val uid: Int,
    /** Lowercase hex SHA-256 of each signing certificate. */
    val signatureSha256: Set<String>,
    /** Signed with the platform key (SystemUI, the media stack). */
    val platformSigned: Boolean,
    /** Holds android.permission.MEDIA_CONTENT_CONTROL. */
    val holdsMediaContentControl: Boolean,
    /** Part of the system image, whether or not it was updated since. */
    val preinstalled: Boolean = false,
)

/**
 * Why a caller was allowed, or that it was not. The reason is logged, so the
 * grant path on a real head unit can be read from logcat.
 */
internal enum class BrowseAccess {
    OWN_APP,
    PLATFORM_SIGNED,
    MEDIA_CONTENT_CONTROL,
    KNOWN_CERTIFICATE,
    PREINSTALLED_CLIENT,
    DENIED;

    val allowed: Boolean
        get() = this != DENIED
}

internal object MediaBrowserCallerValidator {
    /**
     * Packages we expect to browse. A package name alone is NOT trust: it only
     * rules out a sideloaded lookalike on a device where the real app is
     * already installed. It is used to label unknown callers in the log
     * so the certificates below can be filled in from what real devices
     * actually present.
     */
    val EXPECTED_MEDIA_CLIENTS = setOf(
        "com.google.android.projection.gearhead", // Android Auto
        "com.google.android.carassistant", // Auto's assistant
        "com.google.android.googlequicksearchbox", // Google Assistant
        "com.google.android.wearable.app", // Wear OS
        "com.android.car.media", // Android Automotive's media app (observed)
        "com.android.systemui",
        "com.android.bluetooth",
    )

    /**
     * Certificate pins, keyed by package name, values lowercase hex SHA-256,
     * for a client that is not preinstalled. Empty: fill it only with hashes
     * read from a real device (grep logcat for `browse caller`).
     */
    val TRUSTED_CERTIFICATES: Map<String, Set<String>> = emptyMap()

    fun evaluate(
        caller: CallerIdentity,
        ownUid: Int,
        trustedCertificates: Map<String, Set<String>> = TRUSTED_CERTIFICATES,
    ): BrowseAccess {
        if (caller.uid == ownUid) return BrowseAccess.OWN_APP
        if (caller.platformSigned) return BrowseAccess.PLATFORM_SIGNED
        // The platform only grants this to system/privileged apps, and it is
        // exactly "may drive other apps' media sessions".
        if (caller.holdsMediaContentControl) return BrowseAccess.MEDIA_CONTENT_CONTROL
        val pinned = trustedCertificates[caller.packageName].orEmpty()
        // An unpinned package must never pass: an empty pin set would otherwise
        // make `all { it in pinned }` vacuously true for a caller that presents
        // no signatures at all.
        if (pinned.isNotEmpty() && caller.signatureSha256.isNotEmpty() &&
            caller.signatureSha256.all { it in pinned }
        ) {
            return BrowseAccess.KNOWN_CERTIFICATE
        }
        // A preinstalled package holds its name for good: nothing installed
        // later can take it, so the name is proof enough.
        if (caller.preinstalled && caller.packageName in EXPECTED_MEDIA_CLIENTS) {
            return BrowseAccess.PREINSTALLED_CLIENT
        }
        return BrowseAccess.DENIED
    }
}
