package com.readest.native_bridge

/**
 * What the app's process knows about its own window. While this device is
 * sharing its library, closing the window (for example swiping the app out of
 * recent apps) leaves the process running so the server keeps answering. That
 * process cannot draw a new window, so the next launch starts a fresh one.
 */
object HostLifecycle {
    @Volatile
    var windowClosed = false
}
