package com.the151universe.machine;

/**
 * Quale PC serve l'app [24/12/2026 #qta7]. Il proprietario: «would be very cool if it also
 * worked from the test computer». Due host: il «principale» (server.url, il PC
 * di casa) e la «riserva» (plugins.Riserva.url, facoltativa, stesso codice, altro PC). Un
 * host = un'Activity intera (vedi MainActivity.passa); questa classe dice solo
 * QUANDO passare. Chi dice «giù» dell'host in uso resta GiudiceRete.
 *   · sul principale: su → niente, nemmeno una sonda in più; giù → si prova la
 *     riserva, che se risponde prende l'app; altrimenti la copia, come prima;
 *   · sulla riserva: il principale che risponde CONFERME volte DI FILA riprende
 *     l'app; riserva giù → copia offline, all'origine del principale;
 *   · tornati alla copia perché la riserva è caduta, anche a lei servono
 *     CONFERME risposte di fila: mai rimbalzi.
 *
 * Java puro, niente Android: la prova lo compila e lo fa girare sul PC
 * (tests/scelta-host.test.js).
 */
final class SceltaHost {

    enum Mossa { RESTA, PROVA_RISERVA, VAI_RISERVA, TORNA_PRINCIPALE, COPIA_PRINCIPALE }

    static final int CONFERME = 2;

    final boolean suRiserva;
    /** L'host in uso si sa già? null = avvio a freddo; altrimenti lo dice la mossa che ci ha portati qui. */
    final Boolean statoIniziale;
    private final int servono;
    private boolean giu;
    private int buone = 0;

    /** @param arrivo la mossa che ha fatto nascere questa Activity; null = avvio a freddo. */
    SceltaHost(Mossa arrivo) {
        suRiserva = arrivo == Mossa.VAI_RISERVA;
        giu = arrivo == Mossa.COPIA_PRINCIPALE;
        statoIniziale = arrivo == null ? null : Boolean.valueOf(!giu);
        servono = suRiserva || giu ? CONFERME : 1;
    }

    /** Il giudice ha parlato dell'host in uso. */
    synchronized Mossa verdetto(boolean su) {
        giu = !su;
        if (suRiserva) return su ? Mossa.RESTA : Mossa.COPIA_PRINCIPALE;
        if (su) buone = 0;
        return su ? Mossa.RESTA : Mossa.PROVA_RISERVA;
    }

    /** Una risposta della sonda all'ALTRO host. */
    synchronized Mossa altro(boolean ok) {
        buone = ok ? buone + 1 : 0;
        if (buone < servono) return Mossa.RESTA;
        if (suRiserva) return Mossa.TORNA_PRINCIPALE;
        // Il principale può essere tornato mentre la riserva rispondeva.
        return giu ? Mossa.VAI_RISERVA : Mossa.RESTA;
    }
}
