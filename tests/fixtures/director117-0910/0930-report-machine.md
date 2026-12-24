La pagina della Machine non nasconde le 7 domande. Ho rifatto il messaggio vero delle 9:22 sia sul telefono sia sul PC (Zen), e tutte e 7 le righe si vedono. Ho però trovato un altro testo che la Machine fa davvero sparire, ed è successo oggi.

**Le 7 domande non le nasconde la pagina**
- Il server ha il messaggio intero: 1818 caratteri, sia nel registro delle 09:22:20 sia nella cronologia salvata.
- Ho ridisegnato quel messaggio nell'app vera, con le sue librerie e i suoi colori. Ho provato in due modi: com'era arrivato in diretta e com'è nella cronologia. Sul telefono e sul PC le righe da 1 a 7 sono tutte visibili, in chiaro, una sotto l'altra. Gli screenshot sono in `/tmp/repro-msg/`.
- Le liste numerate, il grassetto e le righe con «A)» non perdono niente. Il telefono e il PC usano lo stesso codice (stesso codice di controllo su tutti e due) e quel codice di chat non è cambiato dal 7/10.
- Nessun errore dal telefono in quei minuti.

Il motivo più probabile è un altro. Alle 9:23:52 il Director ti ha scritto «Te le ripasso io» con due bottoni A/B, ma le 7 domande in quel messaggio non c'erano. Erano solo nel messaggio lungo di prima, a metà, dopo le istruzioni per installare. Hai risposto a quello 28 secondi dopo e parlavi solo dell'installazione. È una spiegazione da indizi, non una prova.

**Il testo che sparisce davvero: tutto quello scritto fra `<options>` e `</options>`**
- La Machine toglie questo pezzo da ogni risposta per trasformarlo nei bottoni. Lo toglie anche quando è scritto dentro un blocco di codice o nel testo normale.
- È successo oggi. Il prompt che il Director ti ha dato per me diceva «il pezzo con `<options>…</options>`)». A me è arrivato «il pezzo con ), oppure»: la Machine l'ha tagliato dalla bolla e anche dal tasto Copia.
- C'è da quando esistono i bottoni A/B. Ho controllato più di 1000 risposte dal 1/10: è successo solo oggi, quindi è raro.
- Se una risposta nominasse `<options>` all'inizio e avesse i bottoni in fondo, sparirebbe tutto il testo in mezzo.

**Riparazione che propongo (non ho toccato niente)**
1. In `public/js/chat.js` (righe 179, 230, 401, 420, 472) togliere solo il vero blocco dei bottoni: quello in fondo al messaggio, con dentro i `<option>`. Mai quando è dentro un blocco di codice. Con una prova nuova nel cancello.
2. Un tracciante sul telefono: per ogni risposta, quanto testo è arrivato, quanto se ne vede e dov'era lo schermo. Così la prossima volta che manca qualcosa abbiamo la prova e non un'ipotesi. Se ti ricapita, fai subito uno screenshot.
3. Per il Director (non è mio, va a /upgrade): le domande sempre in fondo al messaggio, e quando dice «te le ripasso» deve riscriverle davvero.

**Fuori posto, solo segnalato:** lo strumento Playwright collegato a Claude cerca Chrome, che sul PC non c'è, quindi non parte. Ho usato i browser già installati sul PC.

Sessioni: TIENI questa, perché aspetta il tuo via per la riparazione. TIENI il Director 117.

<options><option>Ripara il filtro dei bottoni + tracciante</option><option>Solo il filtro dei bottoni</option><option>Per ora niente</option></options>