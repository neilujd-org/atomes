Ce guide est pour un lecteur qui veut son compte AT Protocol sur un serveur qu’il contrôle, et pour l’Opérateur d’une instance qui l’aide. Il dit comment héberger un PDS, y créer un compte AT Protocol, et utiliser ce compte dans Atomes. Il dit aussi ce qu’est un Espace et ce qu’il fera dans Atomes.

Un PDS (Personal Data Server) est le serveur qui garde les enregistrements d’un compte AT Protocol. Bluesky gère le plus grand PDS (`bsky.social`). Vous pouvez gérer votre propre PDS : les enregistrements de votre compte AT Protocol sont alors sur votre serveur.

Vous n’hébergez pas un Espace. Un Espace fait partie d’un compte AT Protocol, donc votre PDS l’héberge ([GLOSSARY](https://github.com/neilujd-org/atomes/blob/main/GLOSSARY.md), « Space »). Quand votre PDS est à jour, il peut contenir un Espace.

## Ce que fait un PDS dans Atomes

| | Aujourd’hui | Avec « M17 · Spaces » ([ADR 0024](https://github.com/neilujd-org/atomes/blob/main/docs/adr/0024-library-in-the-readers-own-space-on-request.md), proposée) |
|---|---|---|
| Connexion | Vous vous connectez avec votre identifiant, sur la page de votre PDS. Atomes ne voit jamais votre mot de passe. | Pareil. |
| Profil public | Quand votre Audience est Public, Atomes peut publier ce que montre votre Profil sur votre compte AT Protocol, et avec les statistiques, le nombre de livres que vous possédez et le nombre que vous lisez chaque année (Réglages, « Publier aussi sur mon compte AT Protocol »). | Pareil. |
| Bibliothèque | L’instance Atomes garde toute votre Bibliothèque. Rien ne va sur votre PDS sans l’interrupteur de publication. | Vous pouvez appuyer sur « Copier dans mon Espace ». Votre Espace devient alors la maison de votre Bibliothèque, et l’instance garde une copie de travail. |

L’instance Atomes garde toujours toute votre Bibliothèque, aussi avec un Espace : la veille de nuit, la Vérification cadeau, les Lecteurs autorisés et l’Audience Partagé tournent sur le serveur ([ADR 0024](https://github.com/neilujd-org/atomes/blob/main/docs/adr/0024-library-in-the-readers-own-space-on-request.md), « Where the Library lives »). Un PDS à vous vous donne le contrôle de votre compte AT Protocol et de ce qu’Atomes publie. Il ne cache pas votre Bibliothèque à l’instance Atomes.

## Choisir : un PDS hébergé ou le vôtre

| | Un PDS hébergé | Votre propre PDS |
|---|---|---|
| Travail | Créer un compte sur un site web. | Louer un serveur, régler le DNS, installer, mettre à jour, sauvegarder. |
| Qui peut lire vos enregistrements | L’hébergeur. Enregistrements publics : tout le monde. | Vous. Enregistrements publics : tout le monde. |
| Espaces | Bluesky, Self Hosted Social, Eurosky, Blacksky et Northsky ont activé les Espaces à la bêta publique ([article](https://atproto.com/blog/the-spaces-public-beta-is-now-live)). | Oui, avec une version du PDS du 1er décembre 2026 ou plus récente ([article](https://atproto.com/blog/getting-ready-for-the-spaces-public-beta)). |
| Si le serveur s’arrête | L’hébergeur le répare. | Vous le réparez. Atomes a toujours votre Bibliothèque. |

Listes communautaires d’hébergeurs de PDS qui acceptent de nouveaux comptes : [openpds](https://tangled.org/tijs.org/openpds), [pdslist](https://tangled.org/danielmorrisey.com/pdslist). Elles ne disent pas quels hébergeurs ont les Espaces.

Si un PDS hébergé vous suffit, créez-y votre compte et allez à [Utiliser votre compte dans Atomes](#utiliser-votre-compte-dans-atomes).

## 1. Louer le serveur

Le [README du PDS](https://github.com/bluesky-social/pds) demande :

- Un serveur avec une adresse IPv4 publique, et un nom DNS que vous contrôlez.
- Les ports 80/tcp et 443/tcp ouverts sur internet. Le port 80 sert seulement à la vérification du certificat TLS ; le port 443 sert le PDS.
- Conseillé : Ubuntu 24.04, 1 Go de RAM, 1 cœur de CPU, 20 Go de SSD, amd64 ou arm64. C’est assez pour 1 à 20 comptes.

L’installateur suppose un serveur neuf, sans autre serveur web et sans rien d’autre sur le port 80 ou 443 ([README](https://github.com/bluesky-social/pds)). Ne l’installez donc pas sur le serveur de Coolify ou d’une instance Atomes : leur proxy utilise déjà les ports 80 et 443. Pour Coolify, voir [Règles et pièges](#règles-et-pièges).

Ouvrez le port 22 (SSH) à votre seule adresse IP.

## 2. Diriger le DNS vers le serveur

Créez deux enregistrements A vers l’adresse IP du serveur, par exemple avec un TTL de 600 :

| Nom | Type | Valeur |
|---|---|---|
| `pds.example.com` | A | l’IP du serveur |
| `*.pds.example.com` | A | l’IP du serveur |

L’enregistrement générique donne à chaque compte un identifiant sous votre PDS, par exemple `alice.pds.example.com`. Chaque compte du PDS en a besoin.

## 3. Installer le PDS

Sur le serveur :

```sh
curl https://raw.githubusercontent.com/bluesky-social/pds/main/installer.sh > installer.sh
sudo bash installer.sh
```

L’installateur demande le nom DNS (`pds.example.com`), une adresse e-mail d’administration, et en option un premier compte. Il installe Docker et un service systemd `pds`. Caddy tourne dans le fichier Docker compose et obtient le certificat TLS. Watchtower met le PDS à jour tout seul ([README](https://github.com/bluesky-social/pds)).

Vérifiez que le PDS est en ligne : ouvrez `https://pds.example.com/xrpc/_health`. Il répond avec sa version, par exemple `{"version":"…"}`.

## 4. Régler l’e-mail

Le PDS envoie des e-mails à ses comptes (vérification d’adresse, nouveau mot de passe). Ajoutez ces deux lignes à `/pds/pds.env`, puis lancez `sudo systemctl restart pds` :

```sh
PDS_EMAIL_SMTP_URL=smtps://<user>:<password>@<smtp host>/
PDS_EMAIL_FROM_ADDRESS=pds@example.com
```

Encodez les caractères spéciaux de l’utilisateur et du mot de passe dans l’URL (encodage pourcent) ([README](https://github.com/bluesky-social/pds)). Le fournisseur SMTP de votre instance Atomes peut aussi envoyer ces e-mails.

## 5. Créer votre compte

`pdsadmin` est obsolète. Ses commandes lancent maintenant `goat` dans le conteneur `pds` ([aide de pdsadmin](https://raw.githubusercontent.com/bluesky-social/pds/main/pdsadmin/help.sh)) :

```sh
# Créer un compte
sudo docker exec pds goat pds admin account create \
  --email alice@example.com --handle alice.pds.example.com --password '<password>'

# Créer un code d’invitation, pour une personne qui crée son compte sur votre PDS
sudo docker exec pds goat pds admin create-invites
```

Pour utiliser votre propre domaine comme identifiant (par exemple `alice.example.com`), ajoutez un enregistrement DNS TXT `_atproto.alice.example.com` avec la valeur `did=<votre DID>`, ou servez votre DID en texte brut à `https://alice.example.com/.well-known/atproto-did` ([spécification des identifiants](https://atproto.com/specs/handle)). Changez ensuite l’identifiant du compte.

Votre PDS annonce les nouveaux enregistrements au réseau : `PDS_CRAWLERS` vaut `https://bsky.network` par défaut. Pour redemander un passage : `sudo docker exec pds goat relay host request-crawl pds.example.com`.

### Ou déplacer un compte Bluesky existant

Vous pouvez déplacer un compte existant vers votre PDS et garder son DID, ses abonnés et ses enregistrements ([guide de migration de compte](https://atproto.com/guides/account-migration)). Ce n’est pas facile à annuler : après la mise à jour du DID, l’ancien PDS peut ne vous aider que pendant 72 heures. Lisez d’abord tout le guide, et gardez une clé de rotation à vous. Atomes n’a besoin de rien de plus après le déplacement : votre DID ne change pas, donc votre Compte Atomes reste lié.

## Utiliser votre compte dans Atomes

Atomes ne limite pas le PDS qu’un lecteur utilise. Un PDS auto-hébergé ne demande aucun réglage sur l’instance Atomes. L’instance doit seulement joindre votre PDS en HTTPS, car elle trouve votre PDS à partir de votre identifiant.

### Vous connecter avec lui

1. Ouvrez l’écran de connexion de l’instance et appuyez sur « Bluesky ou un autre compte AT Protocol ».
2. Tapez votre identifiant, par exemple `alice.pds.example.com`.
3. Connectez-vous sur la page de votre PDS et autorisez Atomes. Il demande seulement qui vous êtes, et aucune permission d’écrire, sauf si vous publiez votre Profil (plus bas).

Un nouveau Compte demande une Invitation (`SIGN_UP=invite`), comme pour toute autre connexion.

### Le lier à un Compte existant

Si vous avez déjà un Compte (avec un Code de connexion par e-mail) :

1. Ouvrez les Réglages et appuyez sur « Lier un compte Bluesky ».
2. Tapez votre identifiant et connectez-vous sur la page de votre PDS.

Un Compte a un seul compte AT Protocol. Il n’y a pas de déliaison : une fois lié, la ligne disparaît des Réglages, et Atomes n’a aujourd’hui aucun moyen de le changer. Liez l’identifiant que vous voulez garder.

### Y publier votre Profil public

1. Dans les Réglages, mettez votre Audience sur Public et donnez un nom affiché.
2. Activez « Publier aussi sur mon compte AT Protocol » et confirmez. La première fois, votre PDS vous demande d’autoriser Atomes à écrire ces enregistrements ; vous revenez ensuite aux Réglages et Atomes publie.

Atomes écrit alors ce que montre votre Profil dans ces collections de votre compte AT Protocol : `app.atomes.copy`, `app.atomes.readingStatus`, `app.atomes.follow`, `app.atomes.toBuy` et `app.atomes.profile`. Les Prêts, les Étiquettes, les marques Masqué, les Lecteurs autorisés et les réglages de Vérification cadeau ne quittent jamais Atomes. Avec les statistiques, `app.atomes.profile` contient aussi le nombre de livres que vous possédez et le nombre que vous lisez chaque année, sans les œuvres que vous masquez. Ces enregistrements sont publics : tout le monde peut les lire, aussi sur votre propre PDS.

Quand vous quittez Public ou arrêtez de publier, Atomes éteint l’interrupteur et demande à votre PDS de supprimer chaque enregistrement qu’il a publié. Une suppression n’est qu’une demande : d’autres apps ont pu garder une copie. Tant que vous publiez, chaque connexion avec votre compte AT Protocol redemande cette permission : une nouvelle connexion remplace les permissions de la précédente.

Votre PDS n’a pas besoin des lexiques Atomes : il garde des enregistrements d’un type qu’il ne connaît pas. Le propriétaire les publie pour que d’autres apps puissent lire les enregistrements ([ADR 0010](https://github.com/neilujd-org/atomes/blob/main/docs/adr/0010-library-records-and-catalog-identifiers.md)).

## L’Espace (M17)

État au 20 décembre 2026 : pas construit. L’[ADR 0024](https://github.com/neilujd-org/atomes/blob/main/docs/adr/0024-library-in-the-readers-own-space-on-request.md) est proposée et attend le spike 0008 (ATO-209). Ce qui suit est le plan, pas l’app.

- Votre PDS doit avoir les Espaces : une version du PDS de référence du 1er décembre 2026 ou plus récente. Il n’a besoin d’aucun nouveau réglage ([article](https://atproto.com/blog/getting-ready-for-the-spaces-public-beta)). Watchtower l’installe si vous gardez l’installation par défaut.
- Dans les Réglages, groupe « Vos données », vous verrez « Copier dans mon Espace ». Un lecteur dont le PDS n’a pas les Espaces ne voit rien.
- Atomes demande l’autorisation `space:app.atomes.library` seulement après cet appui, avec une nouvelle connexion sur votre PDS.
- La copie tourne sur le serveur en arrière-plan. Votre Espace contient alors votre Bibliothèque : Exemplaires, Statuts de lecture, Séries suivies, À acheter, Étiquettes et Prêts. L’instance garde sa copie. En cas de conflit, votre Espace gagne.
- « Ne plus utiliser mon Espace » arrête la copie. Les enregistrements restent dans votre Espace ; la fenêtre peut aussi les supprimer.

Un Espace donne un contrôle d’accès, pas un chiffrement : « Space data is not end-to-end encrypted (E2EE), and does not provide cryptographic guarantees of confidentiality » ([spécification](https://atproto.com/specs/space)). L’hébergeur de votre PDS peut lire votre Espace. Sur votre propre PDS, cet hébergeur, c’est vous.

## Le garder en marche

- **Mises à jour** : Watchtower met le PDS à jour. Pour le faire à la main : `sudo docker compose --file /pds/compose.yaml pull`, puis `sudo docker compose --file /pds/compose.yaml up --detach`.
- **Sauvegardes** : le PDS garde toutes ses données dans `/pds` : les enregistrements et les clés de chaque compte. Copiez ce dossier à un autre endroit, et gardez la copie secrète.
- **Santé** : `https://pds.example.com/xrpc/_health` répond quand le PDS tourne. Quand votre PDS est arrêté, vous ne pouvez pas vous connecter à Atomes avec votre identifiant, et la publication attend. Votre Bibliothèque sur l’instance ne change pas.

## Règles et pièges

- **Coolify.** Coolify a un [service Bluesky PDS](https://coolify.io/docs/services/bluesky-pds). Donnez-lui un domaine HTTPS, et faites correspondre les réglages du PDS à ce domaine. La page ne dit rien du domaine générique : nous n’avons pas testé les identifiants sous votre PDS (`*.pds.example.com`) derrière le proxy de Coolify. Utilisez un identifiant de domaine (section 5), ou un serveur séparé avec l’installateur officiel.
- **Un serveur, un proxy.** L’installateur officiel et Coolify ont tous deux besoin des ports 80 et 443. Ne mettez pas les deux sur un même serveur.
- **L’identifiant doit se résoudre.** Atomes trouve votre PDS à partir de votre identifiant. Un mauvais enregistrement générique, un mauvais enregistrement `_atproto` ou un PDS arrêté donne « Impossible de joindre votre PDS. Réessayez plus tard. » à la connexion.
- **Session.** La session Atomes sur votre PDS dure 2 ans au plus, et finit après 3 mois sans usage ([spike 0003](https://github.com/neilujd-org/atomes/blob/main/docs/spikes/0003-confidential-oauth-client.md)). Reconnectez-vous alors avec votre identifiant. La publication attend que vous le fassiez.
- **Suppression.** Quand vous supprimez votre Compte Atomes, Atomes demande à votre PDS de supprimer ce qu’il a publié. Si Atomes ne peut pas joindre votre PDS, l’écran de connexion vous dit que des enregistrements y restent : supprimez vous-même les enregistrements `app.atomes.*`, ou supprimez le compte sur votre PDS.
- **Pas chiffré.** Votre PDS, un PDS hébergé et un Espace donnent un contrôle d’accès, pas un chiffrement. Les enregistrements publics sont publics sur chaque PDS.
