# Spookie

Een besloten foto- en chatapp voor één familie: camera met filters, snaps die je één keer kunt bekijken, verhalen (24 uur), Spotlight en chat.

    npm install
    DATABASE_URL=postgres://... FAMILY_CODE=... npm start

- `DATABASE_URL`: Postgres, bewaart accounts, berichten en media.
- `FAMILY_CODE`: nodig om een account te maken. Het eerste account wordt beheerder.

Gezichtsherkenning voor de filters (MediaPipe, Apache 2.0) draait volledig in de browser.
- `VAPID_PUBLIC` en `VAPID_PRIVATE`: sleutels voor pushmeldingen (`npx web-push generate-vapid-keys`).
- `TURN_URL`, `TURN_USER`, `TURN_PASS` (optioneel): TURN-server, zodat bellen ook lukt op strenge mobiele netwerken.

## Groepen, spraak, stickers en spelletjes

- Eigen groepen: alleen leden zien de berichten. Groepsbellen kan met maximaal 8 mensen.
- Spraakberichten (tot 3 minuten), ingebouwde stickers en stickers van eigen foto's.
- `gameserver.js` regelt de spelletjes en Spookie World; `public/level.js` is de kaart van de wereld.
- Gebouwde blokken en scores staan in `fam_blocks` en `fam_scores`.
