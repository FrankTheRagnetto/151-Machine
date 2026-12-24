package com.the151universe.machine;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.res.AssetManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * LA MODALITÀ OFFLINE, lato telefono (2026-10-07, seconda versione).
 *
 * Il proprietario: «una sola interfaccia, sempre la Machine di sempre». Quindi niente
 * pagina a parte: quando il Raspberry Pi non risponde, il telefono serve LA
 * STESSA app dalla copia che l'APK ha dentro (assets/public, messa lì da
 * `npx cap sync`), allo STESSO indirizzo del Pi. Stessa origine vuol dire:
 * stesso localStorage, stesso Capacitor (Filesystem, convertFileSrc), stessi
 * scaricati — anche con una VPN accesa, perché nulla di tutto questo passa
 * dalla rete. Ogni /api/* risponde subito 503 `{"offline":true}`: l'app sa
 * all'istante che il Pi manca e non resta ad aspettare.
 *
 * Perché la prima versione (pagina offline.html + ponte che controllava «chi
 * chiama» leggendo l'indirizzo della pagina) ha mostrato «Nothing downloaded
 * yet» e nessun portale con Mullvad acceso: i portali erano una lista fissa,
 * quindi vuota poteva tornare SOLO se il controllo del chiamante falliva. Il
 * controllo leggeva `urlPrincipale`, scritto dalle chiamate della WebView
 * (onPageStarted/onPageCommitVisible) che arrivano dopo, e in ordine non
 * garantito, rispetto al JavaScript della pagina; sul ramo lento (Mullvad: la
 * richiesta al Pi resta appesa, la guardia degli 8 s cambia pagina) restava
 * sull'indirizzo del Pi. Sul ramo veloce (Tailscale spento: il nome non esiste,
 * errore subito) arrivava giusto. Questa versione non ha più niente del genere:
 * i dati vengono dall'app stessa, non da un ponte con controlli di pagina.
 *
 * Cosa fa:
 *   · SONDA del Pi: GET <server.url>/api/health, al massimo SONDA_MS (anche il
 *     DNS, che con una VPN può restare appeso), a ogni rete nuova o persa
 *     (ConnectivityManager), ogni OGNI_MS finché il Pi manca, e prima di ogni
 *     pagina principale se l'ultima risposta è vecchia.
 *     [27/10/2026, il proprietario: «va in grigio e torna da solo»] Chi decide «giù» è
 *     GiudiceRete: da «su» servono 2 sonde mancate DI FILA (la seconda parte
 *     dopo RIPROVA_MS). Un cambio di «capacità» (il segnale Wi-Fi che oscilla,
 *     a raffica) non lancia più sonde finché il Pi è su: era la pioggia di
 *     occasioni per un colpo mancato.
 *   · SERVITORE: richieste verso il Pi (stesso schema, host e porta) quando
 *     il Pi manca → file dalla copia nell'APK; /api/* → 503 offline. Mai
 *     toccati: /_capacitor_file_ e /_capacitor_content_ (i file del telefono,
 *     li serve Capacitor) e tutto ciò che non è del Pi.
 *   · RETE DI SICUREZZA: la pagina principale del Pi fallisce comunque (il Pi
 *     è morto fra la sonda e la richiesta) → si segna «Pi giù» e si ricarica,
 *     stavolta dalla copia. Mai più schermo blu.
 *   · PONTE `AndroidRete` (nessun segreto, /hack 07/10): piRaggiungibile(),
 *     paginaDalTelefono(). (1.20, 12/10: tolti apri(slug) e internet(), che
 *     servivano solo ai 4 siti della scuola — tolti dal proprietario.)
 *   · [24/12/2026 #qta7] RISERVA: «il Pi» qui sotto è l'host IN USO, il PC
 *     principale o quello di riserva. L'altro si sonda (stesso /api/health,
 *     stesso tetto) solo quando il principale è giù; SceltaHost dice quando
 *     passare, MainActivity.passa lo fa. A principale su non parte niente.
 */
public class OfflineBridge {

    static final int SONDA_MS = 2500;
    static final long OGNI_MS = 5000;
    static final long VECCHIA_MS = 5000;
    /** Dopo una sonda mancata col Pi su: la conferma (sopra il limite di 1 s). */
    static final long RIPROVA_MS = 1100;

    private static final Map<String, String> MIME = new HashMap<>();
    static {
        MIME.put("js", "application/javascript");
        MIME.put("mjs", "application/javascript");
        MIME.put("css", "text/css");
        MIME.put("html", "text/html");
        MIME.put("json", "application/json");
        MIME.put("svg", "image/svg+xml");
        MIME.put("woff2", "font/woff2");
        MIME.put("woff", "font/woff");
        MIME.put("wasm", "application/wasm");
    }

    private final MainActivity act;
    /** Arriva con installa(): la sonda parte prima, mentre Capacitor monta la WebView. */
    private volatile Bridge bridge;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService sonde = Executors.newCachedThreadPool();
    /** L'host in uso (#qta7: principale o riserva) e l'altro (null = non c'è). */
    private final String urlPi;
    private final String urlAltro;
    private final SceltaHost scelta;
    private final String hostPi;
    private final String schemaPi;
    private final int portaPi;
    /** [24/12/2026 #mp7v] Indirizzo scelto da chi usa l'app: «su» solo se il nome porta dentro Tailscale. */
    private final boolean soloTailnet;

    /** null = non so ancora; true/false = ultima risposta della sonda. */
    private volatile Boolean piSu = null;
    private final GiudiceRete giudice = new GiudiceRete();
    private volatile long sondaAlle = 0;
    private volatile boolean paginaLocale = false;
    private volatile int ricarichePerErrore = 0;
    private volatile boolean inPrimoPiano = true;
    private ConnectivityManager.NetworkCallback ascoltoRete;

    private final Runnable giro = new Runnable() {
        @Override public void run() {
            if (!inPrimoPiano) return;
            if (Boolean.FALSE.equals(piSu)) sondaInSfondo();
            if (scelta.suRiserva) sondaAltro();   // il principale è tornato?
            ui.postDelayed(this, OGNI_MS);
        }
    };

    /**
     * Da MainActivity.onCreate PRIMA di super.onCreate, con server.url letto
     * dalla config: [01/12/2026 #ta01] la prima sonda parte subito e lavora
     * mentre Capacitor monta la WebView (~0,85 s misurati sul tablet), così
     * col PC irraggiungibile la copia è a schermo in ~3 s invece di ~3,7.
     */
    OfflineBridge(MainActivity act, String urlPrincipale, String urlRiserva, SceltaHost scelta) {
        this.act = act;
        this.scelta = scelta;
        this.soloTailnet = act.indirizzoScelto();
        this.urlPi = scelta.suRiserva ? urlRiserva : urlPrincipale;
        this.urlAltro = scelta.suRiserva ? urlPrincipale : urlRiserva;
        // [24/12/2026 #qta7] Arrivati da un cambio di host, lo stato si sa già: se è
        // «su» vale subito la pazienza piena, se è «giù» la copia esce senza attese.
        if (scelta.statoIniziale != null) {
            this.piSu = scelta.statoIniziale ? giudice.segna(true) : giudice.giu();
            this.sondaAlle = System.currentTimeMillis();
        }
        String h = null, sc = null;
        int po = -1;
        try { Uri u = Uri.parse(urlPi); h = u.getHost(); sc = u.getScheme(); po = u.getPort(); } catch (Exception ignored) {}
        this.hostPi = h;
        this.schemaPi = sc;
        this.portaPi = po;
    }

    /** La prima sonda, prima ancora che esista la WebView. */
    void sondaSubito() { if (hostPi != null) sondaInSfondo(); }

    /** Da MainActivity.onCreate, subito dopo super.onCreate. */
    void installa(Bridge bridge) {
        this.bridge = bridge;
        WebView wv = bridge.getWebView();
        if (wv == null || urlPi == null || hostPi == null) return;
        bridge.setWebViewClient(new ClientConCopia(bridge));
        wv.addJavascriptInterface(new Ponte(), "AndroidRete");
        try {
            ConnectivityManager cm = (ConnectivityManager) act.getSystemService(Context.CONNECTIVITY_SERVICE);
            ascoltoRete = new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network n) { sondaInSfondo(); }
                @Override public void onLost(Network n) { sondaInSfondo(); }
                // Arriva a raffica (anche per la forza del segnale): serve solo a risalire.
                @Override public void onCapabilitiesChanged(Network n, android.net.NetworkCapabilities c) {
                    if (Boolean.FALSE.equals(piSu)) sondaInSfondo();
                }
            };
            cm.registerDefaultNetworkCallback(ascoltoRete);
        } catch (Exception ignored) {}
        ui.postDelayed(giro, OGNI_MS);
        // [01/12/2026 #ta01] La prima pagina la chiede Capacitor dentro
        // super.onCreate (Bridge.loadWebView → loadUrl), col SUO client: misurato
        // sul tablet (Android 8, WebView 138), quella richiesta scappava quasi
        // sempre a ClientConCopia (8 avvii su 9: nessun shouldInterceptRequest
        // qui) e andava in rete da sola. Con Tailscale spento il nome del PC
        // risponde in pubblico, la connessione resta appesa (SYN senza
        // risposta) e lo schermo resta vuoto oltre un minuto, ~13% di CPU.
        // Si riparte la pagina adesso, col nostro client montato: passa dalla
        // sonda e, se il PC manca, arriva dalla copia in ~3 s. Col PC su è la
        // stessa pagina, chiesta qualche millisecondo dopo.
        String prima = bridge.getAppUrl();
        wv.stopLoading();
        wv.loadUrl(prima != null ? prima : urlPi);
    }

    void onResume() { inPrimoPiano = true; ui.removeCallbacks(giro); ui.post(giro); sondaInSfondo(); }
    void onPause() { inPrimoPiano = false; ui.removeCallbacks(giro); }

    /** L'Activity muore (#qta7: a ogni cambio di host): l'ascolto della rete non resta indietro. */
    void chiudi() {
        if (ascoltoRete == null) return;
        try {
            ((ConnectivityManager) act.getSystemService(Context.CONNECTIVITY_SERVICE)).unregisterNetworkCallback(ascoltoRete);
        } catch (Exception ignored) {}
    }

    boolean suRiserva() { return scelta.suRiserva; }

    // ─── La sonda ──────────────────────────────────────────────────────────

    /**
     * Una sonda in volo. [01/12/2026 #ta01] Prima ogni chiamata ne lanciava una
     * nuova e, scaduto il tempo, f.cancel(true): che non ferma né il DNS appeso
     * né la connessione (HttpURLConnection prova un indirizzo dopo l'altro,
     * SONDA_MS ciascuno), quindi col PC irraggiungibile le sonde si
     * accatastavano (giro ogni 5 s, rete che cambia, pagina principale). Adesso
     * ce n'è al massimo UNA: chi arriva mentre vola la aspetta, e il suo esito
     * si conta una volta sola (il giudice non deve vedere doppio).
     */
    private static final class Volo {
        final long fine;
        final AtomicBoolean contata = new AtomicBoolean(false);
        /** Aperta quando il giudice ha contato l'esito: chi aspetta legge piSu dopo. */
        final CountDownLatch giudicata = new CountDownLatch(1);
        volatile HttpURLConnection conn;
        Future<Boolean> f;
        Volo(long fine) { this.fine = fine; }
    }
    private Volo inVolo = null;

    /** Il Pi risponde? Al massimo SONDA_MS, DNS compreso. */
    private boolean sonda() {
        Volo v;
        synchronized (this) {
            Volo vecchio = inVolo;
            if (vecchio != null && !vecchio.f.isDone()) {
                // Ancora appesa oltre il suo tempo (DNS): niente sonda nuova
                // sopra; è comunque una risposta mancata, come lo sarebbe la nuova.
                v = System.currentTimeMillis() >= vecchio.fine ? null : vecchio;
            } else {
                v = new Volo(System.currentTimeMillis() + SONDA_MS);
                final Volo nuovo = v;
                v.f = sonde.submit(() -> chiedi(nuovo, urlPi, soloTailnet));
                inVolo = v;
            }
        }
        if (v == null) { segna(false); return false; }
        boolean ok = attendi(v);
        if (v.contata.compareAndSet(false, true)) {
            try { segna(ok); } finally { v.giudicata.countDown(); }
        } else {
            try { v.giudicata.await(SONDA_MS, TimeUnit.MILLISECONDS); } catch (InterruptedException ignored) {}
        }
        return ok;
    }

    /** L'esito della sonda in volo, entro la sua scadenza. */
    private static boolean attendi(Volo v) {
        try { return v.f.get(Math.max(1, v.fine - System.currentTimeMillis()), TimeUnit.MILLISECONDS); }
        catch (Exception e) {
            // Chiude la connessione che sta ancora provando: il filo finisce qui
            // invece di passare all'indirizzo dopo (il DNS non si ferma, ma non si accatasta).
            HttpURLConnection c = v.conn;
            if (c != null) try { c.disconnect(); } catch (Exception ignored) {}
            return false;
        }
    }

    // [24/12/2026 #qta7] La sonda all'altro host: una per volta, solo con l'app
    // davanti; una ancora appesa (DNS) oltre il suo tempo vale mancata.
    private final AtomicBoolean altroInCorso = new AtomicBoolean(false);
    private volatile Volo voloAltro = null;
    private void sondaAltro() {
        if (urlAltro == null || !inPrimoPiano || !altroInCorso.compareAndSet(false, true)) return;
        sonde.submit(() -> {
            boolean ok = false;
            try {
                if (voloAltro == null || voloAltro.f.isDone()) {
                    final Volo v = new Volo(System.currentTimeMillis() + SONDA_MS);
                    v.f = sonde.submit(() -> chiedi(v, urlAltro, false));
                    voloAltro = v;
                    ok = attendi(v);
                }
            } finally { altroInCorso.set(false); }
            esegui(scelta.altro(ok));
        });
    }

    private void esegui(SceltaHost.Mossa mossa) {
        if (mossa == SceltaHost.Mossa.RESTA) return;
        if (mossa == SceltaHost.Mossa.PROVA_RISERVA) { sondaAltro(); return; }
        ui.post(() -> { if (inPrimoPiano) act.passa(mossa); });
    }

    private static boolean chiedi(Volo v, String url, boolean soloTailnet) {
        HttpURLConnection c = null;
        try {
            // [24/12/2026 #mp7v] Un nome scelto a mano può portare altrove su un'altra
            // rete (il Wi-Fi di un bar che risponde lui a «my-pc»): allora vale
            // «giù» e la pagina esce dalla copia, mai da lì.
            if (soloTailnet && !IndirizzoScelto.tuttiTailnet(
                    java.net.InetAddress.getAllByName(IndirizzoScelto.hostDi(url)))) return false;
            c = (HttpURLConnection) new URL(url + "/api/health").openConnection();
            v.conn = c;
            c.setConnectTimeout(SONDA_MS);
            c.setReadTimeout(SONDA_MS);
            c.setUseCaches(false);
            c.setRequestProperty("x-151-sonda", "1");
            return c.getResponseCode() == 200;
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private void segna(boolean ok) {
        Boolean ora = giudice.segna(ok);
        if (ok) ricarichePerErrore = 0;
        // Mancata ma ancora «su»: la conferma subito, non al prossimo evento.
        if (!ok && Boolean.TRUE.equals(ora)) {
            android.util.Log.i("151-RETE", "sonda mancata, riprovo");
            ui.postDelayed(this::sondaInSfondo, RIPROVA_MS);
        }
        cambia(ora);
    }

    /** Certezza (la pagina principale non è arrivata): giù subito. */
    private void segnaGiu() { cambia(giudice.giu()); }

    private void cambia(Boolean ora) {
        Boolean prima = piSu;
        piSu = ora;
        sondaAlle = System.currentTimeMillis();
        if (prima == null || !prima.equals(ora)) {
            final boolean ok = Boolean.TRUE.equals(ora);
            android.util.Log.i("151-RETE", "Pi " + (ok ? "raggiungibile" : "NON raggiungibile"));
            ui.post(() -> {
                Bridge b = bridge;
                WebView wv = b == null ? null : b.getWebView();
                if (wv != null) wv.evaluateJavascript("window.__retePiCambiata&&window.__retePiCambiata()", null);
            });
        }
        esegui(scelta.verdetto(Boolean.TRUE.equals(ora)));
    }

    private volatile long ultimaSondaChiesta = 0;
    /** Una sonda in sfondo, al massimo una al secondo (la rete cambia a raffica). */
    private void sondaInSfondo() {
        // [2026-11-10 BATTERIA #txf3] Solo con l'app davanti. Prima i callback di
        // rete (onAvailable, onLost, onCapabilitiesChanged a raffica col segnale)
        // e la riprova dopo una mancata sondavano anche con l'app in tasca: col
        // PC giù fino a una richiesta al secondo, tutto il giorno. Al ritorno
        // onResume rimette inPrimoPiano e sonda subito; la pagina che carica
        // (piGiu → sonda) non passa di qui e resta com'era.
        if (!inPrimoPiano) return;
        long ora = System.currentTimeMillis();
        if (ora - ultimaSondaChiesta < 1000) return;
        ultimaSondaChiesta = ora;
        sonde.submit(this::sonda);
    }

    private boolean piGiu() {
        Boolean s = piSu;
        if (s == null || System.currentTimeMillis() - sondaAlle > VECCHIA_MS) sonda();
        return Boolean.FALSE.equals(piSu);
    }

    // ─── Il servitore ──────────────────────────────────────────────────────

    /** Stesso schema, host E porta di server.url: un altro servizio del Pi non vale. */
    private boolean eDelPi(Uri u) {
        return u != null && hostPi != null && hostPi.equalsIgnoreCase(u.getHost())
            && schemaPi != null && schemaPi.equalsIgnoreCase(u.getScheme())
            && u.getPort() == portaPi;
    }

    private static boolean fileDelTelefono(String path) {
        return path.startsWith("/_capacitor_file_") || path.startsWith("/_capacitor_content_");
    }

    private WebResourceResponse daCopia(String path) {
        String p = (path == null || path.isEmpty() || path.equals("/")) ? "/index.html" : path;
        if (p.contains("..")) return risposta(404, "text/plain", "not found");
        String ext = p.substring(p.lastIndexOf('.') + 1).toLowerCase();
        String mime = MIME.get(ext);
        if (mime == null) mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if (mime == null) mime = "application/octet-stream";
        try {
            AssetManager am = act.getAssets();
            InputStream in = am.open("public" + p);
            WebResourceResponse r = new WebResourceResponse(mime, "utf-8", in);
            Map<String, String> h = new HashMap<>();
            h.put("Cache-Control", "no-store");
            h.put("X-151-Copia", "telefono");
            r.setResponseHeaders(h);
            return r;
        } catch (Exception e) {
            return risposta(404, "text/plain", "not in the phone copy");
        }
    }

    private static WebResourceResponse risposta(int code, String mime, String body) {
        WebResourceResponse r = new WebResourceResponse(mime, "utf-8",
            new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        h.put("X-151-Copia", "telefono");
        r.setStatusCodeAndReasonPhrase(code, code == 503 ? "Offline" : "Not Found");
        r.setResponseHeaders(h);
        return r;
    }

    private class ClientConCopia extends BridgeWebViewClient {
        ClientConCopia(Bridge b) { super(b); }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (eDelPi(u)) {
                String path = u.getPath() == null ? "/" : u.getPath();
                if (!fileDelTelefono(path)) {
                    boolean giu = req.isForMainFrame() ? piGiu() : Boolean.FALSE.equals(piSu);
                    if (req.isForMainFrame()) paginaLocale = giu;
                    if (giu) {
                        if (path.startsWith("/api/")) {
                            return risposta(503, "application/json",
                                "{\"ok\":false,\"offline\":true,\"chatAvailable\":false,\"cliAvailable\":false}");
                        }
                        if ("GET".equalsIgnoreCase(req.getMethod())) return daCopia(path);
                    }
                }
            }
            return super.shouldInterceptRequest(view, req);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
            super.onReceivedError(view, req, error);
            // La pagina del Pi non è arrivata: Pi giù, si riprova dalla copia.
            if (req.isForMainFrame() && eDelPi(req.getUrl()) && ricarichePerErrore < 2) {
                ricarichePerErrore++;
                segnaGiu();
                ui.post(() -> { WebView wv = bridge.getWebView(); if (wv != null) wv.loadUrl(urlPi); });
            }
        }
    }

    // ─── Il ponte ──────────────────────────────────────────────────────────

    public class Ponte {
        /** Il Pi risponde? (ultima sonda; true finché non si sa). */
        @JavascriptInterface
        public boolean piRaggiungibile() { return !Boolean.FALSE.equals(piSu); }

        /** Questa pagina l'ha servita il telefono, dalla copia nell'APK? */
        @JavascriptInterface
        public boolean paginaDalTelefono() { return paginaLocale; }

        /** Su quale PC si è: «principale» o «riserva» (#qta7). */
        @JavascriptInterface
        public String host() { return scelta.suRiserva ? "riserva" : "principale"; }

        /**
         * [24/12/2026 #qta7] La pagina non ha avuto risposta (modalita.js). Con
         * l'host «su» nessuno sonda: un PC che si spegne ad app aperta, senza che
         * la rete del telefono cambi, il giudice non lo saprebbe mai. Da qui
         * parte la sonda; se manca, le conferme e la pazienza sono le solite.
         */
        @JavascriptInterface
        public void senzaRisposta() { sondaInSfondo(); }

        /** [24/12/2026 #mp7v] Il PC l'ha scelto chi usa l'app (indirizzo di fabbrica finto)? */
        @JavascriptInterface
        public boolean indirizzoScelto() { return soloTailnet; }

        /** [24/12/2026 #mp7v] Riapre la schermata nativa dell'indirizzo; le regole stanno lì, non qui. */
        @JavascriptInterface
        public void cambiaIndirizzo() { ui.post(act::cambiaIndirizzo); }
    }

    /** Per AndroidUpdater (paletto 7 di /hack): l'APK si scarica solo dal Pi, mai dalla riserva (#qta7). */
    boolean apkAmmesso(String url) {
        try {
            Uri u = Uri.parse(url);
            return !scelta.suRiserva && eDelPi(u) && "/api/download-apk".equals(u.getPath());
        } catch (Exception e) { return false; }
    }
}
