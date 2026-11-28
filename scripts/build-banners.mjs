/**
 * Kategorie-Banner automatisch aus den Gerichtefotos zusammensetzen.
 *
 * Für jede Kategorie entsteht src/assets/images/banners/<kategorie>.jpg:
 *   Speisen 3 Fotos, Getränke 4 Fotos nebeneinander. Empfehlungen (⭐) kommen zuerst,
 *   der Rest wird gleichmäßig über die Liste verteilt (damit nicht zweimal fast dasselbe Bild erscheint).
 * Wird ein Foto im Admin ausgetauscht, passt sich das Banner beim nächsten Speichern/Veröffentlichen/Build an.
 * Ein im Admin gesetztes „صورة القسم" (Kategoriebild) hat Vorrang – dann wird kein Banner verwendet.
 *
 * Aufruf: node scripts/build-banners.mjs  (läuft automatisch bei npm run build, npm run dev/admin und beim Veröffentlichen)
 */
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MENU_DIR = join(ROOT, 'src/content/menu');
const OUT_DIR = join(ROOT, 'src/assets/images/banners');

const WIDTH = 3480;
const HEIGHT = 1000;
const GAP = 10;
const BG = { r: 20, g: 12, b: 8 };

const abs = (p) => join(ROOT, p.replace(/^\//, ''));
const hashOf = (p) => (existsSync(abs(p)) ? createHash('sha1').update(readFileSync(abs(p))).digest('hex') : null);

/** Bilder, die bei mehreren Gerichten identisch sind (Platzhalter), kommen nicht ins Banner. */
function placeholderHashes(allDishes) {
  const count = new Map();
  for (const d of allDishes) if (d.image) { const h = hashOf(d.image); if (h) count.set(h, (count.get(h) ?? 0) + 1); }
  return new Set([...count].filter(([, n]) => n >= 3).map(([h]) => h));
}

function pick(dishes, count, skip) {
  const seen = new Set();
  const withImg = dishes
    .map((d, i) => ({ d, i, h: d.image && !d.hidden ? hashOf(d.image) : null }))
    .filter(({ h }) => h && !skip.has(h) && !seen.has(h) && seen.add(h));
  const rec = withImg.filter(({ d }) => d.recommended).slice(0, count);
  const rest = withImg.filter((x) => !rec.includes(x));
  const need = Math.min(count - rec.length, rest.length);
  const spread = [];
  for (let k = 0; k < need; k++) {
    const idx = need === 1 ? Math.floor((rest.length - 1) / 2) : Math.round((k * (rest.length - 1)) / (need - 1));
    if (!spread.includes(rest[idx])) spread.push(rest[idx]);
  }
  return [...rec, ...spread].sort((a, b) => a.i - b.i).map(({ d }) => join(ROOT, d.image.replace(/^\//, '')));
}

async function render(files) {
  const n = files.length;
  const tileW = Math.floor((WIDTH - GAP * (n - 1)) / n);
  const tiles = await Promise.all(
    files.map((f) => sharp(f).rotate().resize(tileW, HEIGHT, { fit: 'cover', position: 'attention' }).toBuffer()),
  );
  return sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: BG } })
    .composite(tiles.map((input, i) => ({ input, left: i * (tileW + GAP), top: 0 })))
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer();
}

export async function buildBanners({ quiet = false } = {}) {
  if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true });
  const wanted = new Set();
  let changed = 0;
  const cats = readdirSync(MENU_DIR).filter((f) => f.endsWith('.json'));
  const all = cats.flatMap((f) => { try { return JSON.parse(readFileSync(join(MENU_DIR, f), 'utf-8')).dishes ?? []; } catch { return []; } });
  const skip = placeholderHashes(all);
  for (const file of cats) {
    const slug = file.replace(/\.json$/, '');
    let cat;
    try {
      cat = JSON.parse(readFileSync(join(MENU_DIR, file), 'utf-8'));
    } catch {
      continue; // halb gespeicherte Datei – beim nächsten Durchlauf erneut
    }
    const files = pick(cat.dishes ?? [], cat.kind === 'drinks' ? 4 : 3, skip).filter((f) => existsSync(f));
    if (!files.length) continue;
    const out = join(OUT_DIR, `${slug}.jpg`);
    wanted.add(`${slug}.jpg`);
    const buf = await render(files);
    if (existsSync(out) && readFileSync(out).equals(buf)) continue; // unverändert → keine unnötige Git-Änderung
    writeFileSync(out, buf);
    changed++;
  }
  // Banner gelöschter Kategorien entfernen
  for (const f of readdirSync(OUT_DIR)) if (f.endsWith('.jpg') && !wanted.has(f)) { unlinkSync(join(OUT_DIR, f)); changed++; }
  if (!quiet || changed) console.log(`🖼️  Kategorie-Banner: ${changed} aktualisiert, ${wanted.size} gesamt.`);
  return changed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildBanners().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
