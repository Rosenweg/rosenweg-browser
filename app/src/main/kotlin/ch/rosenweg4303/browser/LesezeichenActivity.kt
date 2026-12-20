// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.text.TextUtils
import android.text.format.DateFormat
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import ch.rosenweg4303.browser.kern.Knoten
import ch.rosenweg4303.browser.kern.Lesezeichen
import ch.rosenweg4303.browser.kern.Ordner
import ch.rosenweg4303.browser.kern.WURZEL
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import java.util.Date

/** Lesezeichen der Person (Nextcloud Bookmarks) ansehen, oeffnen, bearbeiten, ordnen. */
class LesezeichenActivity : Activity() {
    private val bereich = MainScope()
    private val speicher get() = app.lesezeichen
    private var ordner = WURZEL
    private var eintraege: List<Knoten> = emptyList()

    private lateinit var pfad: TextView
    private lateinit var status: TextView
    private lateinit var liste: ListView
    private lateinit var leer: TextView
    private lateinit var adapter: BaseAdapter

    private val dp get() = resources.displayMetrics.density

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        ordner = savedInstanceState?.getLong(ORDNER, WURZEL) ?: WURZEL
        aufbauen()
        bereich.launch {
            speicher.zustand.combine(speicher.status) { z, s -> z to s }.collect { neuZeichnen() }
        }
        bereich.launch { speicher.abgleichen() }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putLong(ORDNER, ordner)
    }

    override fun onDestroy() {
        bereich.cancel()
        super.onDestroy()
    }

    private fun aufbauen() {
        pfad = TextView(this).apply {
            textSize = 20f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(getColor(R.color.text))
            setPadding((20 * dp).toInt(), (16 * dp).toInt(), (20 * dp).toInt(), (4 * dp).toInt())
            setOnClickListener { hoch() }
        }
        status = TextView(this).apply {
            textSize = 12f
            setTextColor(getColor(R.color.text_schwach))
            setPadding((20 * dp).toInt(), 0, (20 * dp).toInt(), (8 * dp).toInt())
        }
        leer = TextView(this).apply {
            text = getString(R.string.ordner_leer)
            setTextColor(getColor(R.color.text_schwach))
            setPadding((20 * dp).toInt(), (24 * dp).toInt(), (20 * dp).toInt(), 0)
        }
        adapter = object : BaseAdapter() {
            override fun getCount() = eintraege.size
            override fun getItem(p: Int) = eintraege[p]
            override fun getItemId(p: Int) = eintraege[p].id
            override fun getView(p: Int, alt: View?, eltern: ViewGroup?): View = zeile(eintraege[p])
        }
        liste = ListView(this).apply {
            adapter = this@LesezeichenActivity.adapter
            emptyView = leer
            setOnItemClickListener { _, _, p, _ ->
                when (val k = eintraege[p]) {
                    is Ordner -> {
                        ordner = k.id
                        neuZeichnen()
                    }
                    is Lesezeichen -> {
                        setResult(RESULT_OK, Intent().putExtra(URL, k.url))
                        finish()
                    }
                }
            }
            setOnItemLongClickListener { _, _, p, _ ->
                bearbeiten(eintraege[p])
                true
            }
        }
        val knoepfe = LinearLayout(this).apply {
            gravity = Gravity.END
            addView(Button(this@LesezeichenActivity, null, android.R.attr.borderlessButtonStyle).apply {
                text = getString(R.string.neuer_ordner)
                setOnClickListener { ordnerNeu() }
            })
            addView(Button(this@LesezeichenActivity, null, android.R.attr.borderlessButtonStyle).apply {
                text = getString(R.string.jetzt_abgleichen)
                setOnClickListener { bereich.launch { speicher.abgleichen() } }
            })
        }
        val wurzel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(pfad)
            addView(status)
            addView(leer)
            addView(liste, LinearLayout.LayoutParams(-1, 0, 1f))
            addView(knoepfe)
        }
        ViewCompat.setOnApplyWindowInsetsListener(wurzel) { v, i ->
            val r = i.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(r.left, r.top, r.right, r.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(wurzel)
    }

    private fun zeile(k: Knoten): View {
        val zeichen = TextView(this).apply {
            text = if (k is Ordner) "📁" else "☆"
            textSize = 18f
            gravity = Gravity.CENTER
        }
        val titel = TextView(this).apply {
            text = k.titel
            textSize = 16f
            setSingleLine()
            ellipsize = TextUtils.TruncateAt.END
            setTextColor(getColor(R.color.text))
        }
        val text = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(titel)
            if (k is Lesezeichen) {
                addView(TextView(this@LesezeichenActivity).apply {
                    text = k.url
                    textSize = 12f
                    setSingleLine()
                    ellipsize = TextUtils.TruncateAt.END
                    setTextColor(getColor(R.color.text_schwach))
                })
            }
        }
        return LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding((12 * dp).toInt(), (10 * dp).toInt(), (20 * dp).toInt(), (10 * dp).toInt())
            addView(zeichen, LinearLayout.LayoutParams((40 * dp).toInt(), -2))
            addView(text, LinearLayout.LayoutParams(0, -2, 1f))
        }
    }

    private fun neuZeichnen() {
        val z = speicher.zustand.value
        status.text = statusText()
        if (z == null) {
            eintraege = emptyList()
            pfad.text = getString(R.string.lesezeichen)
            adapter.notifyDataSetChanged()
            return
        }
        val b = z.angezeigt
        if (ordner != WURZEL && b.ordnerMitId(ordner) == null) ordner = WURZEL
        eintraege = b.inhalt(ordner)
        val wege = b.pfad(ordner)
        pfad.text = if (wege.isEmpty()) getString(R.string.ordner_wurzel)
        else "‹ " + wege.joinToString(" › ") { it.titel }
        adapter.notifyDataSetChanged()
        zurueckAktualisieren()
    }

    private fun statusText(): String = when (val s = speicher.status.value) {
        AbgleichStatus.OhneKonto -> getString(R.string.status_ohne_konto)
        AbgleichStatus.Nie, AbgleichStatus.Laeuft -> getString(R.string.status_nie)
        is AbgleichStatus.Ok -> if (s.offen > 0) resources.getQuantityString(R.plurals.status_offen, s.offen, s.offen)
        else getString(R.string.status_ok, DateFormat.getTimeFormat(this).format(Date(s.zeit)))
        is AbgleichStatus.Fehler -> getString(R.string.status_fehler, s.text) +
            if (s.offen > 0) "\n" + resources.getQuantityString(R.plurals.status_offen, s.offen, s.offen) else ""
    }

    private fun hoch() {
        val z = speicher.zustand.value ?: return
        val wege = z.angezeigt.pfad(ordner)
        ordner = if (wege.size >= 2) wege[wege.size - 2].id else WURZEL
        neuZeichnen()
    }

    private fun feld(wert: String, hinweis: Int) = EditText(this).apply {
        setText(wert)
        hint = getString(hinweis)
        setSingleLine()
    }

    private fun bearbeiten(k: Knoten) {
        when (k) {
            is Lesezeichen -> {
                val titel = feld(k.titel, R.string.titel)
                val url = feld(k.url, R.string.adresse)
                AlertDialog.Builder(this).setTitle(R.string.bearbeiten)
                    .setView(rahmen(titel, url))
                    .setPositiveButton(R.string.ok) { _, _ ->
                        val u = url.text.toString().trim()
                        if (u.startsWith("http://") || u.startsWith("https://")) {
                            speicher.bearbeiten(k, u, titel.text.toString().trim().ifBlank { u })
                        }
                    }
                    .setNegativeButton(R.string.abbrechen, null)
                    .setNeutralButton(R.string.loeschen) { _, _ -> speicher.entfernen(ordner, k) }
                    .show()
            }
            is Ordner -> {
                val titel = feld(k.titel, R.string.titel)
                AlertDialog.Builder(this).setTitle(R.string.umbenennen)
                    .setView(rahmen(titel))
                    .setPositiveButton(R.string.ok) { _, _ ->
                        val t = titel.text.toString().trim()
                        if (t.isNotEmpty()) speicher.ordnerUmbenennen(k.id, t, ordner)
                    }
                    .setNegativeButton(R.string.abbrechen, null)
                    .setNeutralButton(R.string.loeschen) { _, _ ->
                        AlertDialog.Builder(this).setMessage(getString(R.string.ordner_loeschen_frage, k.titel))
                            .setPositiveButton(R.string.loeschen) { _, _ -> speicher.ordnerLoeschen(k.id) }
                            .setNegativeButton(R.string.abbrechen, null).show()
                    }
                    .show()
            }
        }
    }

    private fun ordnerNeu() {
        if (speicher.zustand.value == null) return
        val titel = feld("", R.string.titel)
        AlertDialog.Builder(this).setTitle(R.string.neuer_ordner).setView(rahmen(titel))
            .setPositiveButton(R.string.ok) { _, _ ->
                val t = titel.text.toString().trim()
                if (t.isNotEmpty()) speicher.ordnerNeu(t, ordner)
            }
            .setNegativeButton(R.string.abbrechen, null).show()
    }

    private fun rahmen(vararg v: View) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        val r = (20 * dp).toInt()
        setPadding(r, r / 2, r, 0)
        v.forEach { addView(it) }
    }

    // Zurueck geht einen Ordner hoch; in der Wurzel schliesst es (Android-Standard)
    private var zurueckRuf: Any? = null

    private fun zurueckAktualisieren() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val cb = (zurueckRuf as? OnBackInvokedCallback) ?: OnBackInvokedCallback { hoch() }.also { zurueckRuf = it }
        onBackInvokedDispatcher.unregisterOnBackInvokedCallback(cb)
        if (ordner != WURZEL) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb)
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK && ordner != WURZEL) {
            hoch()
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    companion object {
        const val URL = "url"
        private const val ORDNER = "ordner"
    }
}
