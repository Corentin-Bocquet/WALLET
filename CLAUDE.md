# WALLET · consignes pour Claude

PWA personnelle (patrimoine, crypto, budget), HTML/CSS/JS sans framework ni build.
Le dossier `app/` est publié tel quel sur GitHub Pages à chaque push sur `main`.

## Vérifier avant de livrer

```bash
node --test tests/*.test.js                       # moteurs, parseurs, assistant
python3 -m http.server 8099 --directory app &     # puis :
node tests/e2e.mjs                                # parcours réel dans Chromium
```

## Règles du projet

- `app/js/engine/` reste pur : ni DOM, ni réseau, ni Supabase.
- Une valeur inconnue s'affiche « — », jamais « 0 € » (passer par `lib/fmt.js`).
- Toute modification de `app/` : monter `VERSION` dans `app/sw.js` et `version`
  dans `app/js/config.js`, sinon l'iPhone garde l'ancienne coquille en cache.
- Un nouveau fichier d'écran va aussi dans `SHELL_ASSETS` de `app/sw.js`.
- Couleurs : toujours via les variables de `app/css/tokens.css` (l'accent est
  personnalisable, une couleur en dur casse ce réglage).
- Les données de démonstration sont relatives à la date du jour : un test ne
  doit pas supposer que le mois en cours contient des opérations.

## Documentation

`README.md` (vue d'ensemble), `docs/` (installation, architecture, design,
moteur, sécurité, gratuité).
