// Skipas: foto verkleinen, het kaartnummer uitlezen (OCR, lokaal op de gsm) en het nummer herkennen.
// De OCR-bibliotheek (± 7 MB) wordt pas geladen bij de eerste scan.
const V = 'vendor/tesseract/';
let lib = null, worker = null;

function loadScript(src) {
  return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => ko(new Error('laden mislukt: ' + src)); document.head.appendChild(s); });
}
async function getWorker(progress) {
  if (worker) return worker;
  if (!lib) { await loadScript(V + 'tesseract.min.js'); lib = window.Tesseract; }
  worker = await lib.createWorker('eng', 1, {
    workerPath: new URL(V + 'worker.min.js', location.href).href,
    corePath: new URL(V + 'tesseract-core-lstm.wasm.js', location.href).href,
    langPath: new URL(V, location.href).href, gzip: true, cacheMethod: 'none',
    logger: m => progress?.(m.status, m.progress),
  });
  await worker.setParameters({ tessedit_char_whitelist: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-/. ' });
  return worker;
}

// foto inlezen en verkleinen (bewaren: ± 900 px breed, jpeg)
export function loadImage(file) {
  return new Promise((ok, ko) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); ok(img); };
    img.onerror = () => { URL.revokeObjectURL(url); ko(new Error('Geen geldige foto')); };
    img.src = url;
  });
}
function draw(img, maxW, { gray = false, rotate = 0 } = {}) {
  const s = Math.min(1, maxW / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
  const c = document.createElement('canvas'), rot = rotate % 180 !== 0;
  c.width = rot ? h : w; c.height = rot ? w : h;
  const g = c.getContext('2d');
  g.translate(c.width / 2, c.height / 2); g.rotate(rotate * Math.PI / 180); g.drawImage(img, -w / 2, -h / 2, w, h);
  if (gray) {               // grijs en meer contrast: beter leesbaar voor de OCR
    const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
    for (let i = 0; i < p.length; i += 4) { const v = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; const x = Math.max(0, Math.min(255, (v - 128) * 1.6 + 128)); p[i] = p[i + 1] = p[i + 2] = x; }
    g.putImageData(d, 0, 0);
  }
  return c;
}
export const photoData = img => draw(img, 900).toDataURL('image/jpeg', 0.72);

// het skipasnummer uit de herkende tekst halen
// Ski amadé: kaartnummer van 23 cijfers op de achterkant (soms in groepjes met spaties of streepjes).
// Anders: een WTP-nummer zoals 1A2B3C4D-5E6-F7G (Skidata).
export function findNumber(text) {
  const lines = text.toUpperCase().split(/\n+/);
  let best = null;
  for (const ln of lines) {
    const digits = ln.replace(/[OQ]/g, '0').replace(/[IL]/g, '1').replace(/[^0-9]/g, '');
    if (digits.length >= 16 && digits.length <= 26) {
      const score = Math.abs(digits.length - 23);
      if (!best || score < best.score) best = { nr: digits, score, kind: 'kaart' };
    }
  }
  if (best) return best;
  const all = text.toUpperCase().replace(/\s+/g, '');
  const wtp = all.match(/[0-9A-Z]{8}-[0-9A-Z]{3}-[0-9A-Z]{3}/);
  if (wtp) return { nr: wtp[0], score: 0, kind: 'wtp' };
  const run = all.replace(/[^0-9]/g, ' ').trim().split(/\s+/).sort((a, b) => b.length - a.length)[0];
  return run && run.length >= 10 ? { nr: run, score: 9, kind: 'deel' } : null;
}
export const fmtNumber = nr => /^\d+$/.test(nr) ? nr.replace(/(\d{4})(?=\d)/g, '$1 ') : nr;

export async function scan(img, progress) {
  const w = await getWorker(progress);
  let found = null, text = '';
  for (const rotate of [0, 90, 270]) {           // foto staat soms gedraaid
    const r = await w.recognize(draw(img, 1800, { gray: true, rotate }));
    text = r.data.text; found = findNumber(text);
    if (found && found.score <= 2) break;
  }
  return { found, text };
}
