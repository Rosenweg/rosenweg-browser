// SPDX-License-Identifier: GPL-3.0-or-later
package ch.rosenweg4303.browser

import android.app.Activity
import android.app.AlertDialog
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.core.net.toUri
import android.text.InputType
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Toast
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSession.PromptDelegate
import org.mozilla.geckoview.GeckoSession.PromptDelegate.PromptResponse
import java.util.Calendar
import java.util.Locale

/** Dialoge der Websites (alert, confirm, prompt, Auswahl, Datei, Anmeldung …) als Android-Dialoge. */
class Eingaben(private val a: Activity) : PromptDelegate {
    private var datei: Pair<PromptDelegate.FilePrompt, GeckoResult<PromptResponse>>? = null

    /** Einmal beantworten: Antwort aus einem Knopf, sonst beim Schliessen [abbruch]. */
    private class Antwort(val abbruch: () -> PromptResponse) {
        val r = GeckoResult<PromptResponse>()
        private var fertig = false
        fun mit(p: PromptResponse) {
            if (!fertig) {
                fertig = true
                r.complete(p)
            }
        }
        fun ab() = mit(abbruch())
    }

    private fun dialog(antwort: Antwort, titel: String?): AlertDialog.Builder =
        AlertDialog.Builder(a).apply {
            if (!titel.isNullOrBlank()) setTitle(titel)
            setOnDismissListener { antwort.ab() }
        }

    override fun onAlertPrompt(s: GeckoSession, p: PromptDelegate.AlertPrompt): GeckoResult<PromptResponse> {
        val w = Antwort { p.dismiss() }
        dialog(w, p.title).setMessage(p.message).setPositiveButton(R.string.ok) { _, _ -> w.ab() }.show()
        return w.r
    }

    override fun onButtonPrompt(s: GeckoSession, p: PromptDelegate.ButtonPrompt): GeckoResult<PromptResponse> {
        val w = Antwort { p.dismiss() }
        dialog(w, p.title).setMessage(p.message)
            .setPositiveButton(R.string.ok) { _, _ -> w.mit(p.confirm(PromptDelegate.ButtonPrompt.Type.POSITIVE)) }
            .setNegativeButton(R.string.abbrechen) { _, _ ->
                w.mit(p.confirm(PromptDelegate.ButtonPrompt.Type.NEGATIVE))
            }
            .show()
        return w.r
    }

    override fun onTextPrompt(s: GeckoSession, p: PromptDelegate.TextPrompt): GeckoResult<PromptResponse> {
        val w = Antwort { p.dismiss() }
        val feld = EditText(a).apply {
            setText(p.defaultValue.orEmpty())
            setSingleLine()
        }
        dialog(w, p.title).setMessage(p.message).setView(rahmen(feld))
            .setPositiveButton(R.string.ok) { _, _ -> w.mit(p.confirm(feld.text.toString())) }
            .setNegativeButton(R.string.abbrechen, null)
            .show()
        return w.r
    }

    override fun onAuthPrompt(s: GeckoSession, p: PromptDelegate.AuthPrompt): GeckoResult<PromptResponse> {
        val w = Antwort { p.dismiss() }
        val nurPasswort = p.authOptions.flags and PromptDelegate.AuthPrompt.AuthOptions.Flags.ONLY_PASSWORD != 0
        val name = EditText(a).apply {
            hint = a.getString(R.string.benutzername)
            setText(p.authOptions.username.orEmpty())
            setSingleLine()
        }
        val pw = EditText(a).apply {
            hint = a.getString(R.string.passwort)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        val inhalt = LinearLayout(a).apply {
            orientation = LinearLayout.VERTICAL
            if (!nurPasswort) addView(name)
            addView(pw)
        }
        dialog(w, p.title ?: a.getString(R.string.anmeldung_bei, p.authOptions.uri.orEmpty().toUri().host.orEmpty()))
            .setMessage(p.message).setView(rahmen(inhalt))
            .setPositiveButton(R.string.ok) { _, _ ->
                w.mit(
                    if (nurPasswort) p.confirm(pw.text.toString())
                    else p.confirm(name.text.toString(), pw.text.toString()),
                )
            }
            .setNegativeButton(R.string.abbrechen, null)
            .show()
        return w.r
    }

    override fun onChoicePrompt(s: GeckoSession, p: PromptDelegate.ChoicePrompt): GeckoResult<PromptResponse> {
        val w = Antwort { p.dismiss() }
        // Gruppen (optgroup) flach: Titel der Gruppe als gesperrter Eintrag
        val flach = mutableListOf<PromptDelegate.ChoicePrompt.Choice>()
        fun sammeln(l: Array<PromptDelegate.ChoicePrompt.Choice>?) {
            l?.forEach { c ->
                if (c.separator) return@forEach
                flach += c
                sammeln(c.items)
            }
        }
        sammeln(p.choices)
        val wahlbar = flach.filter { it.items == null && !it.disabled }
        val texte = wahlbar.map { it.label }.toTypedArray()
        val d = dialog(w, p.title ?: p.message)
        when (p.type) {
            PromptDelegate.ChoicePrompt.Type.MULTIPLE -> {
                val an = wahlbar.map { it.selected }.toBooleanArray()
                d.setMultiChoiceItems(texte, an) { _, i, ja -> an[i] = ja }
                    .setPositiveButton(R.string.ok) { _, _ ->
                        w.mit(p.confirm(wahlbar.filterIndexed { i, _ -> an[i] }.map { it.id }.toTypedArray()))
                    }
                    .setNegativeButton(R.string.abbrechen, null)
            }
            else -> d.setSingleChoiceItems(texte, wahlbar.indexOfFirst { it.selected }) { dlg, i ->
                w.mit(p.confirm(wahlbar[i]))
                dlg.dismiss()
            }
        }
        d.show()
        return w.r
    }

    override fun onDateTimePrompt(s: GeckoSession, p: PromptDelegate.DateTimePrompt): GeckoResult<PromptResponse> {
        val w = Antwort { p.dismiss() }
        val jetzt = Calendar.getInstance()
        fun datum(weiter: (String) -> Unit) {
            val v = p.defaultValue.orEmpty().take(10).split('-').mapNotNull { it.toIntOrNull() }
            val (j, m, tag) = if (v.size == 3) Triple(v[0], v[1] - 1, v[2])
            else Triple(jetzt[Calendar.YEAR], jetzt[Calendar.MONTH], jetzt[Calendar.DAY_OF_MONTH])
            DatePickerDialog(a, { _, jj, mm, dd ->
                weiter(String.format(Locale.ROOT, "%04d-%02d-%02d", jj, mm + 1, dd))
            }, j, m, tag).apply { setOnCancelListener { w.ab() } }.show()
        }
        fun zeit(weiter: (String) -> Unit) {
            val v = p.defaultValue.orEmpty().substringAfter('T').take(5).split(':').mapNotNull { it.toIntOrNull() }
            val (h, min) = if (v.size == 2) v[0] to v[1] else jetzt[Calendar.HOUR_OF_DAY] to jetzt[Calendar.MINUTE]
            TimePickerDialog(a, { _, hh, mm -> weiter(String.format(Locale.ROOT, "%02d:%02d", hh, mm)) }, h, min, true)
                .apply { setOnCancelListener { w.ab() } }.show()
        }
        when (p.type) {
            PromptDelegate.DateTimePrompt.Type.DATE -> datum { w.mit(p.confirm(it)) }
            PromptDelegate.DateTimePrompt.Type.TIME -> zeit { w.mit(p.confirm(it)) }
            PromptDelegate.DateTimePrompt.Type.DATETIME_LOCAL -> datum { d ->
                zeit { z -> w.mit(p.confirm("${d}T$z")) }
            }
            else -> {
                // Monat/Woche: selten; als Text (Form wie im Feld, z.B. 2026-12 oder 2026-W51)
                val feld = EditText(a).apply {
                    setText(p.defaultValue.orEmpty())
                    setSingleLine()
                }
                dialog(w, p.title).setView(rahmen(feld))
                    .setPositiveButton(R.string.ok) { _, _ -> w.mit(p.confirm(feld.text.toString())) }
                    .setNegativeButton(R.string.abbrechen, null).show()
            }
        }
        return w.r
    }

    override fun onColorPrompt(s: GeckoSession, p: PromptDelegate.ColorPrompt): GeckoResult<PromptResponse> {
        val w = Antwort { p.dismiss() }
        val feld = EditText(a).apply {
            setText(p.defaultValue ?: "#000000")
            setSingleLine()
        }
        dialog(w, p.title).setView(rahmen(feld))
            .setPositiveButton(R.string.ok) { _, _ -> w.mit(p.confirm(feld.text.toString())) }
            .setNegativeButton(R.string.abbrechen, null).show()
        return w.r
    }

    override fun onPopupPrompt(s: GeckoSession, p: PromptDelegate.PopupPrompt): GeckoResult<PromptResponse> {
        val w = Antwort { p.confirm(AllowOrDeny.DENY) }
        dialog(w, null).setMessage(a.getString(R.string.popup_frage, p.targetUri.orEmpty()))
            .setPositiveButton(R.string.erlauben) { _, _ -> w.mit(p.confirm(AllowOrDeny.ALLOW)) }
            .setNegativeButton(R.string.ablehnen, null).show()
        return w.r
    }

    override fun onBeforeUnloadPrompt(
        s: GeckoSession,
        p: PromptDelegate.BeforeUnloadPrompt,
    ): GeckoResult<PromptResponse> {
        val w = Antwort { p.confirm(AllowOrDeny.DENY) }
        dialog(w, p.title).setMessage(R.string.verlassen_frage)
            .setPositiveButton(R.string.verlassen) { _, _ -> w.mit(p.confirm(AllowOrDeny.ALLOW)) }
            .setNegativeButton(R.string.bleiben, null).show()
        return w.r
    }

    override fun onRepostConfirmPrompt(
        s: GeckoSession,
        p: PromptDelegate.RepostConfirmPrompt,
    ): GeckoResult<PromptResponse> {
        val w = Antwort { p.confirm(AllowOrDeny.DENY) }
        dialog(w, p.title).setMessage(R.string.erneut_senden)
            .setPositiveButton(R.string.senden) { _, _ -> w.mit(p.confirm(AllowOrDeny.ALLOW)) }
            .setNegativeButton(R.string.abbrechen, null).show()
        return w.r
    }

    override fun onSharePrompt(s: GeckoSession, p: PromptDelegate.SharePrompt): GeckoResult<PromptResponse> {
        val text = listOfNotNull(p.text, p.uri).joinToString("\n")
        val i = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        if (!p.title.isNullOrBlank()) i.putExtra(Intent.EXTRA_SUBJECT, p.title)
        return try {
            a.startActivity(Intent.createChooser(i, null))
            GeckoResult.fromValue(p.confirm(PromptDelegate.SharePrompt.Result.SUCCESS))
        } catch (_: ActivityNotFoundException) {
            GeckoResult.fromValue(p.confirm(PromptDelegate.SharePrompt.Result.FAILURE))
        }
    }

    override fun onFilePrompt(s: GeckoSession, p: PromptDelegate.FilePrompt): GeckoResult<PromptResponse> {
        datei?.let { (alt, r) -> r.complete(alt.dismiss()) }
        val typen = p.mimeTypes?.filter { it.contains('/') }.orEmpty()
        val i = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(if (typen.size == 1) typen[0] else "*/*")
        if (typen.size > 1) i.putExtra(Intent.EXTRA_MIME_TYPES, typen.toTypedArray())
        if (p.type == PromptDelegate.FilePrompt.Type.MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        val r = GeckoResult<PromptResponse>()
        return try {
            a.startActivityForResult(i, DATEI_WAHL)
            datei = p to r
            r
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(a, R.string.keine_app, Toast.LENGTH_SHORT).show()
            GeckoResult.fromValue(p.dismiss())
        }
    }

    /** Von HauptActivity.onActivityResult. */
    fun dateiGewaehlt(ergebnis: Int, daten: Intent?) {
        val (p, r) = datei ?: return
        datei = null
        val einzeln = daten?.data
        val viele = daten?.clipData?.let { c -> (0 until c.itemCount).map { c.getItemAt(it).uri } }.orEmpty()
        r.complete(
            when {
                ergebnis != Activity.RESULT_OK -> p.dismiss()
                viele.isNotEmpty() && p.type == PromptDelegate.FilePrompt.Type.MULTIPLE ->
                    p.confirm(a, viele.toTypedArray())
                einzeln != null -> p.confirm(a, einzeln)
                viele.isNotEmpty() -> p.confirm(a, viele[0])
                else -> p.dismiss()
            },
        )
    }

    private fun rahmen(v: android.view.View): android.view.View {
        val rand = (20 * a.resources.displayMetrics.density).toInt()
        return LinearLayout(a).apply {
            setPadding(rand, rand / 2, rand, 0)
            addView(v, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, -2))
        }
    }

    companion object {
        const val DATEI_WAHL = 41
    }
}
