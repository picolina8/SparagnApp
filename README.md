# SparagnApp

App per iPhone (web app installabile) per spese, scadenze ed entrate di famiglia.

- **Dati sul telefono** (IndexedDB), funziona anche offline.
- **Famiglia**: sincronizzazione tramite Supabase con voci **cifrate sul telefono** (AES-GCM 256). Il server conserva solo testo cifrato; la chiave viaggia nel link d'invito (parte dopo `#`, mai inviata al server).
- **Spazi**: Famiglia (modificabile da tutti) e Personale (modificabile solo dall'autore, leggibile dalla famiglia). Regole applicate dal database (Row Level Security).
- **Accesso**: Google o link via email (Supabase Auth).
- **Lettura documenti in locale**: QR PagoPA (jsQR), testo dei PDF (pdf.js), foto (Tesseract.js, modello italiano incluso).
- **Backup** su Google Drive (cartella privata dell'app), cifrato con la chiave di famiglia.

## Struttura
- `index.html` – app
- `sw.js` – funzionamento offline
- `config.js` – configurazione (ID client Google)
- `vendor/` – librerie incluse localmente (nessuna CDN)
- `comuni.json` – elenco dei Comuni italiani (ISTAT)

## Configurazione
1. Supabase → Authentication → URL Configuration: *Site URL* e *Redirect URLs* = indirizzo GitHub Pages dell'app.
2. Google Cloud → credenziali OAuth "Applicazione web":
   - origine JavaScript autorizzata: indirizzo GitHub Pages
   - URI di reindirizzamento: `https://xkciimbhamvvypzhrnom.supabase.co/auth/v1/callback`
   - inserire ID e segreto in Supabase → Authentication → Providers → Google
   - inserire l'ID client in `config.js` (serve al backup su Drive)

## Licenze delle librerie
supabase-js (MIT), pdf.js (Apache-2.0), Tesseract.js (Apache-2.0), jsQR (Apache-2.0), qrcodejs (MIT).

## Dati pubblici inclusi
- `comuni.json`: Comuni italiani (dati ISTAT, tramite matteocontrini/comuni-json).
- `banche/`: banche e sportelli italiani con codici ABI e CAB, indirizzo, CAP e provincia (dati tramite il progetto nicogis/abicab). L'elenco può contenere istituti nel frattempo fusi o chiusi: fa fede l'Albo delle banche della Banca d'Italia.
