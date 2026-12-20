// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import android.app.Application
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import org.mozilla.geckoview.ContentBlocking
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoRuntimeSettings

class BrowserApp : Application() {
    /** Fuer Arbeit, die eine Activity ueberdauert (Abgleich, Wischen). */
    val bereich = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    lateinit var lesezeichen: LesezeichenSpeicher
        private set
    lateinit var einstellungen: Einstellungen
        private set
    lateinit var sitzung: Sitzung
        private set

    val tabs = Tabs()

    private var laufzeit: GeckoRuntime? = null

    /** Eine Gecko-Laufzeit je Prozess; nur im Hauptthread anlegen. */
    val runtime: GeckoRuntime
        get() = laufzeit ?: GeckoRuntime.create(this, einstellungenGecko()).also { laufzeit = it }

    override fun onCreate() {
        super.onCreate()
        lesezeichen = LesezeichenSpeicher(this)
        einstellungen = Einstellungen(this)
        sitzung = Sitzung(this)
    }

    private fun einstellungenGecko(): GeckoRuntimeSettings {
        val schutz = ContentBlocking.Settings.Builder()
            .antiTracking(ContentBlocking.AntiTracking.STRICT)
            .enhancedTrackingProtectionLevel(ContentBlocking.EtpLevel.STRICT)
            .cookieBehavior(ContentBlocking.CookieBehavior.ACCEPT_FIRST_PARTY_AND_ISOLATE_OTHERS)
            .safeBrowsing(ContentBlocking.SafeBrowsing.DEFAULT)
            .strictSocialTrackingProtection(true)
            .cookiePurging(true)
            .queryParameterStrippingEnabled(true)
            .build()
        return GeckoRuntimeSettings.Builder()
            .contentBlocking(schutz)
            .globalPrivacyControlEnabled(true)
            .preferredColorScheme(GeckoRuntimeSettings.COLOR_SCHEME_SYSTEM)
            // Passwoerter gehoeren in Rosenweg Passwort, nicht in einen geteilten Browser
            .loginAutofillEnabled(false)
            .aboutConfigEnabled(false)
            .remoteDebuggingEnabled(BuildConfig.DEBUG)
            .consoleOutput(BuildConfig.DEBUG)
            .debugLogging(BuildConfig.DEBUG)
            .build()
    }
}

val android.content.Context.app: BrowserApp get() = applicationContext as BrowserApp
