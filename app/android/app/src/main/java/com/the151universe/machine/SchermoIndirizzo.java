package com.the151universe.machine;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;

/**
 * La schermata «dov'è il tuo PC?» [24/12/2026]: nativa, PRIMA della
 * WebView. Esce solo nell'app con l'indirizzo di fabbrica finto (vedi
 * IndirizzoScelto), al primo avvio o quando chi usa l'app chiede di cambiarlo
 * dalla riga «PC not reachable». Mentre è a schermo non esiste nessun Bridge:
 * niente pagina, niente ponti.
 *
 * Un indirizzo si salva solo se: passa le regole (IndirizzoScelto.leggi), porta
 * dentro Tailscale (tuttiTailnet) e lì una Machine risponde (/api/health 200).
 * Così non si resta mai chiusi fuori da un errore di battitura.
 *
 * Colori: gli stessi della pagina (public/css/base.css: --text, --text-dim,
 * --accent, --red; il fondo è android.backgroundColor della config); qui il
 * CSS non arriva.
 */
final class SchermoIndirizzo {

    private static final String PREF = "indirizzo";
    private static final String CHIAVE = "url";
    private static final int ATTESA_MS = 4000;

    private static final int FONDO = Color.parseColor("#06041a");
    private static final int TESTO = Color.parseColor("#e8e4f4");
    private static final int TESTO_SPENTO = Color.parseColor("#a99dd4");
    private static final int ACCENTO = Color.parseColor("#a78bfa");
    private static final int ROSSO = Color.parseColor("#f87171");

    private SchermoIndirizzo() {}

    /** L'indirizzo salvato, se passa ancora le regole; altrimenti null. */
    static String salvato(Context c) {
        try {
            String u = c.getSharedPreferences(PREF, Context.MODE_PRIVATE).getString(CHIAVE, null);
            return IndirizzoScelto.inForma(u) ? u : null;
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * @param fabbrica l'indirizzo finto della config: dà la porta solita
     * @param attuale  l'indirizzo in uso (cambio), o null (primo avvio)
     * @param fatto    chiamato sul filo dello schermo: indirizzo salvato, o annullato
     */
    static void mostra(final Activity act, String fabbrica, final String attuale, final Runnable fatto) {
        final int portaSolita = IndirizzoScelto.portaDi(fabbrica);
        final int p = dp(act, 24);

        LinearLayout col = new LinearLayout(act);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(p, dp(act, 72), p, p);

        TextView titolo = testo(act, "Where is your PC?", 24, TESTO);
        titolo.setTypeface(titolo.getTypeface(), android.graphics.Typeface.BOLD);
        col.addView(titolo);
        col.addView(testo(act, "Write the Tailscale name of the PC that runs The 151 Machine, "
            + "for example my-pc or my-pc.tail1234.ts.net. Tailscale must be on, on this phone and on the PC.",
            15, TESTO_SPENTO), sotto(act, 12));

        final EditText campo = new EditText(act);
        campo.setSingleLine(true);
        campo.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        campo.setImeOptions(EditorInfo.IME_ACTION_GO);
        campo.setHint("my-pc");
        campo.setHintTextColor(TESTO_SPENTO);
        campo.setTextColor(TESTO);
        campo.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        campo.setPadding(dp(act, 16), dp(act, 14), dp(act, 16), dp(act, 14));
        campo.setBackground(bordo(act, Color.TRANSPARENT, TESTO_SPENTO));
        if (attuale != null) campo.setText(attuale);
        col.addView(campo, sotto(act, 28));

        final TextView esito = testo(act, "", 14, ROSSO);
        col.addView(esito, sotto(act, 12));

        final Button vai = bottone(act, "Connect", FONDO, ACCENTO, ACCENTO);
        col.addView(vai, sotto(act, 16));

        if (attuale != null) {
            Button indietro = bottone(act, "Keep " + IndirizzoScelto.hostDi(attuale), TESTO, Color.TRANSPARENT, TESTO_SPENTO);
            indietro.setOnClickListener(v -> fatto.run());
            col.addView(indietro, sotto(act, 12));
        }

        final Runnable prova = () -> {
            // Una prova per volta: Invio arriva due volte (giù e su) e il tasto può
            // essere toccato mentre si bussa (visto su un telefono vero: due salvataggi).
            if (!vai.isEnabled()) return;
            final String url = IndirizzoScelto.leggi(campo.getText().toString(), portaSolita);
            if (url == null) {
                esito.setTextColor(ROSSO);
                esito.setText("That is not a Tailscale address. Use the PC's Tailscale name or its 100.x address.");
                return;
            }
            vai.setEnabled(false);
            esito.setTextColor(TESTO_SPENTO);
            esito.setText("Looking for " + IndirizzoScelto.hostDi(url) + "…");
            new Thread(() -> {
                final String no = bussa(url);
                act.runOnUiThread(() -> {
                    if (act.isFinishing() || act.isDestroyed()) return;
                    if (no != null) {
                        vai.setEnabled(true);
                        esito.setTextColor(ROSSO);
                        esito.setText(no);
                        return;
                    }
                    SharedPreferences.Editor e = act.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit();
                    if (!e.putString(CHIAVE, url).commit()) {
                        vai.setEnabled(true);
                        esito.setTextColor(ROSSO);
                        esito.setText("The phone could not save the address. Try again.");
                        return;
                    }
                    android.util.Log.i("151-RETE", "indirizzo scelto e salvato");
                    fatto.run();
                });
            }, "indirizzo-scelto").start();
        };
        vai.setOnClickListener(v -> prova.run());
        campo.setOnEditorActionListener((v, azione, ev) -> {
            if (ev == null || ev.getAction() == android.view.KeyEvent.ACTION_DOWN) prova.run();
            return true;
        });

        ScrollView pagina = new ScrollView(act);
        pagina.setFillViewport(true);
        pagina.setBackgroundColor(FONDO);
        pagina.setFitsSystemWindows(true);
        pagina.addView(col);
        act.setContentView(pagina);
    }

    /** null = una Machine risponde lì, dentro Tailscale; altrimenti la frase per chi usa l'app. */
    private static String bussa(String url) {
        final String host = IndirizzoScelto.hostDi(url);
        try {
            if (!IndirizzoScelto.tuttiTailnet(InetAddress.getAllByName(host))) {
                return host + " is not on your Tailscale from this phone.";
            }
        } catch (Exception e) {
            return "This phone cannot find " + host + ". Is Tailscale on, on this phone?";
        }
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url + "/api/health").openConnection();
            c.setConnectTimeout(ATTESA_MS);
            c.setReadTimeout(ATTESA_MS);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("x-151-sonda", "1");
            int code = c.getResponseCode();
            if (code == 200) return null;
            if (code == 403) return host + " answered, but refused this name. On the PC, restart The 151 Machine and try again.";
            return host + " answered, but it is not The 151 Machine (" + code + ").";
        } catch (Exception e) {
            return "No answer from " + host + ". Is The 151 Machine running on the PC?";
        } finally {
            if (c != null) c.disconnect();
        }
    }

    // ─── pezzi ─────────────────────────────────────────────────────────────

    private static int dp(Context c, int n) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, n, c.getResources().getDisplayMetrics()));
    }

    private static LinearLayout.LayoutParams sotto(Context c, int margineDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(c, margineDp);
        return lp;
    }

    private static TextView testo(Context c, String s, int sp, int colore) {
        TextView t = new TextView(c);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(colore);
        t.setLineSpacing(0, 1.25f);
        return t;
    }

    private static GradientDrawable bordo(Context c, int dentro, int filo) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(dentro);
        g.setCornerRadius(dp(c, 12));
        g.setStroke(dp(c, 1), filo);
        return g;
    }

    private static Button bottone(Context c, String s, int colore, int dentro, int filo) {
        Button b = new Button(c);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTextColor(colore);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(dp(c, 52));
        b.setBackground(bordo(c, dentro, filo));
        b.setStateListAnimator(null);
        return b;
    }
}
