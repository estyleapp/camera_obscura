# camera_obscura

Webseite zum Projekt „Langzeitfoto aus dem Handyvideo“ für Jugend forscht 2027.

- `webseite/` ist die Seite selbst. Nur dieser Ordner wird veröffentlicht.
- `webseite/bilder/` enthält nur echte Ergebnisse des Programms: Reglerstufen (`spur_…`), zwölf Einzelbilder für den Bilderstapel (`einzel_…`), Bildarten (`art_…`) und die Vergleiche für Mond und Sensor. Das Wackeln im Bilderstapel ist zur Erklärung nachgestellt, die Lichtspur der Hand ist gemessen.
- `webseite/langzeit.js` rechnet ein Video auf dem Gerät des Besuchers in ein Langzeitfoto um. Es wird nichts hochgeladen.
- `pruefung/pruefe_seite.py` prüft vor jeder Veröffentlichung, ob Dateien fehlen, Pfade stimmen und das JavaScript fehlerfrei lesbar ist.
- `.github/workflows/webseite.yml` prüft jede Änderung und veröffentlicht den Zweig `main` auf GitHub Pages.

Die Aufnahme bietet 15 oder 30 Sekunden, eine oder zwei Minuten und eine manuell beendete Aufnahme. Der dreisekündige Vorlauf ist unabhängig davon abschaltbar; jede Aufnahme kann vorzeitig gestoppt werden. Lange Aufnahmen belegen viel Speicher. Bei der Fotoberechnung werden höchstens 600 Bilder über das gesamte Video verteilt verwendet; dabei können einzelne Bewegungsphasen oder Lichtspuren fehlen. Das gespeicherte Video bleibt vollständig.

Die installierte App prüft beim Start, beim Zurückkehren und regelmäßig im Vordergrund auf Updates. Eine neue Version wird offline vorbereitet und bei unbenutzter App automatisch geladen. Während die Kamera genutzt wird oder ein Ergebnis vorliegt, erscheint stattdessen ein Aktualisierungsknopf; vor dem Aktualisieren Aufnahmen und Fotos speichern. GitHub Actions versieht den Service Worker bei jeder Veröffentlichung mit der Commit-Version. Wer die Seite anders veröffentlicht, muss `__BUILD_VERSION__` in `webseite/sw.js` bei jeder Veröffentlichung durch eine neue Version ersetzen, damit Updates zuverlässig erkannt werden.

Einmalig auf GitHub einstellen: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

Vor dem Hochladen selbst prüfen (braucht Python und Node.js):

```bash
python3 pruefung/pruefe_seite.py webseite
```

Für die zusätzlichen Browsertests werden die Pakete aus `pruefung/requirements.txt` und Google Chrome benötigt. Danach `python3 pruefung/test_pwa.py` ausführen; falls Chrome nicht automatisch gefunden wird, den Pfad über `CHROME_BIN` setzen.

Programm und Seite sind mit Unterstützung von KI (Claude) entstanden.
