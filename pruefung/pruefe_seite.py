#!/usr/bin/env python3
"""Prüft die Webseite vor dem Veröffentlichen. Aufruf: python3 pruefung/pruefe_seite.py webseite"""
import json
import re
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path


class Leser(HTMLParser):
    """Sammelt Verweise, Sprungmarken und JavaScript aus der HTML-Datei."""

    def __init__(self):
        super().__init__()
        self.verweise, self.ids, self.skripte, self.im_skript = [], [], [], False

    def handle_starttag(self, tag, attribute):
        werte = dict(attribute)
        # Links zum Anklicken dürfen auf fremde Seiten zeigen, geladen wird von dort nichts.
        nur_link = tag == "a" and re.match(r"https://", werte.get("href") or "")
        self.verweise += [werte[k] for k in ("src", "href", "poster") if werte.get(k) and not nur_link]
        if werte.get("id"):
            self.ids.append(werte["id"])
        if tag == "script":
            self.im_skript = True
            self.skripte.append("")

    def handle_endtag(self, tag):
        if tag == "script":
            self.im_skript = False

    def handle_data(self, text):
        if self.im_skript:
            self.skripte[-1] += text


def pruefe(ordner):
    fehler = []
    html = (ordner / "index.html").read_text(encoding="utf-8")
    dienst = (ordner / "sw.js").read_text(encoding="utf-8")
    manifest = json.loads((ordner / "manifest.webmanifest").read_text(encoding="utf-8"))
    leser = Leser()
    leser.feed(html)

    # Alle Dateien, die irgendwo genannt werden, müssen da sein.
    genannt = set(leser.verweise) | {i["src"] for i in manifest["icons"]}
    genannt |= set(re.findall(r"'((?:bilder/)?[\w.-]+\.(?:webp|png|webmanifest|js))'", html + dienst))
    stufen = re.search(r"STUFEN = (\d+)", html)
    im_lager = re.search(r"length: (\d+)", dienst)
    if not stufen or not im_lager or stufen[1] != im_lager[1]:
        fehler.append("Zahl der Reglerbilder in index.html und sw.js ist verschieden")
    genannt |= {f"bilder/spur_{i:02}.webp" for i in range(int(stufen[1]) if stufen else 0)}
    for ziel in sorted(genannt):
        if ziel.startswith("#"):
            if ziel[1:] not in leser.ids:
                fehler.append(f"Sprungmarke fehlt: {ziel}")
        elif re.match(r"[a-z]+:|//", ziel):
            fehler.append(f"Verweis auf fremden Server: {ziel}")
        elif ziel.startswith("/"):
            fehler.append(f"Absoluter Pfad, geht in einem Unterordner nicht: {ziel}")
        elif not (ordner / ziel).is_file():
            fehler.append(f"Datei fehlt: {ziel}")
    fehler += [f"id doppelt: {i}" for i in sorted({i for i in leser.ids if leser.ids.count(i) > 1})]

    # JavaScript nur auf Schreibfehler prüfen, nicht ausführen.
    dateien = [(d.name, d.read_text(encoding="utf-8")) for d in sorted(ordner.glob("*.js"))]
    for name, code in dateien + [(f"Skript {i}", s) for i, s in enumerate(leser.skripte, 1)]:
        lauf = subprocess.run(["node", "--check", "-"], input=code, text=True, capture_output=True)
        if lauf.returncode:
            fehler.append(f"JavaScript-Fehler in {name}:\n{lauf.stderr.strip()}")
    return fehler


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    probleme = pruefe(Path(sys.argv[1]))
    for problem in probleme:
        print("FEHLER:", problem)
    print("Seite in Ordnung." if not probleme else f"{len(probleme)} Problem(e) gefunden.")
    sys.exit(bool(probleme))
