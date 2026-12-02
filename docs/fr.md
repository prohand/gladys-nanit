# Nanit

Intègre vos babyphones **Nanit** à Gladys : température, humidité et luminosité de la chambre, détection de mouvements et de sons, veilleuse et mise en veille de la caméra. L'intégration passe par le cloud Nanit, avec le compte de votre application Nanit, comme l'intégration Nanit de Home Assistant.

## Installation

1. Dans Gladys, ouvrez **Intégrations**, puis le store des intégrations externes.
2. Cherchez **Nanit** et cliquez sur **Installer**.
3. Attendez le démarrage du conteneur : l'intégration apparaît dans la liste.

## Configuration

Nanit protège chaque compte par un code de vérification envoyé par SMS ou e-mail. La connexion se fait en trois étapes, dans l'onglet **Configuration** de l'intégration :

1. Saisissez l'**e-mail** et le **mot de passe** de votre compte de l'application Nanit, puis **enregistrez**.
2. Cliquez sur **Envoyer un code de vérification** : Nanit vous envoie un code.
3. Saisissez le code dans **Valider le code de vérification** et confirmez (les codes expirent vite : utilisez le dernier reçu).

Le statut passe au vert et indique le nombre de caméras trouvées. La session est conservée et renouvelée toute seule : un redémarrage de Gladys ou de l'intégration ne demande pas de nouveau code. Si Nanit met fin à la session (mot de passe changé, session révoquée), le statut l'indique : envoyez et validez un nouveau code.

Changer l'e-mail ou le mot de passe vous déconnecte.

## Appareils

Ouvrez l'onglet **Découverte** : chaque caméra Nanit du compte apparaît comme un appareil au nom du bébé. Ajoutez-la. Elle porte :

| Fonctionnalité                 | Ce que c'est                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| Température (°C)               | Température de la chambre, envoyée par la caméra                                   |
| Humidité (%)                   | Humidité de la chambre, envoyée par la caméra                                      |
| Luminosité (lux)               | Luminosité de la chambre, lue toutes les 5 minutes                                 |
| Mouvement                      | 1 pendant 5 minutes après un mouvement signalé par Nanit                           |
| Son                            | 1 pendant 5 minutes après un son signalé par Nanit                                 |
| Veilleuse                      | Allumée/éteinte, pilotable                                                         |
| Luminosité de la veilleuse (%) | Pilotable                                                                          |
| Caméra allumée                 | 1 = réveillée, 0 = en veille (mode veille Nanit : plus de surveillance), pilotable |

Mouvements et sons viennent des événements du cloud Nanit, lus toutes les 30 secondes : comptez jusqu'à 30 secondes de délai. Le badge de l'appareil indique **cloud** quand la caméra est joignable, **injoignable** après 2 minutes sans elle.

## Scènes et tableaux de bord

**Déclencheurs de scène**

- **Mouvement détecté par une caméra Nanit** et **Son détecté par une caméra Nanit** : filtrez sur une caméra (ou laissez vide pour toutes). La variable `time` donne l'heure de l'événement (ISO).
- **Caméra Nanit en ligne ou hors ligne** : une caméra est de nouveau joignable, ou injoignable depuis 2 minutes. Filtrez sur la caméra et le nouvel état ; la variable `state` vaut `online` ou `offline`.

**Actions de scène**

- **Veilleuse Nanit** : allume la veilleuse d'une caméra (avec une luminosité facultative) ou l'éteint. Sorties : `night_light`, `brightness`.
- **Caméra Nanit allumée/en veille** : réveille la caméra ou la met en veille. Sortie : `camera_on`.
- **Lire les capteurs Nanit** : demande à la caméra des mesures fraîches. Sorties : `temperature`, `humidity`, `light`, utilisables dans les actions suivantes (par exemple un message si la chambre est trop chaude).

**Widget de tableau de bord**

- **Chambre Nanit** : choisissez une caméra. Affiche la température et l'humidité en direct, l'état de la caméra (en ligne, en veille, hors ligne), la veilleuse, le dernier mouvement et le dernier son, avec deux boutons : allumer/éteindre la veilleuse, mettre en veille / réveiller la caméra (avec confirmation avant la mise en veille).

## Limites

- Cloud uniquement : l'intégration a besoin d'Internet et des serveurs Nanit. La connexion locale à la caméra (port 442 de la caméra) n'est pas encore prise en charge.
- Pas encore pris en charge : le flux vidéo et les instantanés (le cloud Nanit ne renvoie actuellement aucune image fixe), la Sound & Light Machine, les Care Logs.
- Nanit ne publie pas d'API officielle : l'intégration utilise les mêmes appels que l'application Nanit, que Nanit peut modifier.

## Confidentialité

Votre e-mail, votre mot de passe et les jetons de session Nanit restent dans votre Gladys ; ils ne sont envoyés qu'à Nanit (`api.nanit.com`) et ne sont jamais écrits dans les logs.

## Aide

Une question ou un problème ? Posez-la sur le [forum de la communauté Gladys](https://community.gladysassistant.com) ou ouvrez une issue sur le [dépôt GitHub](https://github.com/prohand/gladys-nanit/issues).
