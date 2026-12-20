// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import android.app.Activity
import android.app.AlertDialog
import android.app.SearchManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.text.TextUtils
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.BaseAdapter
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.GridLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.PopupMenu
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.core.net.toUri
import androidx.core.text.htmlEncode
import androidx.core.view.isVisible
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import ch.rosenweg4303.browser.kern.Adresse
import ch.rosenweg4303.browser.kern.FesteOrdner
import ch.rosenweg4303.browser.kern.Lesezeichen
import ch.rosenweg4303.browser.kern.Suchmaschine
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.BuildConfig as GeckoBuildConfig
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSessionSettings
import org.mozilla.geckoview.GeckoView
import org.mozilla.geckoview.GeckoWebExecutor
import org.mozilla.geckoview.WebRequest
import org.mozilla.geckoview.WebRequestError
import org.mozilla.geckoview.WebResponse
import java.net.URISyntaxException

/** Browserfenster: Adressleiste, Seite (GeckoView), Startseite mit Lesezeichen, Tabs, Menue. */
class HauptActivity : Activity() {
    private val bereich = MainScope()
    private val tabs get() = app.tabs
    private val aktiv get() = tabs.aktiv

    private lateinit var wurzel: LinearLayout
    private lateinit var leiste: LinearLayout
    private lateinit var adresse: EditText
    private lateinit var tabKnopf: TextView
    private lateinit var fortschritt: ProgressBar
    private lateinit var suchleiste: LinearLayout
    private lateinit var suchfeld: EditText
    private lateinit var suchTreffer: TextView
    private lateinit var gecko: GeckoView
    private lateinit var startseite: ScrollView
    private lateinit var kacheln: GridLayout
    private lateinit var startHinweis: TextView

    private lateinit var eingaben: Eingaben
    private lateinit var rechte: Rechte
    private var vollbild = false
    private var regelmaessig: Job? = null
    private var zurueckRuf: Any? = null

    private val dp get() = resources.displayMetrics.density

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        eingaben = Eingaben(this)
        rechte = Rechte(this)
        aufbauen()
        app.sitzung.beimWischen = { allesSchliessen() }
        if (tabs.liste.isEmpty()) neuerTab(null) else tabs.liste.forEach { einrichten(it) }
        anzeigen(aktiv ?: tabs.liste.first())
        oeffnen(intent)

        bereich.launch {
            app.lesezeichen.zustand.combine(app.lesezeichen.status) { z, s -> z to s }.collect {
                startseiteFuellen()
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) zurueckEinrichten()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        oeffnen(intent)
    }

    override fun onResume() {
        super.onResume()
        regelmaessig = bereich.launch {
            app.sitzung.pruefen()
            while (isActive) {
                delay(5 * 60_000L)
                app.lesezeichen.abgleichen()
            }
        }
    }

    override fun onPause() {
        regelmaessig?.cancel()
        super.onPause()
    }

    override fun onDestroy() {
        if (app.sitzung.beimWischen != null) app.sitzung.beimWischen = null
        tabs.liste.forEach { loesen(it) }
        gecko.releaseSession()
        bereich.cancel()
        super.onDestroy()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        when (requestCode) {
            Eingaben.DATEI_WAHL -> eingaben.dateiGewaehlt(resultCode, data)
            LESEZEICHEN -> data?.getStringExtra(LesezeichenActivity.URL)?.let { laden(it) }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == Rechte.ANDROID_RECHTE) rechte.androidErgebnis(grantResults)
    }

    // ---------- Aufbau ----------

    private fun aufbauen() {
        val farbeLeiste = getColor(R.color.leiste)
        adressleisteAufbauen(farbeLeiste)
        fortschritt = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            visibility = View.GONE
        }
        suchleisteAufbauen()
        gecko = GeckoView(this)
        startHinweis = TextView(this).apply {
            setTextColor(getColor(R.color.text_schwach))
            setPadding((24 * dp).toInt(), (16 * dp).toInt(), (24 * dp).toInt(), (24 * dp).toInt())
        }
        kacheln = GridLayout(this).apply {
            columnCount = 4
            setPadding((12 * dp).toInt(), (24 * dp).toInt(), (12 * dp).toInt(), 0)
        }
        startseite = ScrollView(this).apply {
            setBackgroundColor(getColor(R.color.grund))
            addView(LinearLayout(this@HauptActivity).apply {
                orientation = LinearLayout.VERTICAL
                addView(kacheln)
                addView(startHinweis)
            })
        }
        val inhalt = FrameLayout(this).apply {
            addView(gecko)
            addView(startseite)
        }
        wurzel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(farbeLeiste)
            addView(leiste)
            addView(fortschritt, LinearLayout.LayoutParams(-1, (3 * dp).toInt()))
            addView(suchleiste)
            addView(inhalt, LinearLayout.LayoutParams(-1, 0, 1f))
        }
        ViewCompat.setOnApplyWindowInsetsListener(wurzel) { v, i ->
            val r = i.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime() or
                WindowInsetsCompat.Type.displayCutout())
            if (vollbild) v.setPadding(0, 0, 0, 0) else v.setPadding(r.left, r.top, r.right, r.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(wurzel)
    }

    private fun adressleisteAufbauen(farbeLeiste: Int) {
        tabKnopf = TextView(this).apply {
            gravity = Gravity.CENTER
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(getColor(R.color.text))
            background = GradientDrawable().apply {
                setStroke((2 * dp).toInt(), getColor(R.color.text))
                cornerRadius = 4 * dp
            }
            contentDescription = getString(R.string.tabs)
            setOnClickListener { tabsZeigen() }
        }
        adresse = EditText(this).apply {
            hint = getString(R.string.adresse_hinweis)
            setSingleLine()
            textSize = 16f
            imeOptions = EditorInfo.IME_ACTION_GO or EditorInfo.IME_FLAG_NO_EXTRACT_UI
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
            background = GradientDrawable().apply {
                setColor(getColor(R.color.grund))
                cornerRadius = 20 * dp
            }
            setPadding((14 * dp).toInt(), (8 * dp).toInt(), (14 * dp).toInt(), (8 * dp).toInt())
            setSelectAllOnFocus(true)
            setOnFocusChangeListener { _, f ->
                if (f) setText(aktiv?.url?.takeUnless { it == "about:blank" }.orEmpty()) else leisteAktualisieren()
            }
            setOnEditorActionListener { _, id, ev ->
                if (id == EditorInfo.IME_ACTION_GO || ev?.keyCode == KeyEvent.KEYCODE_ENTER) {
                    laden(Adresse.ausEingabe(text.toString(), app.einstellungen.suchmaschine))
                    true
                } else {
                    false
                }
            }
        }
        val menue = ImageButton(this).apply {
            setImageResource(android.R.drawable.ic_menu_more)
            setBackgroundColor(0)
            contentDescription = getString(R.string.menue)
            setOnClickListener { menueZeigen(it) }
        }
        leiste = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(farbeLeiste)
            setPadding((8 * dp).toInt(), (6 * dp).toInt(), (2 * dp).toInt(), (6 * dp).toInt())
            addView(adresse, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(tabKnopf, LinearLayout.LayoutParams((30 * dp).toInt(), (30 * dp).toInt()).apply {
                marginStart = (10 * dp).toInt()
            })
            addView(menue, LinearLayout.LayoutParams((44 * dp).toInt(), (44 * dp).toInt()))
        }
    }

    private fun suchleisteAufbauen() {
        suchfeld = EditText(this).apply {
            hint = getString(R.string.suche_hinweis)
            setSingleLine()
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            setOnEditorActionListener { _, _, _ ->
                suchen(text.toString(), rueckwaerts = false, neu = true)
                true
            }
        }
        suchTreffer = TextView(this).apply { setPadding((8 * dp).toInt(), 0, (8 * dp).toInt(), 0) }
        fun knopf(bild: Int, wozu: Int, tun: () -> Unit) = ImageButton(this).apply {
            setImageResource(bild)
            setBackgroundColor(0)
            contentDescription = getString(wozu)
            setOnClickListener { tun() }
        }
        suchleiste = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            visibility = View.GONE
            setPadding((8 * dp).toInt(), 0, 0, 0)
            addView(suchfeld, LinearLayout.LayoutParams(0, -2, 1f))
            addView(suchTreffer)
            addView(knopf(android.R.drawable.arrow_up_float, R.string.seite_suchen) {
                suchen(suchfeld.text.toString(), rueckwaerts = true, neu = false)
            })
            addView(knopf(android.R.drawable.arrow_down_float, R.string.seite_suchen) {
                suchen(suchfeld.text.toString(), rueckwaerts = false, neu = false)
            })
            addView(knopf(android.R.drawable.ic_menu_close_clear_cancel, R.string.schliessen) { sucheSchliessen() })
        }
    }

    // ---------- Tabs ----------

    private fun neuerTab(url: String?, eltern: Tab? = null): Tab {
        val t = Tab.neu()
        t.eltern = eltern
        t.session.open(app.runtime)
        einrichten(t)
        tabs.liste += t
        if (url != null) t.session.loadUri(url)
        return t
    }

    private fun anzeigen(t: Tab) {
        val alt = tabs.aktiv
        if (alt != null && alt !== t) alt.session.setActive(false)
        tabs.aktiv = t
        if (gecko.session !== t.session) {
            gecko.releaseSession()
            gecko.setSession(t.session)
        }
        t.session.setActive(true)
        sucheSchliessen()
        leisteAktualisieren()
    }

    private fun schliessen(t: Tab) {
        val i = tabs.liste.indexOf(t)
        if (i < 0) return
        tabs.liste.removeAt(i)
        if (tabs.aktiv === t) {
            val weiter = t.eltern?.takeIf { it in tabs.liste }
                ?: tabs.liste.getOrNull(i.coerceAtMost(tabs.liste.size - 1))
                ?: neuerTab(null)
            gecko.releaseSession()
            anzeigen(weiter)
        }
        tabs.liste.filter { it.eltern === t }.forEach { it.eltern = null }
        loesen(t)
        t.session.close()
        leisteAktualisieren()
    }

    /** Abmelden: alle Tabs zu, ein leerer neuer (Sitzung.wischen loescht danach die Gecko-Daten). */
    private fun allesSchliessen() {
        gecko.releaseSession()
        tabs.liste.forEach { loesen(it) }
        tabs.alleSchliessen()
        anzeigen(neuerTab(null))
    }

    private fun tabsZeigen() {
        lateinit var dlg: AlertDialog
        val liste = ListView(this)
        val adapter = object : BaseAdapter() {
            override fun getCount() = tabs.liste.size
            override fun getItem(p: Int) = tabs.liste[p]
            override fun getItemId(p: Int) = p.toLong()
            override fun getView(p: Int, alt: View?, eltern: ViewGroup?): View {
                val t = tabs.liste[p]
                val text = TextView(this@HauptActivity).apply {
                    text = t.titel.ifBlank { if (t.leer) getString(R.string.neuer_tab) else Adresse.kurz(t.url) }
                    setSingleLine()
                    ellipsize = TextUtils.TruncateAt.END
                    textSize = 16f
                    if (t === tabs.aktiv) setTypeface(typeface, Typeface.BOLD)
                    setPadding((20 * dp).toInt(), (14 * dp).toInt(), 0, (14 * dp).toInt())
                }
                val zu = ImageButton(this@HauptActivity).apply {
                    setImageResource(android.R.drawable.ic_menu_close_clear_cancel)
                    setBackgroundColor(0)
                    contentDescription = getString(R.string.schliessen)
                    isFocusable = false
                    setOnClickListener {
                        schliessen(t)
                        notifyDataSetChanged()
                    }
                }
                return LinearLayout(this@HauptActivity).apply {
                    gravity = Gravity.CENTER_VERTICAL
                    addView(text, LinearLayout.LayoutParams(0, -2, 1f))
                    addView(zu)
                }
            }
        }
        liste.adapter = adapter
        liste.setOnItemClickListener { _, _, p, _ ->
            anzeigen(tabs.liste[p])
            dlg.dismiss()
        }
        dlg = AlertDialog.Builder(this).setTitle(R.string.tabs).setView(liste)
            .setPositiveButton(R.string.neuer_tab) { _, _ -> neuerTabZeigen() }
            .setNeutralButton(R.string.alle_schliessen) { _, _ -> allesSchliessen() }
            .show()
    }

    private fun neuerTabZeigen() {
        anzeigen(neuerTab(null))
        adresse.requestFocus()
        getSystemService(InputMethodManager::class.java).showSoftInput(adresse, 0)
    }

    // ---------- Laden, Intents ----------

    private fun laden(url: String) {
        val t = aktiv ?: return
        adresse.clearFocus()
        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(adresse.windowToken, 0)
        if (!Adresse.selbstLaden(url)) {
            if (Adresse.anAndereApp(url)) anAndereApp(url)
            return
        }
        t.url = url
        t.session.loadUri(url)
        leisteAktualisieren()
    }

    private fun oeffnen(i: Intent?) {
        val url = when (i?.action) {
            Intent.ACTION_VIEW -> i.dataString
            Intent.ACTION_WEB_SEARCH -> i.getStringExtra(SearchManager.QUERY)
                ?.let { Adresse.ausEingabe(it, app.einstellungen.suchmaschine) }
            Intent.ACTION_SEND -> i.getStringExtra(Intent.EXTRA_TEXT)?.let { text ->
                val link = Regex("https?://\\S+").find(text)?.value
                link ?: Adresse.ausEingabe(text, app.einstellungen.suchmaschine)
            }
            else -> null
        } ?: return
        if (!Adresse.selbstLaden(url)) return
        // Leerer Tab: wiederverwenden; sonst neuer Tab (Zurueck schliesst ihn wieder)
        val t = aktiv?.takeIf { it.leer && !it.laedt } ?: neuerTab(null)
        anzeigen(t)
        laden(url)
        i?.action = null
    }

    private fun anAndereApp(url: String) {
        val intent = if (url.startsWith("intent:", ignoreCase = true)) {
            try {
                Intent.parseUri(url, Intent.URI_INTENT_SCHEME).apply {
                    // nur was ein Link darf: keine bestimmte Komponente, nur BROWSABLE
                    component = null
                    selector = null
                    addCategory(Intent.CATEGORY_BROWSABLE)
                }
            } catch (_: URISyntaxException) {
                return
            }
        } else {
            Intent(Intent.ACTION_VIEW, url.toUri()).addCategory(Intent.CATEGORY_BROWSABLE)
        }
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            val ersatz = intent.getStringExtra("browser_fallback_url")
            if (ersatz != null && Adresse.selbstLaden(ersatz)) laden(ersatz)
            else Toast.makeText(this, R.string.keine_app, Toast.LENGTH_SHORT).show()
        }
    }

    // ---------- Delegates ----------

    private fun einrichten(t: Tab) {
        val s = t.session
        s.promptDelegate = eingaben
        s.permissionDelegate = rechte
        s.navigationDelegate = object : GeckoSession.NavigationDelegate {
            override fun onLocationChange(
                session: GeckoSession,
                url: String?,
                perms: MutableList<GeckoSession.PermissionDelegate.ContentPermission>,
                hasUserGesture: Boolean,
            ) {
                t.url = url.orEmpty()
                if (t === aktiv) leisteAktualisieren()
            }

            override fun onCanGoBack(session: GeckoSession, kann: Boolean) {
                t.zurueck = kann
                if (t === aktiv) zurueckAktualisieren()
            }

            override fun onCanGoForward(session: GeckoSession, kann: Boolean) {
                t.vor = kann
            }

            override fun onLoadRequest(
                session: GeckoSession,
                req: GeckoSession.NavigationDelegate.LoadRequest,
            ): GeckoResult<AllowOrDeny> {
                if (Adresse.selbstLaden(req.uri)) return GeckoResult.fromValue(AllowOrDeny.ALLOW)
                if (Adresse.anAndereApp(req.uri) && (req.hasUserGesture || req.isDirectNavigation)) anAndereApp(req.uri)
                return GeckoResult.fromValue(AllowOrDeny.DENY)
            }

            override fun onNewSession(session: GeckoSession, uri: String): GeckoResult<GeckoSession> {
                val neu = Tab.neu()
                neu.eltern = t
                neu.url = uri
                einrichten(neu)
                tabs.liste += neu
                anzeigen(neu)
                return GeckoResult.fromValue(neu.session)
            }

            override fun onLoadError(
                session: GeckoSession,
                uri: String?,
                fehler: WebRequestError,
            ): GeckoResult<String> = GeckoResult.fromValue(fehlerSeite(uri.orEmpty(), fehler))
        }
        s.progressDelegate = object : GeckoSession.ProgressDelegate {
            override fun onPageStart(session: GeckoSession, url: String) {
                t.laedt = true
                t.url = url
                if (t === aktiv) leisteAktualisieren()
            }

            override fun onPageStop(session: GeckoSession, success: Boolean) {
                t.laedt = false
                if (t === aktiv) leisteAktualisieren()
            }

            override fun onProgressChange(session: GeckoSession, progress: Int) {
                t.fortschritt = progress
                if (t === aktiv) leisteAktualisieren()
            }

            override fun onSessionStateChange(session: GeckoSession, state: GeckoSession.SessionState) {
                t.zustand = state
            }
        }
        s.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onTitleChange(session: GeckoSession, title: String?) {
                t.titel = title.orEmpty()
            }

            override fun onCloseRequest(session: GeckoSession) = schliessen(t)

            override fun onFullScreen(session: GeckoSession, voll: Boolean) = vollbildSetzen(voll)

            override fun onContextMenu(
                session: GeckoSession,
                x: Int,
                y: Int,
                e: GeckoSession.ContentDelegate.ContextElement,
            ) = kontextMenue(t, e)

            override fun onExternalResponse(session: GeckoSession, response: WebResponse) =
                Herunterladen.speichern(this@HauptActivity, response)

            override fun onCrash(session: GeckoSession) = neuStarten(t)

            override fun onKill(session: GeckoSession) = neuStarten(t)
        }
    }

    private fun loesen(t: Tab) {
        val s = t.session
        s.promptDelegate = null
        s.permissionDelegate = null
        s.navigationDelegate = null
        s.progressDelegate = null
        s.contentDelegate = null
    }

    /** Inhaltsprozess abgestuerzt oder beendet: Sitzung neu, Verlauf wiederherstellen. */
    private fun neuStarten(t: Tab) {
        val warAktiv = t === aktiv
        if (warAktiv) gecko.releaseSession()
        loesen(t)
        t.session.close()
        val neu = Tab.neu().also {
            it.url = t.url
            it.titel = t.titel
            it.eltern = t.eltern
        }
        neu.session.open(app.runtime)
        einrichten(neu)
        val z = t.zustand
        if (z != null) neu.session.restoreState(z) else if (!t.leer) neu.session.loadUri(t.url)
        tabs.liste[tabs.liste.indexOf(t)] = neu
        tabs.liste.filter { it.eltern === t }.forEach { it.eltern = neu }
        if (warAktiv) {
            tabs.aktiv = null
            anzeigen(neu)
        }
    }

    private fun fehlerSeite(uri: String, f: WebRequestError): String {
        val titel = getString(R.string.seite_fehler)
        val html = "<!doctype html><meta name=viewport content='width=device-width'>" +
            "<title>${esc(titel)}</title><body style='font-family:sans-serif;padding:24px;color:#201A1A'>" +
            "<h2 style='color:#AF101A'>${esc(titel)}</h2><p>${esc(uri)}</p>" +
            "<p style='color:#6F5F5F'>Fehler ${f.category}/${f.code}</p></body>"
        return "data:text/html;charset=utf-8," + android.net.Uri.encode(html)
    }

    private fun esc(s: String) = s.htmlEncode()

    // ---------- Anzeige ----------

    private fun leisteAktualisieren() {
        val t = aktiv ?: return
        if (!adresse.hasFocus()) adresse.setText(if (t.leer) "" else Adresse.kurz(t.url))
        tabKnopf.text = if (tabs.liste.size > 99) ":D" else tabs.liste.size.toString()
        fortschritt.visibility = if (t.laedt && t.fortschritt < 100) View.VISIBLE else View.GONE
        fortschritt.progress = t.fortschritt
        startseite.visibility = if (t.leer && !t.laedt) View.VISIBLE else View.GONE
        zurueckAktualisieren()
    }

    private fun startseiteFuellen() {
        kacheln.removeAllViews()
        val z = app.lesezeichen.zustand.value
        if (z == null) {
            startHinweis.text = getString(R.string.start_ohne_konto)
            return
        }
        val b = z.angezeigt
        val liste = (b.fester(FesteOrdner.LEISTE) ?: b.fester(FesteOrdner.MOBIL))?.kinder
            ?.filterIsInstance<Lesezeichen>().orEmpty().take(16)
        startHinweis.text = if (liste.isEmpty()) getString(R.string.start_leer) else ""
        val breite = (resources.displayMetrics.widthPixels - 24 * dp) / 4
        liste.forEach { lz -> kacheln.addView(kachel(lz), GridLayout.LayoutParams().apply { width = breite.toInt() }) }
    }

    private fun kachel(lz: Lesezeichen): View {
        val host = lz.url.toUri().host.orEmpty().removePrefix("www.")
        val zeichen = TextView(this).apply {
            text = (host.firstOrNull() ?: '?').uppercase()
            gravity = Gravity.CENTER
            textSize = 20f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(getColor(R.color.haupt))
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(getColor(R.color.kachel))
            }
        }
        val titel = TextView(this).apply {
            text = lz.titel.ifBlank { host }
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            gravity = Gravity.CENTER_HORIZONTAL
            textSize = 12f
            setTextColor(getColor(R.color.text))
        }
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, (8 * dp).toInt(), 0, (8 * dp).toInt())
            addView(zeichen, LinearLayout.LayoutParams((52 * dp).toInt(), (52 * dp).toInt()))
            addView(titel, LinearLayout.LayoutParams(-1, -2).apply { topMargin = (6 * dp).toInt() })
            setOnClickListener { laden(lz.url) }
        }
    }

    private fun vollbildSetzen(voll: Boolean) {
        vollbild = voll
        leiste.visibility = if (voll) View.GONE else View.VISIBLE
        val c = WindowCompat.getInsetsController(window, wurzel)
        if (voll) {
            c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            c.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            c.show(WindowInsetsCompat.Type.systemBars())
        }
        ViewCompat.requestApplyInsets(wurzel)
        zurueckAktualisieren()
    }

    // ---------- Menue ----------

    private fun menueZeigen(anker: View) {
        val t = aktiv ?: return
        val m = PopupMenu(this, anker)
        val lz = app.lesezeichen
        m.menu.add(0, 1, 0, R.string.neuer_tab)
        m.menu.add(0, 2, 0, R.string.lesezeichen)
        if (!t.leer && lz.hatKonto) {
            m.menu.add(0, 3, 0, if (lz.istGemerkt(t.url)) R.string.vergessen else R.string.merken)
        }
        if (!t.leer) {
            m.menu.add(0, 4, 0, R.string.teilen)
            m.menu.add(0, 5, 0, R.string.seite_suchen)
            m.menu.add(0, 6, 0, R.string.desktop).setCheckable(true).isChecked = t.desktop
            m.menu.add(0, 7, 0, R.string.neu_laden)
        }
        if (t.vor) m.menu.add(0, 8, 0, R.string.vor)
        m.menu.add(0, 9, 0, R.string.suchmaschine)
        m.menu.add(0, 10, 0, R.string.ueber)
        m.setOnMenuItemClickListener {
            when (it.itemId) {
                1 -> neuerTabZeigen()
                2 -> startActivityForResult(
                    Intent(this, LesezeichenActivity::class.java), LESEZEICHEN,
                )
                3 -> if (lz.istGemerkt(t.url)) {
                    lz.vergessen(t.url)
                    Toast.makeText(this, R.string.entfernt, Toast.LENGTH_SHORT).show()
                } else {
                    lz.merken(t.url, t.titel)
                    Toast.makeText(this, R.string.gemerkt, Toast.LENGTH_SHORT).show()
                }
                4 -> teilen(t.url, t.titel)
                5 -> sucheOeffnen()
                6 -> desktopUmschalten(t)
                7 -> t.session.reload()
                8 -> t.session.goForward()
                9 -> suchmaschineWaehlen()
                10 -> ueberZeigen()
            }
            true
        }
        m.show()
    }

    private fun teilen(url: String, titel: String?) {
        val i = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url)
        if (!titel.isNullOrBlank()) i.putExtra(Intent.EXTRA_SUBJECT, titel)
        startActivity(Intent.createChooser(i, null))
    }

    private fun desktopUmschalten(t: Tab) {
        t.desktop = !t.desktop
        t.session.settings.userAgentMode =
            if (t.desktop) GeckoSessionSettings.USER_AGENT_MODE_DESKTOP else GeckoSessionSettings.USER_AGENT_MODE_MOBILE
        t.session.settings.viewportMode =
            if (t.desktop) GeckoSessionSettings.VIEWPORT_MODE_DESKTOP else GeckoSessionSettings.VIEWPORT_MODE_MOBILE
        t.session.reload()
    }

    private fun suchmaschineWaehlen() {
        val alle = Suchmaschine.entries
        AlertDialog.Builder(this).setTitle(R.string.suchmaschine)
            .setSingleChoiceItems(
                alle.map { it.anzeige }.toTypedArray(),
                alle.indexOf(app.einstellungen.suchmaschine),
            ) { d, i ->
                app.einstellungen.suchmaschine = alle[i]
                d.dismiss()
            }
            .show()
    }

    private fun ueberZeigen() {
        AlertDialog.Builder(this).setTitle(R.string.app_name)
            .setMessage(getString(R.string.ueber_text, BuildConfig.VERSION_NAME, GeckoBuildConfig.MOZILLA_VERSION))
            .setPositiveButton(R.string.ok, null)
            .show()
    }

    private fun kontextMenue(t: Tab, e: GeckoSession.ContentDelegate.ContextElement) {
        val link = e.linkUri?.takeIf { Adresse.selbstLaden(it) }
        val bild = e.srcUri?.takeIf {
            e.type == GeckoSession.ContentDelegate.ContextElement.TYPE_IMAGE && Adresse.selbstLaden(it)
        }
        val wahl = mutableListOf<Pair<Int, () -> Unit>>()
        if (link != null) {
            wahl += R.string.link_neuer_tab to { neuerTab(link, eltern = t) }
            wahl += R.string.link_kopieren to { kopieren(link) }
            wahl += R.string.link_teilen to { teilen(link, e.linkText) }
        }
        if (bild != null) wahl += R.string.bild_speichern to { bildLaden(bild) }
        if (wahl.isEmpty()) return
        AlertDialog.Builder(this).setTitle(e.title ?: link ?: bild)
            .setItems(wahl.map { getString(it.first) }.toTypedArray()) { _, i ->
                wahl[i].second()
                leisteAktualisieren()
            }
            .show()
    }

    private fun kopieren(text: String) {
        getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(text, text))
        // ab Android 13 zeigt das System selbst an, dass kopiert wurde
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            Toast.makeText(this, R.string.kopiert, Toast.LENGTH_SHORT).show()
        }
    }

    private fun bildLaden(url: String) {
        GeckoWebExecutor(app.runtime).fetch(WebRequest.Builder(url).build()).accept({ r ->
            if (r != null) runOnUiThread { Herunterladen.speichern(this, r) }
        }, { f ->
            runOnUiThread {
                val text = getString(R.string.download_fehler, f?.message.orEmpty())
                Toast.makeText(this, text, Toast.LENGTH_LONG).show()
            }
        })
    }

    // ---------- Auf Seite suchen ----------

    private fun sucheOeffnen() {
        suchleiste.visibility = View.VISIBLE
        suchfeld.requestFocus()
        getSystemService(InputMethodManager::class.java).showSoftInput(suchfeld, 0)
        aktiv?.session?.finder?.displayFlags = GeckoSession.FINDER_DISPLAY_HIGHLIGHT_ALL
        zurueckAktualisieren()
    }

    private fun sucheSchliessen() {
        if (!::suchleiste.isInitialized || !suchleiste.isVisible) return
        suchleiste.visibility = View.GONE
        suchTreffer.text = ""
        aktiv?.session?.finder?.clear()
        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(suchfeld.windowToken, 0)
        zurueckAktualisieren()
    }

    private fun suchen(text: String, rueckwaerts: Boolean, neu: Boolean) {
        if (text.isEmpty()) return
        val flags = if (rueckwaerts) GeckoSession.FINDER_FIND_BACKWARDS else 0
        aktiv?.session?.finder?.find(if (neu) text else null, flags)?.accept { r ->
            runOnUiThread {
                suchTreffer.text = if (r == null || !r.found) getString(R.string.kein_treffer)
                else getString(R.string.treffer, r.current, r.total)
            }
        }
    }

    // ---------- Zurueck ----------

    /** Was "Zurueck" jetzt tut; false: nichts mehr (App in den Hintergrund). */
    private fun zurueck(): Boolean {
        val t = aktiv ?: return false
        when {
            vollbild -> t.session.exitFullScreen()
            suchleiste.isVisible -> sucheSchliessen()
            adresse.hasFocus() -> {
                adresse.clearFocus()
                getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(adresse.windowToken, 0)
            }
            t.zurueck -> t.session.goBack()
            t.eltern != null || (tabs.liste.size > 1 && !t.leer) -> schliessen(t)
            else -> return false
        }
        return true
    }

    private fun zurueckAktualisieren() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        // nichts mehr zurueck: Callback weg, damit Android die Zurueck-Animation zum Startbildschirm zeigt
        val t = aktiv
        val braucht = t != null && (vollbild || t.zurueck || t.eltern != null || (tabs.liste.size > 1 && !t.leer) ||
            (::suchleiste.isInitialized && suchleiste.isVisible))
        val d = onBackInvokedDispatcher
        val cb = zurueckRuf as? OnBackInvokedCallback ?: return
        d.unregisterOnBackInvokedCallback(cb)
        if (braucht) d.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb)
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun zurueckEinrichten() {
        zurueckRuf = OnBackInvokedCallback { if (!zurueck()) moveTaskToBack(true) }
        zurueckAktualisieren()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        // bis Android 12 (ab 13: OnBackInvokedCallback oben)
        if (keyCode == KeyEvent.KEYCODE_BACK && zurueck()) return true
        return super.onKeyDown(keyCode, event)
    }

    private companion object {
        const val LESEZEICHEN = 43
    }
}
