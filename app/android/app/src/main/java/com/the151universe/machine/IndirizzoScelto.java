package com.the151universe.machine;

import java.net.InetAddress;

/**
 * L'indirizzo del PC scelto da chi usa l'app [24/12/2026 #mp7v].
 *
 * L'app che esce in pubblico ha in capacitor.config.json un indirizzo di
 * FABBRICA finto (un nome sotto «example»): non è il PC di nessuno. Lì, e solo
 * lì, l'indirizzo lo scrive chi usa l'app al primo avvio (SchermoIndirizzo) e
 * resta nel telefono. Con un indirizzo di fabbrica vero (un'app costruita per sé, col proprio PC nella config) questa
 * classe non decide niente: nessuna domanda, nessuna lettura.
 *
 * Le regole di /hack (20/12/2026): la pagina che arriva da quell'indirizzo
 * riceve i ponti nativi, quindi non può essere «un sito qualunque». Passano
 * solo http(s) verso:
 *   · un IPv4 di Tailscale, 100.64.0.0/10;
 *   · un IPv6 di Tailscale, fd7a:115c:a1e0::/48;
 *   · un nome vero di Tailscale: macchina.rete.ts.net;
 *   · una parola sola (il nome corto del PC nel Tailscale).
 * Niente utente, percorso o domanda nell'indirizzo; niente numeri che un
 * telefono legge come IP in un'altra forma (2130706433, 0x7f000001, 0177.0.0.1);
 * niente «localhost». E prima di fidarsi di un NOME si guarda dove porta: tutti
 * i suoi indirizzi devono stare in Tailscale (tuttiTailnet), così il nome
 * corto che il Wi-Fi di un bar risolve su un suo apparecchio non passa.
 *
 * Java puro, niente Android: la prova lo compila e lo fa girare sul PC
 * (tests/indirizzo-scelto.test.js).
 */
final class IndirizzoScelto {

    private IndirizzoScelto() {}

    private static final String SUFFISSO_TAILSCALE = ".ts.net";
    private static final String ETICHETTA = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";

    /** L'indirizzo di fabbrica è finto (o manca): l'app deve chiederlo. */
    static boolean segnaposto(String url) {
        String h = hostDi(url);
        return h == null || h.equals("example") || h.endsWith(".example")
            || h.contains(".example.");
    }

    /** La porta di un indirizzo già in forma (quello di fabbrica); -1 se non c'è. */
    static int portaDi(String url) {
        String r = senzaSchema(url);
        if (r == null) return -1;
        int due = r.lastIndexOf(':');
        if (due == -1 || r.endsWith("]")) return -1;
        return porta(r.substring(due + 1));
    }

    /**
     * Ciò che la persona ha scritto → l'indirizzo in forma unica
     * («http://nome:porta»), oppure null se è fuori dalle regole.
     * @param portaSolita la porta quando non è scritta (quella di fabbrica)
     */
    static String leggi(String scritto, int portaSolita) {
        if (scritto == null) return null;
        String s = scritto.trim().toLowerCase(java.util.Locale.ROOT);
        String schema = "http";
        if (s.startsWith("http://")) s = s.substring(7);
        else if (s.startsWith("https://")) { schema = "https"; s = s.substring(8); }
        if (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        if (s.isEmpty() || s.length() > 255) return null;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')
                || c == '.' || c == '-' || c == ':' || c == '[' || c == ']';
            if (!ok) return null;                 // via / ? # @ % \ spazi e il resto
        }

        String host;
        int porta = portaSolita;
        if (s.startsWith("[")) {                  // [IPv6] o [IPv6]:porta
            int fine = s.indexOf(']');
            if (fine == -1) return null;
            host = s.substring(1, fine);
            String resto = s.substring(fine + 1);
            if (!resto.isEmpty()) {
                if (!resto.startsWith(":")) return null;
                porta = porta(resto.substring(1));
            }
            if (!v6Tailscale(host)) return null;
            host = "[" + host + "]";
        } else if (s.indexOf(':') != s.lastIndexOf(':')) {   // IPv6 senza parentesi
            if (!v6Tailscale(s)) return null;
            host = "[" + s + "]";
        } else {
            int due = s.indexOf(':');
            host = due == -1 ? s : s.substring(0, due);
            if (due != -1) porta = porta(s.substring(due + 1));
            if (host.endsWith(".")) host = host.substring(0, host.length() - 1);
            if (!nomeAmmesso(host)) return null;
        }
        if (porta < 1 || porta > 65535) return null;
        return schema + "://" + host + ":" + porta;
    }

    /** Un indirizzo già salvato vale solo se passa ancora le regole, uguale a sé stesso. */
    static boolean inForma(String url) {
        return url != null && url.equals(leggi(url, -1));
    }

    /** Il nome (o l'IP, senza parentesi) di un indirizzo in forma; null se non c'è. */
    static String hostDi(String url) {
        String r = senzaSchema(url);
        if (r == null || r.isEmpty()) return null;
        if (r.startsWith("[")) {
            int fine = r.indexOf(']');
            return fine == -1 ? null : r.substring(1, fine);
        }
        int due = r.lastIndexOf(':');
        String h = due == -1 ? r : r.substring(0, due);
        return h.isEmpty() ? null : h;
    }

    /**
     * Dove porta il nome: vale solo se OGNI indirizzo è di Tailscale. Vuoto = no.
     * Chi chiama risolve (InetAddress.getAllByName) fuori dal filo dello schermo.
     */
    static boolean tuttiTailnet(InetAddress[] indirizzi) {
        if (indirizzi == null || indirizzi.length == 0) return false;
        for (InetAddress a : indirizzi) {
            if (a == null || !bytesTailscale(a.getAddress())) return false;
        }
        return true;
    }

    // ─── dentro ────────────────────────────────────────────────────────────

    private static String senzaSchema(String url) {
        if (url == null) return null;
        String s = url.trim().toLowerCase(java.util.Locale.ROOT);
        int i = s.indexOf("://");
        if (i != -1) s = s.substring(i + 3);
        int barra = s.indexOf('/');
        if (barra != -1) s = s.substring(0, barra);
        return s;
    }

    private static int porta(String s) {
        if (s.isEmpty() || s.length() > 5) return -1;
        for (int i = 0; i < s.length(); i++) if (s.charAt(i) < '0' || s.charAt(i) > '9') return -1;
        return Integer.parseInt(s);
    }

    private static boolean nomeAmmesso(String h) {
        if (h.isEmpty()) return false;
        boolean soloCifreEPunti = true;
        for (int i = 0; i < h.length(); i++) {
            char c = h.charAt(i);
            if (c != '.' && (c < '0' || c > '9')) { soloCifreEPunti = false; break; }
        }
        if (soloCifreEPunti) return v4Tailscale(h);
        if (h.indexOf('.') == -1) {               // una parola sola
            if (h.equals("localhost") || h.startsWith("0x")) return false;
            return h.matches(ETICHETTA);
        }
        if (!h.endsWith(SUFFISSO_TAILSCALE)) return false;
        String[] prima = h.substring(0, h.length() - SUFFISSO_TAILSCALE.length()).split("\\.", -1);
        if (prima.length != 2) return false;      // macchina, rete e il suffisso: né più né meno
        for (String e : prima) if (!e.matches(ETICHETTA)) return false;
        return true;
    }

    /** Quattro numeri decimali senza zeri davanti, dentro 100.64.0.0/10. */
    private static boolean v4Tailscale(String h) {
        String[] p = h.split("\\.", -1);
        if (p.length != 4) return false;
        byte[] b = new byte[4];
        for (int i = 0; i < 4; i++) {
            String x = p[i];
            if (x.isEmpty() || x.length() > 3 || (x.length() > 1 && x.charAt(0) == '0')) return false;
            int n = Integer.parseInt(x);
            if (n > 255) return false;
            b[i] = (byte) n;
        }
        return bytesTailscale(b);
    }

    /** Solo cifre esadecimali e due punti (niente coda IPv4, niente zona), dentro fd7a:115c:a1e0::/48. */
    private static boolean v6Tailscale(String h) {
        if (h.isEmpty() || h.length() > 39) return false;
        for (int i = 0; i < h.length(); i++) {
            char c = h.charAt(i);
            if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || c == ':')) return false;
        }
        try {
            // Un letterale tra parentesi non passa mai dal DNS.
            return bytesTailscale(InetAddress.getByName("[" + h + "]").getAddress());
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean bytesTailscale(byte[] b) {
        if (b == null) return false;
        if (b.length == 4) return (b[0] & 0xff) == 100 && (b[1] & 0xc0) == 0x40;
        if (b.length != 16) return false;
        return (b[0] & 0xff) == 0xfd && (b[1] & 0xff) == 0x7a && (b[2] & 0xff) == 0x11
            && (b[3] & 0xff) == 0x5c && (b[4] & 0xff) == 0xa1 && (b[5] & 0xff) == 0xe0;
    }
}
