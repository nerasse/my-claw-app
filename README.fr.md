# my-claw-app

Le téléphone et le navigateur de [my-claw](https://github.com/nerasse/my-claw) : un seul WebSocket
sortant, aucun port public.

<p>
  <a href="https://github.com/nerasse/my-claw-app/releases/latest"><img src="https://img.shields.io/github/v/release/nerasse/my-claw-app?style=flat-square" alt="Version Android"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3f4d3a?style=flat-square" alt="Licence : MIT"></a>
  <img src="https://img.shields.io/badge/react--native-0.86-61dafb?style=flat-square" alt="React Native 0.86">
</p>

![Une conversation sur téléphone](docs/assets/readme-app/chat.png)

## Ce que c'est

Le client d'un serveur my-claw. L'agent, ses outils, ses sessions et sa mémoire restent sur la
machine que vous possédez ; ce dépôt, c'est l'écran que vous tenez. Le même code tourne en
application Android et en client web servi par le serveur, donc un fil commencé sur le téléphone est
le même fil sur l'ordinateur.

La connexion part du client vers le serveur sur un WebSocket sécurisé. Rien n'écoute sur un port
public, et il n'y a pas de compte hébergé au milieu.

## Ce que ça donne

- Des réponses en streaming, les appels d'outils repliés en étapes et le raisonnement replié dessous.
- Les cartes de sous-agents là où ils ont été lancés, et leur retour là où il arrive.
- Des approbations : un outil sur liste noire demande, depuis le téléphone, et le run attend la
  réponse.
- Le navigateur dans lequel l'agent travaille, en direct à côté du chat, avec ses fenêtres et ses
  onglets. Le VNC est là pour un client qui veut la vraie chose.
- Des notes vocales enregistrées dans l'app, transcrites dans le fil, et des réponses parlées quand
  on les demande.
- Les sessions, les dossiers et les workspaces dans un seul tiroir, avec le workspace nommé sur
  chaque ligne.
- Dix thèmes et une palette personnalisée, avec les modes clair, sombre et AMOLED.
- Les notifications par ntfy auto-hébergé (UnifiedPush). Pas de Firebase.
- Une seule liste d'appareils, révocable depuis le serveur, partagée avec le client web.

## Écrans

![Le tiroir : dossiers, workspaces, et le fil en cours](docs/assets/readme-app/drawer.png)

![Une note vocale et sa transcription](docs/assets/readme-app/voice.png)

![Le panneau navigateur, dans le client web](docs/assets/readme-app/browser.png)

## Installation

Le serveur d'abord : Linux x86_64, Debian ou Ubuntu. L'installateur ajoute Bun, Chromium, ffmpeg et
les unités systemd, et demande sudo une fois.

```bash
V=$(curl -fsSL https://api.github.com/repos/nerasse/my-claw/releases/latest | grep -m1 '"tag_name"' | cut -d'"' -f4 | sed 's/^v//')
curl -fsSLO "https://github.com/nerasse/my-claw/releases/download/v$V/my-claw-$V-linux-x64.tar.gz"
tar xzf "my-claw-$V-linux-x64.tar.gz"
sudo "my-claw-$V-linux-x64/packaging/install.sh"
```

Il se termine par un code d'appairage, un lien et un QR code. Ouvrez le lien : le client demande le
premier modèle, la voix et les services. C'est le client web, servi par votre propre serveur.

### Android

Trois voies, selon le temps que vous voulez consacrer aux mises à jour.

**Obtainium** (recommandé) : installez [Obtainium](https://github.com/ImranR98/Obtainium), puis
collez `https://github.com/nerasse/my-claw-app` comme source. Il suit les releases de ce dépôt et
les installe pour vous, avec la même signature, donc les mises à jour continuent de fonctionner
d'une version à l'autre. Le canal nightly marche aussi.

**APK simple** : téléchargez l'APK depuis les
[releases](https://github.com/nerasse/my-claw-app/releases/latest) et ouvrez-le. L'app se met à jour
toute seule ensuite, via le relais du serveur : stable ou nightly, au choix dans Réglages, Mises à
jour.

**F-Droid** : pas encore disponible. La recette compile et passe tous les contrôles, mais le dépôt
exige qu'une app soit maintenue depuis plus de trois mois avant inclusion ; ce projet est public
depuis novembre 2026, la soumission est donc prévue pour février 2027. D'ici là, les deux voies
ci-dessus sont celles qui sont prises en charge.

L'appairage est le même dans tous les cas : le serveur affiche un code, un lien et un QR code, l'app
scanne le QR ou prend le code. La version F-Droid, quand elle existera, n'embarquera aucun code
propriétaire : son appairage passera par le code saisi, car le scanner QR est la seule pièce
propriétaire que porte la version GitHub (ML Kit de Google).

Le client web n'a rien à installer : le serveur le sert, et il se met à jour avec le serveur.

## Sous le capot

- React Native 0.86, bare, TypeScript. Le build web, ce sont les mêmes écrans.
- Du Kotlin côté Android : service de premier plan qui tient le socket, service d'accessibilité,
  écouteur de notifications, pont vers l'appareil.
- Un seul protocole, défini dans `src/core/protocol.ts`, partagé avec le serveur.
- L'outbox est recopiée dans le stockage local, donc une frame écrite pendant une coupure part à la
  reconnexion au lieu d'être perdue.

```
src/
├── core/          protocole, connexion, resume, stores
├── app/           les écrans : chat, tiroir, réglages, navigateur, jobs, agents
└── components/    les cartes : outils, sous-agents, approbations, markdown, médias
android/           services Kotlin + build de release
```

## Build

```bash
npm install
npm run android      # appareil branché en USB ou adb sans fil
npm test
npm run lint
```

Bundle web :

```bash
bash scripts/build-web.sh   # dist-web.tar.gz, servi par le serveur
```

Les releases se font en local : la version dans `android/app/build.gradle` et `package.json`, puis
`scripts/release.sh` signe l'APK et le publie à côté du bundle web.

## Sécurité

Aucun port entrant. Chaque appareil s'appaire avec un code et peut être révoqué depuis le serveur.
Un outil sur liste noire ne s'exécute pas tant que l'approbation n'est pas répondue dans l'app, et
la réponse est journalisée.

## Documentation

Le dépôt du serveur porte la doc : installation, configuration, fournisseurs, tags, sous-agents,
nœuds distants. Commencez par [my-claw](https://github.com/nerasse/my-claw).

## Licence

MIT. Copyright Yassir EL KSSIMI. Utilisez, modifiez, vendez, fermez le code ; la notice de copyright
suit la copie.

Contributeurs : Yassir EL KSSIMI ([nerasse](https://github.com/nerasse)), Hicham Berrada
([Nawroski](https://github.com/Nawroski)), Nabil El Abassi
([LastryCoding](https://github.com/LastryCoding)), Anthony Von Bieler
([Tony224x](https://github.com/Tony224x)).
