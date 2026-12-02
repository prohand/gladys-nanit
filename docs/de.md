# Nanit

Bindet Ihre **Nanit**-Babyphones in Gladys ein: Temperatur, Luftfeuchtigkeit und Helligkeit im Kinderzimmer, Bewegungs- und Geräuscherkennung, das Nachtlicht und den Ruhemodus der Kamera. Die Integration arbeitet über die Nanit-Cloud mit dem Konto Ihrer Nanit-App, wie die Nanit-Integration von Home Assistant.

## Installation

1. Öffnen Sie in Gladys **Integrationen** und dann den Store der externen Integrationen.
2. Suchen Sie **Nanit** und klicken Sie auf **Installieren**.
3. Warten Sie, bis der Container gestartet ist: Die Integration erscheint in der Liste.

## Konfiguration

Nanit schützt jedes Konto mit einem Bestätigungscode, der per SMS oder E-Mail gesendet wird. Die Anmeldung erfolgt in drei Schritten im Tab **Konfiguration** der Integration:

1. Geben Sie die **E-Mail** und das **Passwort** Ihres Nanit-App-Kontos ein und **speichern** Sie.
2. Klicken Sie auf **Bestätigungscode senden**: Nanit sendet Ihnen einen Code.
3. Geben Sie den Code unter **Bestätigungscode prüfen** ein und bestätigen Sie (Codes laufen schnell ab: Verwenden Sie den neuesten).

Der Status wird grün und zeigt an, wie viele Kameras gefunden wurden. Die Sitzung bleibt erhalten und wird automatisch erneuert: Ein Neustart von Gladys oder der Integration braucht keinen neuen Code. Beendet Nanit die Sitzung (Passwort geändert, Sitzung widerrufen), zeigt der Status das an: Fordern Sie einen neuen Code an und bestätigen Sie ihn.

Eine Änderung der E-Mail oder des Passworts meldet Sie ab.

## Geräte

Öffnen Sie den Tab **Erkennung**: Jede Nanit-Kamera des Kontos erscheint als Gerät mit dem Namen des Babys. Fügen Sie sie hinzu. Sie bietet:

| Funktion                  | Bedeutung                                                               |
| ------------------------- | ----------------------------------------------------------------------- |
| Temperatur (°C)           | Temperatur im Kinderzimmer, von der Kamera gesendet                     |
| Luftfeuchtigkeit (%)      | Luftfeuchtigkeit im Kinderzimmer, von der Kamera gesendet               |
| Helligkeit (Lux)          | Helligkeit im Kinderzimmer, alle 5 Minuten gelesen                      |
| Bewegung                  | 1 für 5 Minuten nach einer von Nanit gemeldeten Bewegung                |
| Geräusch                  | 1 für 5 Minuten nach einem von Nanit gemeldeten Geräusch                |
| Nachtlicht                | An/aus, steuerbar                                                       |
| Nachtlicht-Helligkeit (%) | Steuerbar                                                               |
| Kamera an                 | 1 = wach, 0 = Ruhemodus (Nanit-Ruhemodus: keine Überwachung), steuerbar |

Bewegungen und Geräusche stammen aus den Ereignissen der Nanit-Cloud, die alle 30 Sekunden gelesen werden: Rechnen Sie mit bis zu 30 Sekunden Verzögerung. Das Geräte-Badge zeigt **Cloud**, solange die Kamera erreichbar ist, und **nicht erreichbar** nach 2 Minuten ohne Verbindung.

## Szenen und Dashboards

**Szenen-Auslöser**

- **Bewegung von einer Nanit-Kamera erkannt** und **Geräusch von einer Nanit-Kamera erkannt**: Filtern Sie nach einer Kamera (oder leer lassen für alle). Die Variable `time` enthält den Zeitpunkt des Ereignisses (ISO).
- **Nanit-Kamera online oder offline**: Eine Kamera ist wieder erreichbar oder seit 2 Minuten nicht erreichbar. Filtern Sie nach Kamera und neuem Zustand; die Variable `state` ist `online` oder `offline`.

**Szenen-Aktionen**

- **Nanit-Nachtlicht**: Schaltet das Nachtlicht einer Kamera ein (mit optionaler Helligkeit) oder aus. Ausgaben: `night_light`, `brightness`.
- **Nanit-Kamera an/aus**: Weckt die Kamera oder versetzt sie in den Ruhemodus. Ausgabe: `camera_on`.
- **Nanit-Sensoren lesen**: Fragt die Kamera nach aktuellen Messwerten. Ausgaben: `temperature`, `humidity`, `light`, nutzbar in den folgenden Aktionen (z. B. eine Nachricht, wenn das Zimmer zu warm ist).

**Dashboard-Widget**

- **Nanit-Kinderzimmer**: Wählen Sie eine Kamera. Zeigt Temperatur und Luftfeuchtigkeit live, den Kamerazustand (online, Ruhemodus, offline), das Nachtlicht, die letzte Bewegung und das letzte Geräusch, mit zwei Tasten: Nachtlicht an/aus und Kamera in den Ruhemodus / wecken (mit Bestätigung vor dem Ruhemodus).

## Einschränkungen

- Nur Cloud: Die Integration braucht Internet und die Nanit-Server. Die lokale Verbindung zur Kamera (Port 442 der Kamera) wird noch nicht unterstützt.
- Noch nicht unterstützt: der Videostream und Schnappschüsse (die Nanit-Cloud liefert derzeit kein Standbild), die Sound & Light Machine, die Care Logs.
- Nanit veröffentlicht keine offizielle API: Die Integration nutzt dieselben Aufrufe wie die Nanit-App, die Nanit ändern kann.

## Datenschutz

Ihre E-Mail, Ihr Passwort und die Nanit-Sitzungstoken bleiben in Ihrem Gladys; sie werden nur an Nanit (`api.nanit.com`) gesendet und nie in die Logs geschrieben.

## Hilfe

Eine Frage oder ein Problem? Fragen Sie im [Forum der Gladys-Community](https://community.gladysassistant.com) oder eröffnen Sie ein Issue im [GitHub-Repository](https://github.com/prohand/gladys-nanit/issues).
