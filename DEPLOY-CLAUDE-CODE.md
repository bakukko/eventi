# Istruzioni per Claude Code: pubblicare la dashboard eventi su Hetzner

Obiettivo: pubblicare questa app su https://eventi.rossettimauro.work sul server Hetzner (91.98.87.34),
accanto alle altre webapp di Mauro, SENZA toccare i servizi già presenti.

Leggi prima README.md (sezioni "Sicurezza" e "Produzione su Hetzner") e la cartella deploy/.

## Regole
- Lavora un passo alla volta e mostra l'output prima di andare avanti. Prima di ogni modifica fuori da /opt/eventi
  (Nginx, fail2ban, cron, systemd) spiega cosa cambi e chiedi conferma.
- Non modificare né riavviare container o siti già esistenti. Per Nginx usa solo `nginx -t` + `reload`, mai restart.
- Non creare password tu: l'utente della dashboard lo crea Mauro con `docker exec -it eventi-dashboard node admin.js add mauro`.
- Non esporre la porta 3020 su internet: deve restare pubblicata solo su 127.0.0.1.

## Passi
1. Ricognizione (sola lettura): `docker ps`, come gira Nginx (pacchetto di sistema o container?), dove sono i siti
   (`/etc/nginx/sites-enabled` o volumi del container), certbot presente?, fail2ban presente?, porta 3020 libera?
   Riassumi e proponi come procedere se la situazione è diversa da quella prevista (Nginx sull'host).
2. Copia il progetto in /opt/eventi (senza node_modules). Crea .env da .env.example con
   `PUBLIC_ORIGIN=https://eventi.rossettimauro.work`. `mkdir -p data && chown 1000:1000 data`.
3. Copia il database dall'OVH: il file data/eventi.db di ~/progetti/scraping-eventi sull'OVH
   (prima fai `node admin.js backup` sull'OVH e copia il file di backup, non il db in uso) → /opt/eventi/data/eventi.db.
4. `docker compose up -d --build`; verifica `curl -sI http://127.0.0.1:3020/login` (200) e `docker logs eventi-dashboard`.
5. Nginx: snippet `deploy/eventi-proxy.conf` e `deploy/cloudflare-realip.conf` in /etc/nginx/snippets/,
   poi `sudo sh deploy/update-cloudflare-ips.sh` per riempire gli IP Cloudflare.
   Prima solo il blocco porta 80 (serve a certbot), `nginx -t`, reload.
6. Certificato: `certbot certonly --webroot -w /var/www/certbot -d eventi.rossettimauro.work`
   (il dominio è dietro Cloudflare con proxy attivo: HTTP-01 funziona; in Cloudflare SSL/TLS = Full (strict)).
   Poi attiva il sito completo `deploy/nginx-eventi.conf`, `nginx -t`, reload.
7. Verifiche finali da fuori:
   - `curl -sI https://eventi.rossettimauro.work/` → 302 verso /login
   - `curl -s https://eventi.rossettimauro.work/api/meta` → 401
   - intestazioni HSTS/CSP presenti; `curl -s http://91.98.87.34:3020` deve FALLIRE (porta non esposta)
8. fail2ban: filtro `deploy/fail2ban-eventi.conf`, servizio `deploy/eventi-authlog.service`, jail come indicato nel file.
9. Cron dal file `deploy/cron-eventi` (aggiornamento lunedì 6:10, backup giornaliero 3:40). Aggiungi anche un cron mensile
   per `deploy/update-cloudflare-ips.sh`.
10. Alla fine scrivi a Mauro: URL, comando per creare il suo utente, cosa è stato installato e dove,
    come aggiornare (git pull + `docker compose up -d --build`).
