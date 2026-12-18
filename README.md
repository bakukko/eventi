# Scraping eventi non competitivi → dashboard trattative

Raccoglie eventi **non competitivi** di **podismo** e **ciclismo** in Italia, esclude quelli **FIASP**,
controlla se sono **già su ENDU**, cerca **email e telefono** dell'organizzatore e li mette in una
dashboard dove segui la trattativa (stato, prossima azione, registro dei contatti).

## Fonti

| Fonte | Cosa dà | Come |
|---|---|---|
| Federciclismo – `members.federciclismo.it/race` | Ciclismo non competitivo (cicloturistiche, randonnée, gravel, ciclostoriche, pedalate) 2026-2027, **con organizzatore, email e telefono** | automatico dal server (`--fci`) |
| running.life – calendario camminate | Podismo/camminate non competitive, sito e Facebook dell'evento | dal **browser** (il sito blocca i server con Cloudflare): `harvest-runninglife.js` → "Importa raccolta" |
| FIASP – `servizi.fiaspitalia.it/www_eventi.php` | Solo per **escludere** gli eventi FIASP | automatico (`--fiasp`) |
| ENDU – `www.endu.net/api/events` | Confronto: già su ENDU / forse / non su ENDU, con link all'evento ENDU | automatico (`--endu`) |
| Siti degli eventi + pagine Facebook | Email e telefoni pubblicati | automatico (`--enrich`) |

Regole di filtro:
- tenuti solo eventi **interamente** non competitivi; quelli con gara abbinata (mezza, trail, "gara competitiva e non competitiva"…) restano nel DB come esclusi;
- FIASP: stessa data e stesso comune del calendario FIASP, nome simile, o sito che rimanda a fiaspitalia;
- ENDU: nome simile + stesso comune/data. "forse" = da verificare a mano (il link è nella scheda).

## Sicurezza

- Login con **utente + password + codice 2FA** (app Authenticator). Niente registrazione: gli utenti si creano solo da terminale con `node admin.js add <utente>`.
- Password con scrypt; sessione in cookie `HttpOnly`, `Secure`, `SameSite=Strict`, scadenza dopo 12 ore di inattività (massimo 7 giorni).
- Dopo 5 tentativi sbagliati l'account si blocca per 15 minuti; dopo 10 errori dallo stesso IP l'IP è bloccato per 30 minuti; Nginx limita `/api/login` a 5 richieste al minuto; fail2ban banna gli IP insistenti.
- Le richieste che modificano dati devono arrivare dalla dashboard (header dedicato + controllo dell'origine); intestazioni di sicurezza (CSP rigida, HSTS, no iframe, noindex).
- Registro accessi e azioni sensibili (login, export CSV, import, aggiornamenti) nella tabella `audit`.
- Container Docker senza privilegi: utente non root, filesystem in sola lettura tranne `data/`, nessuna capability, porta pubblicata solo su 127.0.0.1 (si raggiunge solo da Nginx), HTTPS con Let's Encrypt.

Gestione utenti (dentro il container: `docker exec -it eventi-dashboard node admin.js …`):
`add <utente>` · `password <utente>` · `reset-2fa <utente>` · `unlock <utente>` · `logout-all` · `list` · `backup`

## Produzione su Hetzner

```bash
sudo mkdir -p /opt/eventi && cd /opt/eventi        # copia qui il progetto (git pull)
cp .env.example .env                                # imposta PUBLIC_ORIGIN
mkdir -p data && sudo chown 1000:1000 data          # l'utente "node" del container
docker compose up -d --build
docker exec -it eventi-dashboard node admin.js add mauro
```
Poi Nginx (`deploy/nginx-eventi.conf` + `deploy/eventi-proxy.conf`), certificato con certbot,
fail2ban (`deploy/fail2ban-eventi.conf` + `deploy/eventi-authlog.service`) e cron (`deploy/cron-eventi`: aggiornamento settimanale + backup giornaliero).

### Integrazione con Postino

In **Liste contatti → Crea in Postino** una lista viene creata (o aggiornata) sulla webapp Postino
insieme ai contatti degli eventi che hanno un'email. I contatti già presenti in Postino non vengono
sovrascritti: vengono solo aggiunti alla lista.

Per abilitarla il container `eventi-dashboard` deve stare sulla rete Docker `postino_default` (vedi
`docker-compose.yml`) e in `.env` vanno impostate `POSTINO_URL=http://postino-app-1:3000` e
`POSTINO_PASSWORD` (la password di accesso alla webapp Postino, usata solo lato server).

## Sviluppo (OVH)

```bash
npm install && cp .env.example .env
node admin.js add mauro
npm start            # http://localhost:3020 via tunnel: ssh -L 3020:localhost:3020 OVH
npm run scrape       # FCI + FIASP + ENDU + contatti
```
Passi singoli: `node scrape.js --fci | --fiasp | --endu | --enrich [--limit 200] [--force]`

## Aggiornare il podismo (running.life)

1. Apri https://running.life/calendario-camminate/italia in Chrome
2. F12 → Console → incolla il contenuto di `harvest-runninglife.js` → Invio (30-40 minuti per ~800 eventi)
3. Si scarica `runninglife-AAAA-MM-GG.json` → dashboard → **Importa raccolta**

Il database è un file SQLite (`data/eventi.db`). Lo scraper **non tocca mai** stato, note, prossima azione e registro contatti, né i contatti corretti a mano.

## Prossime fonti da aggiungere
- calendari UISP / ACSI / CSI (pedalate e camminate di enti di promozione)
- piattaforme di iscrizione concorrenti con eventi non competitivi
