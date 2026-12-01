# Neuf — Sudoku

Web app de Sudoku (PWA, HTML/CSS/JS sans framework ni build) prête à être empaquetée pour l’App Store avec **Capacitor**.

## Fonctionnalités

- **100 grilles** : 20 par niveau — Facile, Moyen, Difficile, Maître, Extrême. Chaque grille a une **solution unique** et est classée selon la technique la plus difficile qu’elle exige (voir plus bas).
- Notes (crayon), effacement, annulation illimitée, 3 indices par grille.
- Compteur d’erreurs (3 max, désactivable) avec « seconde chance ».
- Score, chronomètre, pause automatique quand l’app passe en arrière-plan.
- Surlignage ligne/colonne/bloc, chiffres identiques, doublons en rouge, notes nettoyées automatiquement.
- Pavé numérique avec le nombre de chiffres restants ; les chiffres terminés disparaissent.
- Écran « Grilles » (choisir n’importe quelle grille, meilleur temps), « Statistiques » par niveau (victoires, taux, séries, meilleur temps…).
- Thème clair/sombre/auto, mise en page iPad paysage, zones sûres iPhone (encoche, barre d’accueil).
- Clavier sur ordinateur : `1–9`, flèches, `Retour arrière`, `N` (notes), `H` (indice), `Espace` (pause), `Cmd/Ctrl+Z`.
- Hors ligne (service worker) et sauvegarde automatique dans `localStorage`.

## Structure

```
www/                 ← tout ce qui est publié (webDir de Capacitor)
  index.html
  css/style.css
  js/app.js          ← logique du jeu
  js/puzzles.js      ← 100 grilles (généré)
  sw.js, manifest.webmanifest, icons/
tools/
  generate_puzzles.py  ← génère et note les grilles
  make_icons.py        ← génère les icônes PNG
capacitor.config.json, package.json
```

## Lancer en local

```bash
python3 -m http.server 8080 --directory www
```

Puis ouvrir http://localhost:8080 (sur iPhone : même réseau Wi-Fi, adresse IP du Mac).

## Régénérer les grilles

```bash
python3 tools/generate_puzzles.py 20 2026
```

Arguments : nombre de grilles par niveau, graine aléatoire (même graine = mêmes grilles). Classement :

| Niveau    | Critère                                                        | Indices |
|-----------|----------------------------------------------------------------|---------|
| Facile    | singletons nus/cachés uniquement                               | 36–40   |
| Moyen     | singletons uniquement                                          | 30–34   |
| Difficile | candidats bloqués, paires/triplets nus ou cachés               | 25–30   |
| Maître    | X-Wing, Swordfish, Y-Wing                                      | 26–31   |
| Extrême   | non résolvable par les techniques ci-dessus (chaînes, essais)  | 25–30   |

## Publier sur l’App Store (Capacitor)

Prérequis : un Mac avec **Xcode**, **Node.js** (LTS), un compte **Apple Developer** (99 €/an).

```bash
npm install
npx cap add ios
npx cap sync ios
npx cap open ios
```

Dans Xcode :
1. **Signing & Capabilities** : choisir votre équipe, définir le Bundle Identifier (remplacer `com.example.neufsudoku` aussi dans `capacitor.config.json`).
2. **App Icon** : glisser `www/icons/icon-1024.png` dans `Assets.xcassets › AppIcon` (Xcode 15+ n’a besoin que du 1024×1024).
3. **Orientation** : garder Portrait sur iPhone ; toutes orientations sur iPad (la mise en page paysage est gérée).
4. **Product › Archive**, puis **Distribute App › App Store Connect**.

Dans App Store Connect : fiche de l’app, captures d’écran (6,9" et 13" iPad), et pour la confidentialité « **Aucune donnée collectée** » (tout reste sur l’appareil).

Après chaque modification du dossier `www/` : `npx cap sync ios`.

### Conseils pour la validation Apple

- Le nom, l’icône et le design sont originaux : ne reprenez pas le nom, le logo ou les visuels de sudoku.com / Easybrain (règle 4.1 « copycats » et droit des marques).
- Le retour haptique utilise `@capacitor/haptics` automatiquement quand il est présent.
- `localStorage` fonctionne dans l’app iOS ; pour une persistance plus robuste (iOS peut vider le stockage web en cas de manque d’espace), on pourra passer à `@capacitor/preferences`.
- Pistes pour enrichir l’app avant soumission (règle 4.2 « fonctionnalités minimales ») : défi du jour, Game Center (classements/succès), plus de grilles.
