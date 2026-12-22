package com.mn.qmenu.selforder.kiosk

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.provider.Settings

internal object TabletIdentity {

    private val PLACEHOLDERS = setOf("unknown", "0", "02:00:00:00:00:00")

    fun read(context: Context): Map<String, String?> = mapOf(
        "wifiMac" to if (DeviceOwner.isActive(context)) clean(runCatching { DeviceOwner.wifiMac(context) }.getOrNull()) else null,
        "androidId" to clean(androidId(context)),
        "model" to "${Build.MANUFACTURER} ${Build.MODEL}",
        "os" to "Android ${Build.VERSION.RELEASE} (${Build.VERSION.SDK_INT})",
    )

    @SuppressLint("HardwareIds")
    private fun androidId(context: Context): String? =
        Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)

    private fun clean(value: String?): String? =
        value?.trim()?.takeUnless { it.isEmpty() || it.lowercase() in PLACEHOLDERS }
}
