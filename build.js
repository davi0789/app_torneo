// Publica la app con la marca de otra instalación (San Fernando, etc.). Perquín NO usa este script.
//
// En el proyecto de Vercel de la otra instalación:
//   Build Command = node build.js       Variable BRAND = nombre de la carpeta en brands/ (ej: sanfernando)
// El script cambia, solo en esa publicación: el nombre de la app (index.html y manifest), el escudo e íconos
// (brands/<BRAND>/icons) y brand.js (nombre del torneo nuevo; sin el reglamento de Perquín).
// Deja la app lista en public/ (lo que Vercel publica cuando hay Build Command).
// Si algo no cuadra, falla y Vercel deja la publicación anterior: nunca sale una app a medias.
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const id = String(process.env.BRAND || '').trim().toLowerCase();
const fail = (msg) => { console.error('build.js: ' + msg); process.exit(1); };

if (!id || id === 'perquin') { console.log('build.js: sin BRAND, se publica tal cual (Perquín)'); process.exit(0); }
if (!/^[a-z0-9-]+$/.test(id)) fail(`BRAND no válido: "${id}"`);
const dir = path.join(ROOT, 'brands', id);
if (!fs.existsSync(path.join(dir, 'brand.json'))) fail(`no existe brands/${id}/brand.json`);

const b = JSON.parse(fs.readFileSync(path.join(dir, 'brand.json'), 'utf8'));
for (const k of ['app', 'short', 'torName', 'logoAlt']) if (!b[k] || typeof b[k] !== 'string') fail(`falta "${k}" en brand.json`);
const html = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Íconos: todos o ninguno
const ICONS = ['apple-touch-icon.png', 'favicon-32.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'logo-escudo.png', 'logo-escudo-512.png'];
for (const f of ICONS) if (!fs.existsSync(path.join(dir, 'icons', f))) fail(`falta brands/${id}/icons/${f}`);

// index.html: cada texto debe encontrarse; si el archivo cambió y ya no está, se detiene
const swap = (text, from, to, file) => {
  if (!text.includes(from)) fail(`no se encontró ${JSON.stringify(from)} en ${file}`);
  return text.split(from).join(to);
};
let index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
index = swap(index, '<title>Futbolito Perquín</title>', `<title>${html(b.app)}</title>`, 'index.html');
index = swap(index, 'alt="Futbolito Perquín 2026"', `alt="${html(b.logoAlt)}"`, 'index.html');
index = swap(index, '<meta name="apple-mobile-web-app-title" content="Futbolito">', `<meta name="apple-mobile-web-app-title" content="${html(b.short)}">`, 'index.html');
if (/Perqu/i.test(index)) fail('index.html todavía dice Perquín');

const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
man.name = b.app;
man.short_name = b.short;

const brandJs = `// Marca de esta instalación (generado por build.js desde brands/${id}/brand.json).\nwindow.BRAND = ${JSON.stringify({ id, app: b.app, torName: b.torName, regPerquin: false })};\n`;

// Todo validado: ahora sí se escribe
fs.writeFileSync(path.join(ROOT, 'index.html'), index);
fs.writeFileSync(path.join(ROOT, 'manifest.webmanifest'), JSON.stringify(man, null, 2) + '\n');
fs.writeFileSync(path.join(ROOT, 'brand.js'), brandJs);
for (const f of ICONS) fs.copyFileSync(path.join(dir, 'icons', f), path.join(ROOT, 'icons', f));

// Con un Build Command, Vercel publica la carpeta public/: ahí va la app (las funciones de /api siguen saliendo de api/).
// public/ no está en git: solo existe en esta publicación.
const OUT = path.join(ROOT, 'public');
const STATIC = ['index.html', 'styles.css', 'brand.js', 'crest.js', 'rules.js', 'app.js', 'sw.js', 'manifest.webmanifest'];
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'icons'), { recursive: true });
for (const f of STATIC) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
for (const f of fs.readdirSync(path.join(ROOT, 'icons'))) fs.copyFileSync(path.join(ROOT, 'icons', f), path.join(OUT, 'icons', f));
// La app en el teléfono descarga estos archivos (sw.js): si falta alguno, se detiene aquí
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
for (const [, f] of sw.matchAll(/'((?:icons\/)?[\w.-]+\.(?:html|css|js|png|webmanifest))'/g)) if (!fs.existsSync(path.join(OUT, f))) fail(`falta ${f} en public/`);
console.log(`build.js: marca "${b.app}" (${id}) aplicada · app lista en public/`);
