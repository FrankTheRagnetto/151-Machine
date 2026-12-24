package com.the151universe.machine;

import android.content.Context;
import android.util.Log;

import java.lang.reflect.Method;

/**
 * I pezzi di casa dell'app (il modulo android/casa: cose che servono solo al
 * telefono di chi l'ha costruita, e che non stanno in ogni copia del codice).
 * Se il modulo c'è, a ogni ritorno nell'app si sveglia; se non c'è, niente.
 */
final class Casa {
    private static boolean cercato;
    private static Method apri;

    private Casa() {}

    static void appAperta(Context c) {
        try {
            if (!cercato) {
                cercato = true;
                apri = Class.forName("com.the151universe.machine.CasaAvvio").getMethod("appAperta", Context.class);
            }
            if (apri != null) apri.invoke(null, c);
        } catch (ClassNotFoundException e) {
            // copia senza i pezzi di casa: è la norma
        } catch (Exception e) {
            Log.w("151Machine", "casa: " + e);
        }
    }
}
