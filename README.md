# camera_obscura

Webseite zum Projekt „Langzeitfoto aus dem Handyvideo“ für Jugend forscht 2027.

- `webseite/` ist die Seite selbst. Nur dieser Ordner wird veröffentlicht.
- `pruefung/pruefe_seite.py` prüft vor jeder Veröffentlichung, ob Dateien fehlen, Pfade stimmen und das JavaScript fehlerfrei lesbar ist.
- `.github/workflows/webseite.yml` prüft jede Änderung und veröffentlicht den Zweig `main` auf GitHub Pages.

Einmalig auf GitHub einstellen: **Settings → Pages → Build and deployment → Source: GitHub Actions**.

Vor dem Hochladen selbst prüfen (braucht Python und Node.js):

```bash
python3 pruefung/pruefe_seite.py webseite
```

Programm und Seite sind mit Unterstützung von KI (Claude) entstanden.
