// Rechnet ein Video direkt im Browser in ein Langzeitfoto um. Nichts verlässt das Gerät.
// Ablauf wie in langzeit.py und sensorhilfe.py, aber einfacher und mit weniger Auflösung:
//   1. Video einmal abspielen und kleine Graubilder merken
//   2. jedes Bild am schärfsten Bild ausrichten, notfalls mit dem Bewegungssensor
//   3. Video noch einmal abspielen und die Grafikeinheit alle Bilder zusammenrechnen lassen
const Langzeit = (() => {
  'use strict';
  const MESSGROESSE = 640, AUSGABE = 1280, MAX_BILDER = 600;    // lange Bildkante in Pixeln, Speichergrenze
  const MIN_PUNKTE = 6, MIN_PERSPEKTIVE = 40, MIN_ANTEIL = 0.2, SICHER_ANTEIL = 0.5, MIN_GEWINN = 0.05;
  const pause = () => new Promise(r => setTimeout(r));

  // ---------- 3x3-Matrizen, zeilenweise als Liste mit 9 Zahlen
  const EINS = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const mal = (a, b) => [0, 3, 6].flatMap(z => [0, 1, 2].map(s => a[z] * b[s] + a[z + 1] * b[s + 3] + a[z + 2] * b[s + 6]));
  const gedreht = m => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
  function invers(m) {
    const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
    return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(x => x / det);
  }
  function wende(m, x, y) {
    const n = m[6] * x + m[7] * y + m[8];
    return [(m[0] * x + m[1] * y + m[2]) / n, (m[3] * x + m[4] * y + m[5]) / n];
  }
  const median = werte => { const w = Float64Array.from(werte).sort(); return w.length ? w[w.length >> 1] : 0; };

  // ---------- Video
  async function oeffne(blob) {
    const v = document.createElement('video');
    if (!v.requestVideoFrameCallback) throw new Error('Dieser Browser kann Videos nicht Bild für Bild lesen. Nimm Chrome.');
    Object.assign(v, { muted: true, playsInline: true, preload: 'auto', src: URL.createObjectURL(blob) });
    await new Promise((ok, nein) => { v.onloadeddata = ok; v.onerror = () => nein(new Error('Dieses Videoformat kann der Browser nicht lesen.')); });
    return v;
  }
  /** Spielt das Video ab und ruft jeBild(Zeit in ms, Anteil) für jedes Einzelbild auf. */
  async function spiele(blob, jeBild) {
    const v = await oeffne(blob);
    try {
      await new Promise((ok, nein) => {
        const weiter = (_, daten) => {
          try { jeBild(v, daten.mediaTime * 1000); } catch (e) { return nein(e); }
          v.requestVideoFrameCallback(weiter);
        };
        v.requestVideoFrameCallback(weiter);
        v.onended = ok; v.onerror = () => nein(new Error('Das Video ließ sich nicht zu Ende lesen.'));
        v.play().catch(nein);
      });
    } finally { v.pause(); URL.revokeObjectURL(v.src); v.removeAttribute('src'); v.load(); }
  }
  const masse = (v, kante) => {
    const f = Math.min(1, kante / Math.max(v.videoWidth, v.videoHeight));
    return [Math.round(v.videoWidth * f), Math.round(v.videoHeight * f)];
  };

  // ---------- Merkmalsbild: auch schwache Strukturen und kleine Lichter werden sichtbar
  function weich(bild, b, h, radius) {         // Mittelwert im Quadrat, erst waagerecht, dann senkrecht
    const n = 2 * radius + 1, zwischen = new Float32Array(b * h), aus = new Float32Array(b * h);
    for (let y = 0; y < h; y++) {
      const z = y * b; let s = bild[z] * (radius + 1);
      for (let x = 0; x < radius; x++) s += bild[z + Math.min(x, b - 1)];
      for (let x = 0; x < b; x++) { s += bild[z + Math.min(x + radius, b - 1)]; zwischen[z + x] = s / n; s -= bild[z + Math.max(x - radius, 0)]; }
    }
    const s = new Float32Array(b);
    for (let y = -radius; y < radius; y++) { const z = Math.min(Math.max(y, 0), h - 1) * b; for (let x = 0; x < b; x++) s[x] += zwischen[z + x]; }
    for (let y = 0; y < h; y++) {
      const neu = Math.min(y + radius, h - 1) * b, alt = Math.max(y - radius, 0) * b, z = y * b;
      for (let x = 0; x < b; x++) { s[x] += zwischen[neu + x]; aus[z + x] = s[x] / n; s[x] -= zwischen[alt + x]; }
    }
    return aus;
  }
  function merkmale(grau, b, h) {
    const n = b * h, stufen = new Uint32Array(256);
    let a = Float32Array.from(grau);
    a = weich(a, b, h, 1);
    for (let i = 0; i < n; i++) stufen[a[i] | 0]++;
    let schwarz = 0; for (let s = 0; (s += stufen[schwarz]) < 0.2 * n;) schwarz++;
    for (let i = 0; i < n; i++) a[i] = Math.sqrt(Math.max(0, (a[i] - schwarz) / 255 - 0.02) + 0.01) - 0.1;
    const r = Math.max(2, Math.round(12 / 850 * Math.max(b, h))), umgebung = weich(weich(a, b, h, r), b, h, r);
    for (let i = 0; i < n; i++) a[i] = Math.min(0.2, Math.max(-0.2, a[i] - umgebung[i]));
    return a;
  }
  function halbiere({ d, b, h }) {
    const B = b >> 1, H = h >> 1, aus = new Float32Array(B * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < B; x++) { const i = 2 * y * b + 2 * x; aus[y * B + x] = (d[i] + d[i + 1] + d[i + b] + d[i + b + 1]) / 4; }
    return { d: aus, b: B, h: H };
  }
  const pyramide = (d, b, h) => { const p = [{ d, b, h }]; for (let i = 0; i < 3; i++) p.push(halbiere(p[i])); return p; };
  function schaerfe(d, b, h) {
    let s = 0;
    for (let y = 1; y < h - 1; y += 2) for (let x = 1, i = y * b + 1; x < b - 1; x += 2, i += 2) { const l = 4 * d[i] - d[i - 1] - d[i + 1] - d[i - b] - d[i + b]; s += l * l; }
    return s;
  }

  // ---------- Ausrichten nach dem Bild
  const R = 7, FENSTER = (2 * R + 1) ** 2;     // Umgebung, an der ein Punkt wiedererkannt wird
  /** Markante Punkte: Ecken, die sich in beide Richtungen unterscheiden, gut verteilt. */
  function ecken({ d, b, h }) {
    const xx = new Float32Array(b * h), yy = new Float32Array(b * h), xy = new Float32Array(b * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * b + 1; x < b - 1; x++, i++) { const gx = d[i + 1] - d[i - 1], gy = d[i + b] - d[i - b]; xx[i] = gx * gx; yy[i] = gy * gy; xy[i] = gx * gy; }
    const A = weich(xx, b, h, 2), C = weich(yy, b, h, 2), B = weich(xy, b, h, 2), alle = [];
    let groesste = 0; const rand = R + 3, guete = i => (A[i] + C[i]) / 2 - Math.hypot((A[i] - C[i]) / 2, B[i]);
    for (let y = rand; y < h - rand; y += 8) for (let x = rand; x < b - rand; x += 8) {
      let beste = 0, ort = 0;
      for (let v = y; v < Math.min(y + 8, h - rand); v++) for (let u = x; u < Math.min(x + 8, b - rand); u++) { const g = guete(v * b + u); if (g > beste) { beste = g; ort = v * b + u; } }
      alle.push([beste, ort % b, Math.floor(ort / b)]); groesste = Math.max(groesste, beste);
    }
    return alle.filter(p => p[0] > 0.03 * groesste).sort((p, q) => q[0] - p[0]).slice(0, 500).map(p => [p[1], p[2]]);
  }
  function lies({ d, b, h }, x, y) {           // Wert zwischen den Pixeln
    const u = x | 0, v = y | 0, fx = x - u, fy = y - v, i = v * b + u;
    return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + b] * (1 - fx) + d[i + b + 1] * fx) * fy;
  }
  /** Merkt sich die Umgebung aller Punkte im Referenzbild auf drei Größenstufen. */
  function vorlagen(pyr, punkte) {
    return [0, 1, 2].map(s => punkte.map(([px, py]) => {
      const e = pyr[s], x0 = (px + 0.5) / 2 ** s - 0.5, y0 = (py + 0.5) / 2 ** s - 0.5;
      if (x0 < R + 2 || y0 < R + 2 || x0 > e.b - R - 4 || y0 > e.h - R - 4) return null;
      const t = new Float32Array(FENSTER), gx = new Float32Array(FENSTER), gy = new Float32Array(FENSTER);
      let a = 0, b = 0, c = 0;
      for (let v = -R, k = 0; v <= R; v++) for (let u = -R; u <= R; u++, k++) {
        const x = x0 + u, y = y0 + v; t[k] = lies(e, x, y);
        gx[k] = (lies(e, x + 1, y) - lies(e, x - 1, y)) / 2; gy[k] = (lies(e, x, y + 1) - lies(e, x, y - 1)) / 2;
        a += gx[k] * gx[k]; b += gx[k] * gy[k]; c += gy[k] * gy[k];
      }
      const det = a * c - b * b;
      return det > 1e-9 ? { t, gx, gy, a: a / det, b: b / det, c: c / det } : null;
    }));
  }
  /** Sucht alle Punkte im neuen Bild. schaetzung: Matrix Referenz -> Bild. Gibt Paare [Bild, Referenz]. */
  function verfolge(pyr, punkte, vorl, schaetzung) {
    const paare = [], w = new Float32Array(FENSTER);
    punkte.forEach(([px, py], n) => {
      let [x, y] = wende(schaetzung, px, py), drin = true, gleich = 0;
      for (let s = 2; s >= 0 && drin; s--) {
        const v = vorl[s][n], e = pyr[s]; if (!v) { if (s) continue; drin = false; break; }
        let u0 = (x + 0.5) / 2 ** s - 0.5, v0 = (y + 0.5) / 2 ** s - 0.5;
        for (let runde = 0; runde < 12; runde++) {
          if (!(u0 > R + 1 && v0 > R + 1 && u0 < e.b - R - 3 && v0 < e.h - R - 3)) { drin = false; break; }
          let ex = 0, ey = 0;
          for (let j = -R, k = 0; j <= R; j++) for (let i = -R; i <= R; i++, k++) { w[k] = lies(e, u0 + i, v0 + j); const f = w[k] - v.t[k]; ex += f * v.gx[k]; ey += f * v.gy[k]; }
          const dx = v.c * ex - v.b * ey, dy = v.a * ey - v.b * ex; u0 -= dx; v0 -= dy;
          if (dx * dx + dy * dy < 4e-4) break;
        }
        x = (u0 + 0.5) * 2 ** s - 0.5; y = (v0 + 0.5) * 2 ** s - 0.5;
        if (!s && drin) {                      // sieht die Umgebung dort wirklich gleich aus?
          let mt = 0, mw = 0, tt = 0, ww = 0, tw = 0;
          for (let k = 0; k < FENSTER; k++) { mt += v.t[k]; mw += w[k]; } mt /= FENSTER; mw /= FENSTER;
          for (let k = 0; k < FENSTER; k++) { const p = v.t[k] - mt, q = w[k] - mw; tt += p * p; ww += q * q; tw += p * q; }
          gleich = tw / Math.sqrt(tt * ww + 1e-12);
        }
      }
      if (drin && gleich > 0.7) paare.push([x, y, px, py]);
    });
    return paare;
  }
  function loese(A, y) {                       // lineares Gleichungssystem nach Gauß
    const n = y.length, M = A.map((z, i) => [...z, y[i]]);
    for (let i = 0; i < n; i++) {
      let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
      if (Math.abs(M[p][i]) < 1e-12) return null;
      [M[i], M[p]] = [M[p], M[i]];
      for (let k = 0; k < n; k++) if (k !== i) { const f = M[k][i] / M[i][i]; for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j]; }
    }
    return M.map((z, i) => z[n] / z[i]);
  }
  /** Beste Matrix für alle Paare: Schieben, Drehen, Größe (perspektive = false) oder mit Perspektive. */
  function passe(paare, perspektive) {
    const n = paare.length, mx = [0, 1, 2, 3].map(k => paare.reduce((s, p) => s + p[k], 0) / n), g = 100;
    const f = perspektive ? 8 : 4, A = Array.from({ length: f }, () => new Array(f).fill(0)), r = new Array(f).fill(0);
    const nimm = (z, ziel) => { for (let i = 0; i < f; i++) { r[i] += z[i] * ziel; for (let j = 0; j < f; j++) A[i][j] += z[i] * z[j]; } };
    for (const p of paare) {
      const x = (p[0] - mx[0]) / g, y = (p[1] - mx[1]) / g, u = (p[2] - mx[2]) / g, v = (p[3] - mx[3]) / g;
      if (perspektive) { nimm([x, y, 1, 0, 0, 0, -u * x, -u * y], u); nimm([0, 0, 0, x, y, 1, -v * x, -v * y], v); }
      else { nimm([x, -y, 1, 0], u); nimm([y, x, 0, 1], v); }
    }
    const l = loese(A, r); if (!l) return null;
    const innen = perspektive ? [...l, 1] : [l[0], -l[1], l[2], l[1], l[0], l[3], 0, 0, 1];
    return mal([g, 0, mx[2], 0, g, mx[3], 0, 0, 1], mal(innen, [1 / g, 0, -mx[0] / g, 0, 1 / g, -mx[1] / g, 0, 0, 1]));
  }
  const abstand = (m, p) => { const [x, y] = wende(m, p[0], p[1]); return Math.hypot(x - p[2], y - p[3]); };
  /** RANSAC: die Bewegung finden, der die meisten Punkte folgen. Autos fallen dabei heraus. */
  function bewegung(paare, b, h) {
    if (paare.length < MIN_PUNKTE) return null;
    let saat = 1, beste = [];                  // fester Zufall, damit jedes Mal dasselbe herauskommt
    const zufall = () => (saat = saat * 48271 % 2147483647) % paare.length;
    for (let i = 0; i < 150; i++) {
      const p = paare[zufall()], q = paare[zufall()];
      if (Math.hypot(p[2] - q[2], p[3] - q[3]) < 20) continue;
      const m = passe([p, q], false); if (!m) continue;
      const gut = paare.filter(x => abstand(m, x) < 3);
      if (gut.length > beste.length) beste = gut;
    }
    if (beste.length < MIN_PUNKTE || beste.length < 0.4 * paare.length) return null;
    const m = passe(beste, false); if (!m) return null;
    const diagonale = Math.hypot(b, h), groesse = Math.hypot(m[0], m[3]), winkel = Math.abs(Math.atan2(m[3], m[0]));
    const streuung = liste => { const s = [2, 3].map(k => { const mw = liste.reduce((a, p) => a + p[k], 0) / liste.length; return liste.reduce((a, p) => a + (p[k] - mw) ** 2, 0) / liste.length; }); return Math.sqrt(s[0] + s[1]) / diagonale; };
    if (groesse < 0.9 || groesse > 1.1 || winkel > 0.35 || streuung(beste) < 0.05) return null;
    // Kippt das Handy, ändert sich auch die Perspektive. Nur nutzen, wenn viele Punkte das zeigen.
    if (beste.length >= MIN_PERSPEKTIVE) {
      let gut = beste, p = null;
      for (let i = 0; i < 4 && gut.length >= MIN_PERSPEKTIVE; i++) { p = passe(gut, true); if (!p) break; gut = paare.filter(x => abstand(p, x) < 1.5); }
      if (p && gut.length >= MIN_PERSPEKTIVE && streuung(gut) >= 0.15) {
        const weit = Math.max(...[[0, 0], [b, 0], [0, h], [b, h]].map(([x, y]) => { const s = wende(p, x, y), t = wende(m, x, y); return Math.hypot(s[0] - t[0], s[1] - t[1]); }));
        if (weit < 0.06 * diagonale) return { m: p, treffer: gut.length };
      }
    }
    return { m, treffer: beste.length };
  }
  /** Grobe Suche im Achtelbild, wenn der Anschluss verloren ging. */
  function grob(ref, bild) {
    let beste = -Infinity, ort = [0, 0]; const W = 14;
    for (let dy = -W; dy <= W; dy++) for (let dx = -W; dx <= W; dx++) {
      let s = 0, n = 0;
      for (let y = Math.max(0, -dy); y < Math.min(ref.h, ref.h - dy); y++) for (let x = Math.max(0, -dx); x < Math.min(ref.b, ref.b - dx); x++) { s += ref.d[y * ref.b + x] * bild.d[(y + dy) * ref.b + x + dx]; n++; }
      s /= Math.sqrt(n) * Math.sqrt(ref.b * ref.h); if (s > beste) { beste = s; ort = [dx, dy]; }
    }
    return [1, 0, 8 * ort[0], 0, 1, 8 * ort[1], 0, 0, 1];
  }
  async function richteAus(graue, b, h, melde) {
    // Referenz: das schärfste Bild aus der Mitte des Videos
    let ref = graue.length >> 1, best = -1;
    const von = Math.floor(graue.length / 4), bis = Math.ceil(graue.length * 3 / 4);
    for (let i = von; i < bis; i += Math.max(1, (bis - von) >> 5)) { const s = schaerfe(merkmale(graue[i], b, h), b, h); if (s > best) { best = s; ref = i; } }
    const pyrRef = pyramide(merkmale(graue[ref], b, h), b, h), punkte = ecken(pyrRef[0]), vorl = vorlagen(pyrRef, punkte);
    const matrizen = new Array(graue.length).fill(null); matrizen[ref] = EINS;
    let fertig = 0;
    for (const richtung of [1, -1]) {
      let letzte = EINS;                       // Referenz -> Bild, vom Nachbarbild übernommen
      for (let i = ref + richtung; i >= 0 && i < graue.length; i += richtung) {
        const pyr = pyramide(merkmale(graue[i], b, h), b, h);
        let e = bewegung(verfolge(pyr, punkte, vorl, letzte), b, h);
        if (!e || e.treffer < 0.3 * punkte.length) { const f = bewegung(verfolge(pyr, punkte, vorl, grob(pyrRef[3], pyr[3])), b, h); if (f && f.treffer > (e?.treffer ?? 0)) e = f; }
        if (e) { matrizen[i] = e.m; letzte = invers(e.m); }
        if (++fertig % 8 === 0) { melde(fertig / graue.length); await pause(); }
      }
    }
    return { matrizen, ref };
  }

  // ---------- Wie gut passen zwei Bilder aufeinander?
  /** Halbe Größe, schwache Strukturen und helle Lichter zählen gleich viel. */
  function fuerVergleich(grau, b, h) {
    const k = halbiere({ d: merkmale(grau, b, h), b, h }), um = weich(weich(k.d.map(x => x * x), k.b, k.h, 5), k.b, k.h, 5);
    for (let j = 0; j < k.d.length; j++) { const u = Math.sqrt(Math.max(0, um[j])) + 0.01; k.d[j] = Math.min(2, Math.max(-2, k.d[j] / u)) * Math.min(1, u / 0.02); }
    return k;
  }
  /** Ähnlichkeit, 1 = gleich. m: Matrix von p nach q. */
  function aehnlich(p, q, m, schritt = 3) {
    const { b, h } = p, rand = Math.round(Math.max(b, h) / 12); let pq = 0, pp = 0, qq = 0;
    for (let y = rand; y < h - rand; y += schritt) for (let x = rand; x < b - rand; x += schritt) {
      const n = m[6] * x + m[7] * y + m[8], u = (m[0] * x + m[1] * y + m[2]) / n, v = (m[3] * x + m[4] * y + m[5]) / n, a = p.d[y * b + x];
      if (!(u >= 0 && v >= 0 && u < b - 1 && v < h - 1)) continue;
      const c = lies(q, u, v); pq += a * c; pp += a * a; qq += c * c;
    }
    return pq / Math.sqrt(pp * qq + 1e-9);
  }
  const HALB = [0.5, 0, -0.25, 0, 0.5, -0.25, 0, 0, 1], DOPPELT = invers(HALB);     // Pixelmitten beachten
  /** Passen die Bilder nach dem Ausrichten besser zur Referenz als ohne? Sonst war es ein Irrtum. */
  function gewinn(graue, matrizen, ref, b, h) {
    const alle = matrizen.map((m, i) => m && i !== ref ? i : -1).filter(i => i >= 0), schritt = Math.max(1, alle.length / 40), vorbild = fuerVergleich(graue[ref], b, h), g = [];
    for (let k = 0; k < alle.length; k += schritt) {
      const i = alle[Math.floor(k)], bild = fuerVergleich(graue[i], b, h);
      g.push(aehnlich(vorbild, bild, mal(HALB, mal(invers(matrizen[i]), DOPPELT)), 2) - aehnlich(vorbild, bild, EINS, 2));
    }
    return median(g);
  }

  // ---------- Bewegungssensor (siehe sensorhilfe.py)
  const ACHSEN = { 'portrait-primary': [1, 0, 0, 0, -1, 0, 0, 0, -1], 'portrait-secondary': [-1, 0, 0, 0, 1, 0, 0, 0, -1],
    'landscape-primary': [0, -1, 0, -1, 0, 0, 0, 0, -1], 'landscape-secondary': [0, 1, 0, 1, 0, 0, 0, 0, -1] };
  const drehe = (m, v) => [0, 3, 6].map(z => m[z] * v[0] + m[z + 1] * v[1] + m[z + 2] * v[2]);
  function drehmatrix([x, y, z]) {
    const w = Math.hypot(x, y, z); if (w < 1e-12) return EINS;
    x /= w; y /= w; z /= w; const s = Math.sin(w), c = Math.cos(w), t = 1 - c;
    return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
  }
  function drehvektor(m) {
    const w = Math.acos(Math.min(1, Math.max(-1, (m[0] + m[4] + m[8] - 1) / 2))), f = w < 1e-6 ? 0.5 : w / (2 * Math.sin(w));
    return [(m[7] - m[5]) * f, (m[2] - m[6]) * f, (m[3] - m[1]) * f];
  }
  class Sensor {
    constructor(daten) {
      const achsen = ACHSEN[daten.ausrichtung] ?? ACHSEN['portrait-primary'];
      const saubere = liste => (liste ?? []).filter((z, i, a) => z.length === 4 && z.every(Number.isFinite) && (!i || z[0] > a[i - 1][0])).map(([t, ...w]) => [t - daten.beginn_ms, drehe(achsen, w)]);
      const g = saubere(daten.gyro); this.brauchbar = g.length >= 60;
      if (!this.brauchbar) return;
      if (Math.abs(g[0][0]) > 10_000) { const t = g[0][0]; g.forEach(z => { z[0] -= t; }); }     // ältere Aufnahmen: andere Uhr
      this.zeit = g.map(z => z[0]); this.lage = [EINS];
      for (let i = 1; i < g.length; i++) { const f = (g[i][0] - g[i - 1][0]) / 1000 * Math.PI / 360; this.lage.push(mal(this.lage[i - 1], drehmatrix([0, 1, 2].map(k => (g[i][1][k] + g[i - 1][1][k]) * f)))); }
      this.versatz = 0; this.brennweite = 0.8; this.schwerkraft = this.richteAuf(saubere(daten.beschleunigung));
    }
    richteAuf(kraft) {                         // „oben“ soll immer gleich bleiben
      const z = this.zeit;
      if (kraft.length < 60 || kraft[0][0] > z[0] + 500 || kraft[kraft.length - 1][0] < z[z.length - 1] - 500) return false;
      let j = 0;
      const oben = z.map((t, i) => {
        while (j < kraft.length - 2 && kraft[j + 1][0] < t) j++;
        const a = Math.min(1, Math.max(0, (t - kraft[j][0]) / (kraft[j + 1][0] - kraft[j][0])));
        return drehe(this.lage[i], [0, 1, 2].map(k => kraft[j][1][k] * (1 - a) + kraft[j + 1][1][k] * a));
      });
      const glatt = z.map(t => {
        const s = [0, 0, 0]; let n = 0;
        for (let i = 0; i < z.length; i++) { const w = Math.exp(-0.5 * ((z[i] - t) / 1500) ** 2); n += w; for (let k = 0; k < 3; k++) s[k] += w * oben[i][k]; }
        return s.map(x => x / n);
      });
      const laenge = glatt.map(v => Math.hypot(...v)); if (Math.abs(median(laenge) - 9.81) > 1.5 || Math.max(...laenge) - Math.min(...laenge) > 2) return false;
      const eins = v => { const l = Math.hypot(...v); return v.map(x => x / l); }, mittel = eins([0, 1, 2].map(k => glatt.reduce((s, v, i) => s + v[k] / laenge[i], 0)));
      const achsen = glatt.map(v => { const [a, b, c] = eins(v), [p, q, r] = mittel; return [b * r - c * q, c * p - a * r, a * q - b * p]; });
      if (Math.max(...achsen.map(a => Math.hypot(...a))) > 0.17) return false;
      this.lage = this.lage.map((m, i) => mal(drehmatrix(achsen[i]), m)); return true;
    }
    bei(ms) {
      const z = this.zeit; let a = 1, b = z.length - 1;
      while (a < b) { const m = (a + b) >> 1; if (z[m] < ms) a = m + 1; else b = m; }
      const f = Math.min(1, Math.max(0, (ms - z[a - 1]) / (z[a] - z[a - 1])));
      return mal(this.lage[a - 1], drehmatrix(drehvektor(mal(gedreht(this.lage[a - 1]), this.lage[a])).map(x => x * f)));
    }
    static zwischen(a, b, f, breite, hoehe) {  // Matrix: Bild mit Lage b -> Bild mit Lage a
      const x = breite / 2 - 0.5, y = hoehe / 2 - 0.5;
      return mal([f, 0, x, 0, f, y, 0, 0, 1], mal(mal(gedreht(a), b), [1 / f, 0, -x / f, 0, 1 / f, -y / f, 0, 0, 1]));
    }
    wackeln(kante) {                           // typische Bildbewegung in einer halben Sekunde
      const w = []; for (let t = this.zeit[0]; t < this.zeit[this.zeit.length - 1] - 500; t += 250) w.push(drehvektor(mal(gedreht(this.bei(t)), this.bei(t + 500))));
      const x = median(w.map(v => v[0])), y = median(w.map(v => v[1])); return median(w.map(v => Math.hypot(v[0] - x, v[1] - y))) * 0.8 * kante;
    }
    /** Sucht Zeitversatz und Brennweite: Zurückgedrehte Bildpaare müssen aufeinanderpassen. */
    async abgleich(graue, zeiten, b, h, melde) {
      const paare = [];
      for (const ms of [300, 1000]) {
        let letzte = zeiten.length - 1; while (letzte > 0 && zeiten[letzte] > zeiten[zeiten.length - 1] - ms) letzte--;
        for (let i = 0, alt = -1; i < 60; i++) { const a = Math.round(i * letzte / 59), c = zeiten.findIndex(t => t >= zeiten[a] + ms); if (a !== alt && c > 0) paare.push([a, c]); alt = a; }
      }
      if (paare.length < 20) return false;
      const bilder = new Map(); let B, H;
      for (const i of new Set(paare.flat())) {
        const k = fuerVergleich(graue[i], b, h); [B, H] = [k.b, k.h]; bilder.set(i, k); if (bilder.size % 10 === 0) await pause();
      }
      const passung = (versatz, f, jedes = 1) => {
        const lagen = new Map(), hole = i => { if (!lagen.has(i)) lagen.set(i, this.bei(zeiten[i] + versatz)); return lagen.get(i); };
        let s = 0, n = 0;
        for (let i = 0; i < paare.length; i += jedes, n++) { const [a, c] = paare[i]; s += aehnlich(bilder.get(a), bilder.get(c), invers(Sensor.zwischen(hole(a), hole(c), f * Math.max(B, H), B, H))); }
        return s / n;
      };
      const versaetze = [], werte = [];
      for (let v = -1500; v <= 1500; v += 20) { versaetze.push(v); werte.push(passung(v, 0.8, 3)); if (v % 100 === 0) { melde((v + 1500) / 3000); await pause(); } }
      const hoechste = Math.max(...werte); let versatz = versaetze[werte.indexOf(hoechste)], f = 0.8;
      this.deutlich = hoechste - Math.max(...werte.filter((_, i) => Math.abs(versaetze[i] - versatz) > 150));
      for (const [dv, df] of [[10, 0.08], [5, 0.04], [2, 0.02]]) for (let runde = 0; runde < 3; runde++) {
        let neu = [-1];
        for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) { const x = f + j * df; if (x > 0.55 && x < 1.3) { const g = passung(versatz + i * dv, x); if (g > neu[0]) neu = [g, versatz + i * dv, x]; } }
        await pause(); if (neu[1] === versatz && neu[2] === f) break; [, versatz, f] = neu;
      }
      const ohne = paare.reduce((s, [a, c]) => s + aehnlich(bilder.get(a), bilder.get(c), EINS), 0) / paare.length;
      this.versatz = versatz; this.brennweite = f;
      return this.deutlich >= 0.1 && passung(versatz, f) > ohne;
    }
    matrizen(zeiten, b, h) {
      const bezug = this.bei(zeiten[zeiten.length >> 1] + this.versatz);
      return zeiten.map(t => Sensor.zwischen(bezug, this.bei(t + this.versatz), this.brennweite * Math.max(b, h), b, h));
    }
  }

  // ---------- Entscheiden, womit ausgerichtet wird
  async function plane(graue, zeiten, b, h, daten, melde) {
    const { matrizen, ref } = await richteAus(graue, b, h, melde);
    const gut = matrizen.filter(Boolean), anteil = gut.length / graue.length, x = b / 2, y = h / 2;
    const weg = median(gut.map(m => { const [u, v] = wende(m, x, y); return Math.hypot(u - x, v - y); }));
    const ruhig = { verfahren: 'keins', text: 'Das Handy stand still, darum war kein Ausrichten nötig.', matrizen: graue.map(() => EINS) };
    if (anteil < SICHER_ANTEIL && daten) {
      const s = new Sensor(daten);
      if (s.brauchbar) {
        if (s.wackeln(Math.max(b, h)) < 0.75) return ruhig;
        if (await s.abgleich(graue, zeiten, b, h, melde)) return { verfahren: 'sensor', text: `Mit dem Bewegungssensor ausgerichtet${s.schwerkraft ? ' (mit Schwerkraft)' : ''}, weil zu wenig feste Punkte zu sehen waren.`, matrizen: s.matrizen(zeiten, b, h), sensor: s };
      }
    }
    if (anteil < MIN_ANTEIL) return { ...ruhig, text: 'Zu wenig feste Punkte im Bild, darum nicht ausgerichtet. Das passt nur, wenn das Handy still stand.' };
    if (anteil > 0.9 ? weg < 0.75 : gewinn(graue, matrizen, ref, b, h) < MIN_GEWINN) return ruhig;
    return { verfahren: 'bild', text: 'Nach festen Punkten im Bild ausgerichtet.', matrizen };
  }

  // ---------- Zusammenrechnen auf der Grafikeinheit
  const ECKPUNKTE = `#version 300 es
    void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }`;
  const PUNKTE = `#version 300 es
    precision highp float;
    uniform sampler2D bild, alteSumme, altesMaximum, alteQuadrate;
    uniform mat3 zurueck; uniform vec2 messung, ausgabe; uniform vec3 schwarz;
    layout(location = 0) out vec4 summe; layout(location = 1) out vec4 maximum; layout(location = 2) out vec4 quadrate;
    void main() {
      ivec2 hier = ivec2(gl_FragCoord.xy);
      summe = texelFetch(alteSumme, hier, 0); maximum = texelFetch(altesMaximum, hier, 0); quadrate = texelFetch(alteQuadrate, hier, 0);
      vec3 ort = zurueck * vec3(gl_FragCoord.xy / ausgabe * messung - 0.5, 1.0);
      vec2 uv = (ort.xy / ort.z + 0.5) / messung, rand = 1.0 / messung;
      if (any(lessThan(uv, rand)) || any(greaterThan(uv, 1.0 - rand))) return;
      vec3 c = texture(bild, uv).rgb;          // sRGB -> Lichtmenge, Grauschleier abziehen
      c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
      c = max(c - schwarz, 0.0);
      summe += vec4(c, 1.0); maximum = max(maximum, vec4(c, 1.0)); quadrate += vec4(c * c, 1.0);
    }`;
  function baueRechner(B, H, b, h) {
    const leinwand = document.createElement('canvas'), gl = leinwand.getContext('webgl2', { antialias: false });
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('Die Grafikeinheit dieses Geräts kann das nicht rechnen.');
    const prog = gl.createProgram();
    for (const [art, code] of [[gl.VERTEX_SHADER, ECKPUNKTE], [gl.FRAGMENT_SHADER, PUNKTE]]) { const s = gl.createShader(art); gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(prog, s); }
    gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('Rechenprogramm fehlerhaft: ' + gl.getProgramInfoLog(prog));
    gl.useProgram(prog); const wo = n => gl.getUniformLocation(prog, n);
    const textur = filter => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
    const PLAETZE = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2];
    const speicher = [0, 1].map(() => {        // abwechselnd lesen und schreiben
      const rahmen = gl.createFramebuffer(), t = PLAETZE.map(() => { const x = textur(gl.NEAREST); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, B, H); return x; });
      gl.bindFramebuffer(gl.FRAMEBUFFER, rahmen); PLAETZE.forEach((p, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, p, gl.TEXTURE_2D, t[i], 0)); gl.drawBuffers(PLAETZE);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Zu wenig Grafikspeicher.');
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); return { rahmen, t };
    });
    const eingang = textur(gl.LINEAR);
    ['bild', 'alteSumme', 'altesMaximum', 'alteQuadrate'].forEach((n, i) => gl.uniform1i(wo(n), i));
    gl.uniform2f(wo('messung'), b, h); gl.uniform2f(wo('ausgabe'), B, H); gl.viewport(0, 0, B, H);
    let ziel = 0;
    return {
      dazu(video, m, schwarz) {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, eingang); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
        speicher[1 - ziel].t.forEach((t, i) => { gl.activeTexture(gl.TEXTURE1 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
        gl.uniformMatrix3fv(wo('zurueck'), false, gedreht(invers(m))); gl.uniform3fv(wo('schwarz'), schwarz);
        gl.bindFramebuffer(gl.FRAMEBUFFER, speicher[ziel].rahmen); gl.drawArrays(gl.TRIANGLES, 0, 3); ziel = 1 - ziel;
      },
      hole() {
        gl.bindFramebuffer(gl.FRAMEBUFFER, speicher[1 - ziel].rahmen);
        const aus = PLAETZE.map(p => { const w = new Float32Array(B * H * 4); gl.readBuffer(p); gl.readPixels(0, 0, B, H, gl.RGBA, gl.FLOAT, w); return w; });
        if (gl.isContextLost()) throw new Error('Der Grafikspeicher ging verloren. Versuche ein kürzeres Video.');
        gl.getExtension('WEBGL_lose_context')?.loseContext(); return aus;
      },
    };
  }

  // ---------- Entwickeln: aus Lichtmengen wird ein Bild
  const KURVE = Uint8ClampedArray.from({ length: 4097 }, (_, i) => { const x = i / 4096; return 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055) + 0.5; });
  const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const x = i / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  const anteilswert = (werte, p) => { const w = Float32Array.from(werte).sort(); return w[Math.min(w.length - 1, Math.floor(p * w.length))]; };
  class Bild {
    constructor(daten, B, H) {
      Object.assign(this, { B, H }); [this.summe, this.maximum, this.quadrate] = daten;
      // Ränder weglassen, die nur wenige Einzelbilder abdecken
      let voll = 0; for (let i = 3; i < this.summe.length; i += 4) voll = Math.max(voll, this.summe[i]);
      const genug = (x, y) => this.summe[4 * (y * B + x) + 3] >= 0.5 * voll;
      const zeile = y => { let n = 0; for (let x = 0; x < B; x += 4) n += genug(x, y); return n > 0.9 * B / 4; }, spalte = x => { let n = 0; for (let y = 0; y < H; y += 4) n += genug(x, y); return n > 0.9 * H / 4; };
      let [o, u, l, r] = [0, H - 1, 0, B - 1];
      while (o < u && !zeile(o)) o++; while (u > o && !zeile(u)) u--; while (l < r && !spalte(l)) l++; while (r > l && !spalte(r)) r--;
      this.schnitt = u - o < H / 4 || r - l < B / 4 ? [0, 0, B, H] : [l, o, r - l + 1, u - o + 1];
    }
    /** art: foto (natürlich), spuren (hellster Wert) oder mittel (Durchschnitt) */
    zeichne(leinwand, art, helligkeit = 1) {
      const { B } = this, [l, o, b, h] = this.schnitt, licht = new Float32Array(b * h * 3);
      for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < b; x++) {
        const i = 4 * ((y + o) * B + x + l), n = this.summe[i + 3] || 1;
        for (let c = 0; c < 3; c++) licht[k++] = art === 'spuren' ? this.maximum[i + c] : art === 'mittel' ? this.summe[i + c] / n : Math.sqrt(this.quadrate[i + c] / n);
      }
      if (art === 'foto') this.hebeAn(licht);
      leinwand.width = b; leinwand.height = h;
      const stift = leinwand.getContext('2d'), bild = stift.createImageData(b, h);
      for (let i = 0, k = 0; k < licht.length; i += 4) { for (let c = 0; c < 3; c++) bild.data[i + c] = KURVE[Math.min(4096, licht[k++] * helligkeit * 4096) | 0]; bild.data[i + 3] = 255; }
      stift.putImageData(bild, 0, 0);
    }
    hebeAn(licht) {                            // dunkle Bilder aufhellen, ohne dass Lichter ausfressen
      const probe = [[], [], []], hell = [];
      const messe = () => { hell.length = 0; for (let k = 0; k < licht.length; k += 51) hell.push(Math.max(licht[k], licht[k + 1], licht[k + 2])); return anteilswert(hell, 0.97); };
      if (messe() > 0.25) return;
      for (let k = 0; k < licht.length; k += 51) for (let c = 0; c < 3; c++) probe[c].push(licht[k + c]);
      const schwarz = probe.map(p => Math.min(0.02, anteilswert(p, 0.25)));
      for (let k = 0; k < licht.length; k++) licht[k] = Math.max(0, licht[k] - schwarz[k % 3]);
      const f = Math.min(1.5 / Math.max(messe(), 1e-6), 60);
      for (let k = 0; k < licht.length; k += 3) { const m = f * Math.max(licht[k], licht[k + 1], licht[k + 2]), g = f * (1 + m / 25) / (1 + m); for (let c = 0; c < 3; c++) licht[k + c] *= g; }
    }
  }

  // ---------- Alles zusammen
  /** video: Datei oder Blob, daten: Inhalt der Sensordatei oder null, melde(Text, Anteil 0 bis 1) */
  async function rechne(video, daten, melde = () => {}) {
    const graue = [], zeiten = [], schwarz = [];
    let b, h, B, H, stift, dauer = 0, bildnummer = -1, letzteZeit = -1, schritt = 1, ausgeduennt = false;
    await spiele(video, (v, ms) => {
      if (!stift) {
        [b, h] = masse(v, MESSGROESSE); [B, H] = masse(v, AUSGABE); dauer = Number.isFinite(v.duration) ? v.duration * 1000 : 15000;
        const l = document.createElement('canvas'); l.width = b; l.height = h; stift = l.getContext('2d', { willReadFrequently: true });
      }
      if (ms <= letzteZeit) return;
      letzteZeit = ms; bildnummer++;
      if (bildnummer % schritt) return;
      if (graue.length >= MAX_BILDER) {
        for (const liste of [graue, zeiten, schwarz]) {
          for (let i = 0; i < liste.length / 2; i++) liste[i] = liste[i * 2];
          liste.length = Math.ceil(liste.length / 2);
        }
        schritt *= 2; ausgeduennt = true;
        if (bildnummer % schritt) return;
      }
      stift.drawImage(v, 0, 0, b, h);
      const p = stift.getImageData(0, 0, b, h).data, g = new Uint8Array(b * h), st = [0, 1, 2].map(() => new Uint32Array(256));
      for (let i = 0, k = 0; k < g.length; i += 4, k++) { const r = p[i], gr = p[i + 1], bl = p[i + 2]; g[k] = r > gr ? (r > bl ? r : bl) : (gr > bl ? gr : bl); if (!(k & 15)) { st[0][r]++; st[1][gr]++; st[2][bl]++; } }
      const n = g.length / 16; schwarz.push(st.map(s => { let w = 0; for (let z = 0; (z += s[w]) < 0.2 * n && w < 255;) w++; return Math.min(0.02, LINEAR[w]); }));
      graue.push(g); zeiten.push(ms); melde('Bilder lesen', 0.35 * Math.min(1, ms / dauer));
    });
    if (graue.length < 5) throw new Error('Im Video sind zu wenige Bilder.');
    const plan = await plane(graue, zeiten, b, h, daten, a => melde('Bewegung messen', 0.35 + 0.3 * a));
    graue.length = 0;
    async function stapele(matrizen, von, bis) {
      const rechner = baueRechner(B, H, b, h); let benutzt = 0;
      const nummer = new Map(zeiten.map((t, i) => [Math.round(t * 2), i]));
      await spiele(video, (v, ms) => {
        const k = Math.round(ms * 2), i = nummer.get(k) ?? nummer.get(k - 1) ?? nummer.get(k + 1);
        if (i === undefined || !matrizen[i]) return;
        nummer.delete(Math.round(zeiten[i] * 2));
        rechner.dazu(v, matrizen[i], schwarz[i]); benutzt++; melde('Belichten', von + (bis - von) * i / zeiten.length);
      });
      if (!benutzt) throw new Error('Kein Bild konnte benutzt werden.');
      const bild = new Bild(rechner.hole(), B, H); bild.benutzt = benutzt; return bild;
    }
    const bild = await stapele(plan.matrizen, 0.65, 1);
    return { bild, gesamt: zeiten.length, zeiten, plan, masse: [b, h], ausgeduennt, ohneAusrichten: () => stapele(zeiten.map(() => EINS), 0, 1) };
  }
  return { rechne, plane, Sensor };
})();
