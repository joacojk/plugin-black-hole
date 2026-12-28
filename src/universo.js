// Motor visual del agujero negro. Cada carpeta es un sector del anillo y cada nota, una estrella.
// Al abrir, las notas parten como galaxias espirales y caen hacia el agujero.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  GLSL_MEZCLA, FRAG_HORNEAR, VERT_CIELO, FRAG_CIELO, VERT_AGUJERO, FRAG_AGUJERO, VERT_ARCO, FRAG_ARCO, VERT_CABEZA, FRAG_CABEZA,
} from "./agujero.glsl.js";

const MAX_G = 24; // máximo de galaxias (uniformes del shader)
const ELEVACION = 0.28; // ángulo de la vista general sobre el plano (radianes)
// Modo "Agujero negro" (unidades de la escena): horizonte, polvo que cae y anillo de constelaciones.
const RS = 25, ANILLO_DENTRO = 275, ANILLO_FUERA = 590, DUR_MODO = 3.2;
const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const MONO = '"JetBrains Mono", "Cascadia Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace';
const SANS = '"Inter", "Segoe UI Variable Text", "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, sans-serif';
const SERIF = '"Instrument Serif", "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';

// Paletas del botón de la rueda de color. "Original" usa el color de cada galaxia según los datos.
const PALETAS = [
  { nombre: "Original", colores: null },
  { nombre: "Nebulosa", colores: ["#4dff9a", "#ffd23f", "#ff8a3d", "#ff3d6e", "#ff4fd8", "#b45cff", "#5c7cff", "#3dc8ff", "#2ef2c9"] },
  { nombre: "Aurora", colores: ["#2ef2c9", "#3dc8ff", "#5c7cff", "#9b5cff", "#ff4fd8", "#7dffb0"] },
];

// ---------- utilidades ----------
function hashTexto(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
// Azar con semilla: el universo se ve igual cada vez que se abre.
function azar(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(rnd) {
  let u = 0;
  while (u === 0) u = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
}
const clamp01 = x => Math.max(0, Math.min(1, x));
const facilInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const facilOut = t => 1 - Math.pow(1 - t, 3);
const normalizar = s => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const escaparHTML = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Color de trabajo (lineal) con la luminancia emparejada: el azul y el violeta son mucho menos
// luminosos que el verde, así que sin esto unas galaxias brillarían cinco veces más que otras.
function colorBrillo(hex, objetivo = 0.34) {
  const c = new THREE.Color(hex);
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return c.multiplyScalar(Math.min(2.4, Math.max(0.6, objetivo / Math.max(lum, 0.03))));
}
// Color de las líneas: el tono de la galaxia, aclarado y sin pasar de 1.
function colorLinea(hex) {
  const c = new THREE.Color(hex);
  const m = Math.max(c.r, c.g, c.b) || 1;
  return c.multiplyScalar(1 / m).lerp(new THREE.Color(1, 1, 1), 0.38);
}

function texturaRadial() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.18, "rgba(255,255,255,0.62)");
  g.addColorStop(0.42, "rgba(255,255,255,0.2)");
  g.addColorStop(0.7, "rgba(255,255,255,0.05)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// ---------- shaders ----------
const VERT_POLVO = /* glsl */ `
#define MAX_G ${MAX_G}
uniform float uTime;
uniform float uEscala;
uniform float uRatio;
uniform float uIntro;
uniform vec3 uGalPos[MAX_G];
uniform vec4 uGalQuat[MAX_G];
uniform vec3 uGalColor[MAX_G];
uniform vec4 uGalParam[MAX_G]; // x: giro (rad/s) · y: crecimiento 0..1 · z: atenuación
attribute float aGal;
attribute vec3 aPolar;  // radio, ángulo y altura dentro del disco
attribute vec4 aMix;    // blancura, brillo, tamaño, umbral de nacimiento
attribute vec4 aRand;   // fase, frecuencia, amplitud del epiciclo, parpadeo
${GLSL_MEZCLA}
varying vec3 vColor;
varying float vAlpha;
vec3 rotarQ(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  int g = int(aGal + 0.5);
  vec4 P = uGalParam[g];
  // Giro rígido de la galaxia + pequeño vaivén de cada partícula en su órbita (epiciclos):
  // la espiral nunca se deshace, pero el polvo se ve vivo.
  float ang = aPolar.y + P.x * uTime + aRand.z * sin(uTime * aRand.y + aRand.x);
  float r = aPolar.x * (1.0 + 0.018 * sin(uTime * aRand.y * 0.73 + aRand.x * 2.1));
  vec3 local = vec3(cos(ang) * r, aPolar.z, sin(ang) * r);
  vec3 mundo = uGalPos[g] + rotarQ(uGalQuat[g], local);
  // Destino en el modo agujero negro: polvo que cae en espiral hacia el centro.
  float u1 = fract(aRand.x * 43.71), u2 = fract(aRand.y * 91.37), u3 = fract(aRand.z * 1371.3), u4 = fract(aRand.x * 917.3);
  float e = 0.0, brilloA = 1.0;
  vec3 colorA = vec3(0.0);
  if (uModo > 0.0) {
    float vida = fract(u1 + uTime * 0.011), rA, thA;
    if (u4 < 0.6) {
      rA = mix(300.0, 88.0, pow(vida, 0.8));
      thA = floor(u3 * 3.0) * 2.0944 + 2.1 * log(rA / 88.0) + (u2 + fract(u3 * 7.7) - 1.0) * 1.5 - uTime * 0.05;
      brilloA = smoothstep(0.0, 0.15, vida) * smoothstep(1.0, 0.9, vida) * (0.28 + 0.4 * vida);
    } else {
      rA = 260.0 + 420.0 * u1;
      thA = u2 * 6.2832 - uTime * 0.012;
      brilloA = 0.13;
    }
    vec3 agu = rA * (uEjeU * cos(thA) + uEjeV * sin(thA)) + uEjeW * (fract(u3 * 13.1) - 0.5) * rA * 0.3;
    e = avance(u2);
    mundo = caida(mundo, agu, e);
    // El polvo que queda detrás del agujero no se ve a través de él.
    vec3 rayo = normalize(mundo - cameraPosition);
    float medio = -dot(cameraPosition, rayo);
    if (dot(mundo - cameraPosition, rayo) > medio) brilloA *= smoothstep(2.5, 3.0, length(cameraPosition + rayo * medio) / ${RS}.0);
    colorA = mix(mix(vec3(0.72, 0.9, 0.82), uGalColor[g], 0.22), vec3(1.0, 0.72, 0.4), smoothstep(190.0, 95.0, rA));
  }
  vec4 mv = modelViewMatrix * vec4(mundo, 1.0);
  gl_Position = projectionMatrix * mv;
  float nace = smoothstep(aMix.w, aMix.w + 0.12, P.y);
  float tw = 1.0 - aRand.w * (0.5 + 0.5 * sin(uTime * (1.3 + aRand.y * 2.2) + aRand.x * 3.7));
  vColor = mix(mix(uGalColor[g], vec3(1.0), aMix.x) * aMix.y, colorA * brilloA, e) * tw;
  vAlpha = nace * P.z * uIntro;
  float px = aMix.z * mix(1.0, 0.72, e) * uEscala / max(-mv.z, 1.0);
  if (px < 1.0) { vAlpha *= px; px = 1.0; }
  gl_PointSize = min(px, 4.5) * uRatio;
}`;

const FRAG_PUNTO = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(p, p);
  if (d2 > 1.0) discard;
  gl_FragColor = vec4(vColor * exp(-d2 * 3.2) * vAlpha, 1.0);
}`;

const VERT_FONDO = /* glsl */ `
uniform float uTime;
uniform float uRatio;
uniform float uIntro;
attribute vec3 aColor;
attribute float aTam;
attribute vec2 aTw;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float tw = aTw.x > 0.0 ? 0.55 + 0.45 * sin(uTime * aTw.x + aTw.y) : 1.0;
  vColor = aColor * tw;
  vAlpha = 0.35 + 0.65 * uIntro;
  gl_PointSize = aTam * uRatio;
}`;

const VERT_ESTRELLA = /* glsl */ `
uniform float uEscala;
uniform float uRatio;
uniform float uModo;
attribute vec3 aColor;
attribute float aTam;
attribute float aAlpha;
attribute float aFlash;
varying vec3 vColor;
varying float vAlpha;
varying float vFlash;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vColor = mix(aColor, vec3(0.82, 0.88, 0.95), uModo * 0.62);
  vAlpha = aAlpha;
  vFlash = aFlash;
  float px = aTam * uEscala / max(-mv.z, 1.0);
  gl_PointSize = clamp(px, 4.0, 90.0) * uRatio;
}`;

const FRAG_ESTRELLA = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying float vFlash;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(p, p);
  if (d2 > 1.0) discard;
  float nucleo = exp(-d2 * 60.0);
  float brillo = exp(-d2 * 8.0);
  float halo = exp(-d2 * 2.8) * (1.0 - d2);
  vec3 c = vec3(1.0) * nucleo * (2.6 + vFlash * 3.0)
         + vColor * (brillo * 1.05 + halo * 0.38) * (1.0 + vFlash)
         + vec3(1.0) * brillo * 0.38;
  gl_FragColor = vec4(c * vAlpha, 1.0);
}`;

const VERT_LINEA = /* glsl */ `
uniform float uModo;
attribute vec3 aColor;
attribute float aAlpha;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = mix(aColor, vec3(0.85, 0.92, 0.95), uModo * 0.7);
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG_LINEA = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() { gl_FragColor = vec4(vColor * vAlpha, 1.0); }`;

// Postprocesado: triángulo a pantalla completa.
const VERT_QUAD = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
// Reduce a la mitad de la mitad (4 lecturas bilineales = promedio de 4x4) y, en el primer nivel,
// deja pasar solo lo que supera el umbral de brillo.
const FRAG_REDUCIR = /* glsl */ `
uniform sampler2D tIn;
uniform vec2 uTexel;
uniform float uUmbral;
varying vec2 vUv;
void main() {
  vec3 c = 0.25 * (texture2D(tIn, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tIn, vUv + uTexel * vec2(1.0, -1.0)).rgb
                 + texture2D(tIn, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tIn, vUv + uTexel * vec2(1.0, 1.0)).rgb);
  float l = max(c.r, max(c.g, c.b));
  gl_FragColor = vec4(c * (max(l - uUmbral, 0.0) / max(l, 1e-4)), 1.0);
}`;
// Desenfoque gaussiano de 9 muestras en 5 lecturas (aprovecha el filtrado bilineal).
const FRAG_BLUR = /* glsl */ `
uniform sampler2D tIn;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tIn, vUv).rgb * 0.2270270;
  c += (texture2D(tIn, vUv + uDir * 1.3846154).rgb + texture2D(tIn, vUv - uDir * 1.3846154).rgb) * 0.3162162;
  c += (texture2D(tIn, vUv + uDir * 3.2307692).rgb + texture2D(tIn, vUv - uDir * 3.2307692).rgb) * 0.0702703;
  gl_FragColor = vec4(c, 1.0);
}`;
// Escena + brillo, con el mapeo de tonos (ACES) y la conversión a sRGB del renderer.
const FRAG_FINAL = /* glsl */ `
uniform sampler2D tEscena;
uniform sampler2D tB1;
uniform sampler2D tB2;
uniform sampler2D tB3;
uniform float uFuerza;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tEscena, vUv).rgb
         + uFuerza * (texture2D(tB1, vUv).rgb + texture2D(tB2, vUv).rgb * 0.95 + texture2D(tB3, vUv).rgb * 0.9);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const ICONOS = {
  menos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12"/></svg>',
  mas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12M12 6v12"/></svg>',
  volver: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8.5A7.5 7.5 0 1 1 4.6 13M6 4v4.5h4.5"/></svg>',
  buscar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>',
  centrar: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20.5 3.5 3.8 10.4c-.6.3-.6 1.2.1 1.4l6.4 1.9 1.9 6.4c.2.7 1.1.7 1.4.1z"/></svg>',
  pausa: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5" width="3.6" height="14" rx="1"/><rect x="13.9" y="5" width="3.6" height="14" rx="1"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13c0 .8.9 1.3 1.6.8l10-6.5c.6-.4.6-1.2 0-1.6l-10-6.5C8.9 4.2 8 4.7 8 5.5z"/></svg>',
  cerrar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};

export function crearUniverso(contenedor, datos, opciones = {}) {
  const op = Object.assign({ intro: true, camara: null, teclado: null, abrirNota: null, guardarVideo: null, version: "" }, opciones);
  const esMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "");
  const limpiezas = [];
  const escuchar = (el, tipo, fn, o) => { el.addEventListener(tipo, fn, o); limpiezas.push(() => el.removeEventListener(tipo, fn, o)); };

  // ---------- datos ----------
  const galDatos = (datos.galaxias || []).slice(0, MAX_G);
  const G = galDatos.length;
  const nodos = G ? (datos.nodos || []).map((d, i) => ({ ...d, i, g: Math.max(0, Math.min(G - 1, d.g | 0)), fecha: Number(d.fecha) || 0 })) : [];
  const N = nodos.length;
  const aristas = (datos.aristas || []).filter(([a, b]) => a >= 0 && b >= 0 && a < N && b < N && a !== b);
  const vecinos = nodos.map(() => new Set());
  for (const [a, b] of aristas) { vecinos[a].add(b); vecinos[b].add(a); }
  for (const n of nodos) n.grado = vecinos[n.i].size;

  // ---------- DOM ----------
  const raiz = document.createElement("div");
  raiz.className = "gc-universo";
  raiz.tabIndex = 0;
  contenedor.appendChild(raiz);
  raiz.innerHTML = `
    <div class="gc-capa"></div>
    <div class="gc-ui">
      <div class="gc-saludo"><b></b><span></span></div>
      <div class="gc-mandos">
        <button data-a="menos" title="Alejar">${ICONOS.menos}</button>
        <button data-a="mas" title="Acercar">${ICONOS.mas}</button>
        <button data-a="volver" title="Reencuadrar (F)">${ICONOS.volver}</button>
        <button data-a="pausa" title="Pausar (espacio)">${ICONOS.pausa}</button>
      </div>
      <div class="gc-arriba">
        <button class="gc-icono gc-b-buscar" title="Buscar una nota (${esMac ? "⌘" : "Ctrl"}+K)">${ICONOS.buscar}</button>
        <kbd class="gc-kbd-buscar">${esMac ? "⌘K" : "Ctrl K"}</kbd>
        <button class="gc-icono gc-b-centrar" title="Reencuadrar (F)">${ICONOS.centrar}</button>
        <button class="gc-icono gc-b-paleta" title="Cambiar paleta de colores"><span class="gc-rueda"></span></button>
        <button class="gc-grabar" title="Grabar video (R)"><i></i><span>Grabar</span></button>
      </div>
      <div class="gc-atajos">
        <span class="gc-pista">Clic en una estrella</span>
        <kbd>espacio</kbd><span class="gc-tx-pausa">pausar</span>
        <kbd>G</kbd><span>ver crecer</span>
        <kbd>R</kbd><span>grabar</span>
        <kbd>H</kbd><span>vista limpia</span>
        <kbd>${esMac ? "⌘K" : "Ctrl K"}</kbd><span>buscar</span>
      </div>
      <div class="gc-stats"></div>
      <div class="gc-crecer">
        <button class="gc-pausa" title="Pausar">${ICONOS.pausa}</button>
        <span class="gc-fecha"></span>
        <span class="gc-barra"><i></i></span>
        <span class="gc-cuenta"></span>
        <button class="gc-cerrar" title="Mostrar todo">${ICONOS.cerrar}</button>
      </div>
      <div class="gc-aviso"></div>
      <div class="gc-buscar">
        <input class="gc-campo" type="text" placeholder="Buscar una nota…" spellcheck="false" autocomplete="off">
        <div class="gc-res"></div>
      </div>
    </div>`;
  const $ = s => raiz.querySelector(s);
  const capa = $(".gc-capa");
  const tip = document.createElement("div");
  tip.className = "gc-tip";
  capa.appendChild(tip);
  const elStats = $(".gc-stats"), elCrecer = $(".gc-crecer"), elFecha = $(".gc-fecha"), elBarra = $(".gc-barra i");
  const elCuenta = $(".gc-cuenta"), elAviso = $(".gc-aviso"), elBuscar = $(".gc-buscar"), elCampo = $(".gc-campo");
  const elRes = $(".gc-res"), elGrabar = $(".gc-grabar"), elPausaCrecer = $(".gc-pausa"), elTxPausa = $(".gc-tx-pausa");
  elStats.innerHTML = `<div><b>${N}</b> notas</div><div><b>${aristas.length}</b> enlaces · <b>${G}</b> ${G === 1 ? "carpeta" : "carpetas"}</div>` +
    (op.version ? `<div class="gc-version">${escaparHTML(op.version)}</div>` : "");

  // ---------- render ----------
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  const canvas = renderer.domElement;
  canvas.className = "gc-lienzo";
  raiz.insertBefore(canvas, capa);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 1, 40000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.8;
  controls.minDistance = 25;

  const texturas = [];
  const texRadial = texturaRadial();
  texturas.push(texRadial);
  let escalaPx = 500;
  const tam = { w: 0, h: 0 };

  // ---------- galaxias ----------
  const galaxias = galDatos.map((gd, gi) => {
    const miembros = nodos.filter(n => n.g === gi);
    const n = miembros.length;
    const rnd = azar(hashTexto("galaxia:" + (gd.clave || gd.nombre || gi)));
    const radio = 58 * Math.pow(1 + n, 0.42);
    const porBrazo = new Map();
    for (const m of miembros) if (m.brazo) porBrazo.set(m.brazo, (porBrazo.get(m.brazo) || 0) + 1);
    const nombresBrazos = [...porBrazo.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(e => e[0]);
    const nBrazos = Math.max(2, Math.min(4, nombresBrazos.length));
    const paso = 2.1 + rnd() * 0.9; // enrollamiento de la espiral logarítmica
    const fase = rnd() * Math.PI * 2;
    const giro = -(0.045 + rnd() * 0.03) * Math.sqrt(140 / radio); // signo contrario al enrollamiento: brazos que se arrastran
    // El disco mira hacia la vista inicial con 12°–55° de inclinación: nunca queda de canto.
    const frente = new THREE.Vector3(0, Math.sin(ELEVACION), Math.cos(ELEVACION));
    const eje = new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).cross(frente).normalize();
    const normal = frente.clone().applyAxisAngle(eje, THREE.MathUtils.degToRad(12 + rnd() * 43));
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal)
      .premultiply(new THREE.Quaternion().setFromAxisAngle(normal, rnd() * Math.PI * 2));
    return {
      ...gd, gi, miembros, n, radio, nombresBrazos, nBrazos, paso, fase, giro, normal, quat,
      pos: new THREE.Vector3(), crec: 1, crecObj: 1, aten: 1, visibles: n,
    };
  });
  const anguloBrazo = (g, b, rho) => g.fase + (b * 2 * Math.PI) / g.nBrazos + g.paso * Math.log(Math.max(rho, 1e-3) / (0.09 * g.radio));

  // Posición de cada galaxia: relajación determinista (sin solaparse, más cerca si se enlazan más).
  {
    const enl = galaxias.map(() => new Float32Array(G));
    for (const [a, b] of aristas) {
      const ga = nodos[a].g, gb = nodos[b].g;
      if (ga !== gb) { enl[ga][gb]++; enl[gb][ga]++; }
    }
    const rnd = azar(hashTexto(galaxias.map(g => g.clave || g.nombre).join("|")));
    galaxias.forEach((g, i) => {
      const ang = i * 2.39996 + rnd() * 0.6, rad = G > 1 ? 160 + 120 * Math.sqrt(i + 0.5) : 0;
      g.pos.set(Math.cos(ang) * rad, (rnd() - 0.5) * rad * 1.2, Math.sin(ang) * rad * 0.6);
    });
    const d = new THREE.Vector3();
    for (let it = 0; it < 500; it++) {
      for (let i = 0; i < G; i++) for (let j = i + 1; j < G; j++) {
        const A = galaxias[i], B = galaxias[j];
        d.subVectors(B.pos, A.pos);
        const L = d.length() || 1;
        const min = (A.radio + B.radio) * 1.45 + 70;
        const f = L < min ? (min - L) * 0.5 : -(L - min) * 0.002 * (1 + Math.min(enl[i][j], 8) * 0.3);
        d.multiplyScalar(f / L);
        A.pos.sub(d);
        B.pos.add(d);
      }
      for (const g of galaxias) g.pos.z *= 0.993;
    }
    const c = new THREE.Vector3();
    galaxias.forEach(g => c.add(g.pos));
    if (G) c.divideScalar(G);
    galaxias.forEach(g => g.pos.sub(c));
  }

  // ---------- estrellas: cada nota en un brazo de su galaxia ----------
  for (const g of galaxias) {
    if (!g.n) continue;
    const rnd = azar(hashTexto("estrellas:" + (g.clave || g.nombre)));
    const orden = [...g.miembros].sort((a, b) => (b.hub - a.hub) || (b.grado - a.grado) || a.id.localeCompare(b.id));
    const centro = orden[0];
    centro.polar = [0, 0, 0];
    centro.centro = true;
    const brazos = Array.from({ length: g.nBrazos }, () => []);
    const sueltas = [];
    for (const n of orden.slice(1)) {
      const bi = g.nombresBrazos.indexOf(n.brazo);
      if (bi >= 0) brazos[bi % g.nBrazos].push(n);
      else sueltas.push(n);
    }
    for (const n of sueltas) brazos.reduce((a, b) => (b.length < a.length ? b : a)).push(n);
    const r0 = 0.09 * g.radio;
    brazos.forEach((lista, b) => {
      lista.sort((x, y) => (y.grado - x.grado) || x.id.localeCompare(y.id));
      lista.forEach((n, j) => {
        const t = 0.1 + 0.8 * Math.pow((j + 0.75) / (lista.length + 0.75), 1.25);
        const rho = r0 + (g.radio * 0.95 - r0) * t * (0.88 + 0.24 * rnd());
        const th = anguloBrazo(g, b, rho) + gauss(rnd) * 0.11;
        n.polar = [rho, th, gauss(rnd) * g.radio * 0.022];
      });
    });
  }
  const posEstrella = (n, t, out) => {
    const g = galaxias[n.g], [rho, th, y] = n.polar, a = th + g.giro * t;
    return out.set(Math.cos(a) * rho, y, Math.sin(a) * rho).applyQuaternion(g.quat).add(g.pos);
  };

  // ---------- modo agujero negro: dónde va cada nota ----------
  // El anillo de constelaciones mira a la cámara (ejes U y V) y cada carpeta ocupa un sector.
  const ejeU = new THREE.Vector3(1, 0, 0), ejeW = new THREE.Vector3(0, Math.sin(ELEVACION), Math.cos(ELEVACION));
  const ejeV = new THREE.Vector3(0, Math.cos(ELEVACION), -Math.sin(ELEVACION));
  const GIRO_ANILLO = -0.009;
  const trazos = []; // pares de notas que dibujan las constelaciones
  {
    const peso = galaxias.map(g => (g.n ? Math.sqrt(g.n) + 1.6 : 0));
    const total = peso.reduce((a, b) => a + b, 0) || 1;
    let ang = 1.9;
    for (const g of galaxias) {
      const ancho = (peso[g.gi] / total) * Math.PI * 2;
      g.sector = { ang: ang - ancho / 2, ancho };
      ang -= ancho;
      if (!g.n) continue;
      const rnd = azar(hashTexto("constelacion:" + (g.clave || g.nombre)));
      // Grupos de 4 a 9 notas de la misma subcarpeta, empezando por las que están enlazadas entre sí.
      const libres = new Set([...g.miembros].sort((a, b) => a.brazo.localeCompare(b.brazo) || b.grado - a.grado || a.id.localeCompare(b.id)));
      const grupos = [];
      while (libres.size) {
        const [ini] = libres, cupo = 4 + Math.floor(rnd() * 6), grupo = [ini];
        libres.delete(ini);
        for (let q = 0; q < grupo.length && grupo.length < cupo; q++) for (const v of vecinos[grupo[q].i]) {
          const m = nodos[v];
          if (grupo.length < cupo && libres.has(m) && m.brazo === ini.brazo) { grupo.push(m); libres.delete(m); }
        }
        for (const m of libres) { if (grupo.length >= cupo) break; if (m.brazo === ini.brazo) { grupo.push(m); libres.delete(m); } }
        grupos.push(grupo);
      }
      // Cada grupo busca el lugar más despejado de su sector (lejos del rótulo y de los demás).
      const rMed = (ANILLO_DENTRO + ANILLO_FUERA) / 2, puestos = [[rMed * Math.cos(g.sector.ang), rMed * Math.sin(g.sector.ang)]];
      const libre = Math.sqrt((ancho * (ANILLO_FUERA ** 2 - ANILLO_DENTRO ** 2)) / 2 / (grupos.length + 1));
      for (const grupo of grupos) {
        let mejor = null, dMejor = -1;
        for (let q = 0; q < 40; q++) {
          const rr = Math.sqrt(ANILLO_DENTRO ** 2 + rnd() * (ANILLO_FUERA ** 2 - ANILLO_DENTRO ** 2));
          const aa = g.sector.ang + (rnd() - 0.5) * ancho * 0.88, x = rr * Math.cos(aa), y = rr * Math.sin(aa);
          const d = Math.min(...puestos.map(p => Math.hypot(p[0] - x, p[1] - y)));
          if (d > dMejor) { dMejor = d; mejor = [x, y]; }
        }
        puestos.push(mejor);
        const talla = Math.min(74, libre * 0.62), z0 = (rnd() - 0.5) * 110;
        const pts = [];
        for (const n of grupo) {
          let p = null, dp = -1;
          for (let q = 0; q < 12; q++) {
            const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * talla;
            const c = [mejor[0] + Math.cos(a) * d, mejor[1] + Math.sin(a) * d];
            const m = pts.length ? Math.min(...pts.map(k => Math.hypot(k[0] - c[0], k[1] - c[1]))) : 1e9;
            if (m > dp) { dp = m; p = c; }
          }
          pts.push(p);
          n.anillo = [Math.hypot(p[0], p[1]), Math.atan2(p[1], p[0]), z0 + (rnd() - 0.5) * 40];
        }
        // Trazo: árbol mínimo que une las estrellas del grupo.
        const dentro = [0];
        while (dentro.length < grupo.length) {
          let m = [Infinity, 0, 0];
          for (const a of dentro) for (let b = 0; b < grupo.length; b++) {
            if (dentro.includes(b)) continue;
            const d = Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1]);
            if (d < m[0]) m = [d, a, b];
          }
          dentro.push(m[2]);
          trazos.push([grupo[m[1]].i, grupo[m[2]].i]);
        }
      }
    }
  }
  const enAnillo = (r, a, z, t, out) => {
    const k = a + GIRO_ANILLO * t;
    return out.set(0, 0, 0).addScaledVector(ejeU, Math.cos(k) * r).addScaledVector(ejeV, Math.sin(k) * r).addScaledVector(ejeW, z);
  };
  // mezcla: 0 = galaxias, 1 = agujero negro. Al abrir, las galaxias caen hacia el agujero.
  const modo = "agujero";
  let mezcla = op.intro && !op.camara ? 0 : 1;
  const vA = new THREE.Vector3();
  const avance = retraso => { const t = clamp01(mezcla * 1.4 - retraso * 0.4); return t * t * t * (t * (6 * t - 15) + 10); };
  const posGalaxia = posEstrella;
  // Igual que caida() del shader: la nota viaja girando de su galaxia a su constelación.
  const posNota = (n, t, out) => {
    const e = avance((n.i * 0.618034) % 1);
    if (e <= 0) return posGalaxia(n, t, out);
    enAnillo(n.anillo[0], n.anillo[1], n.anillo[2], t, vA);
    if (e >= 1) return out.copy(vA);
    posGalaxia(n, t, out).lerp(vA, e);
    return out.applyAxisAngle(ejeW, 5 * e * (1 - e));
  };

  // ---------- fondo: estrellas lejanas y nebulosas tenues ----------
  const uniFondo = { uTime: { value: 0 }, uRatio: { value: 1 }, uIntro: { value: 0 } };
  {
    const rnd = azar(77);
    const n = 12000;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), tm = new Float32Array(n), tw = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const lejos = i < n * 0.84;
      const r = lejos ? 7000 + rnd() * 7000 : 1200 + rnd() * 3000;
      const t = rnd() * Math.PI * 2, f = Math.acos(2 * rnd() - 1);
      pos.set([r * Math.sin(f) * Math.cos(t), r * Math.cos(f), r * Math.sin(f) * Math.sin(t)], i * 3);
      const brillante = rnd() < 0.025;
      const b = brillante ? 0.75 + rnd() * 0.45 : (0.16 + Math.pow(rnd(), 2.4) * 0.62) * (lejos ? 1 : 0.6);
      const tipo = rnd();
      const c = tipo < 0.12 ? [0.72, 0.84, 1] : tipo < 0.2 ? [1, 0.86, 0.7] : [1, 1, 1];
      col.set([c[0] * b, c[1] * b, c[2] * b], i * 3);
      tm[i] = brillante ? 1.7 + rnd() * 1.1 : 0.7 + rnd() * 0.85;
      tw.set([rnd() < 0.42 ? 0.5 + rnd() * 2.4 : 0, rnd() * 6.283], i * 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
    geo.setAttribute("aTam", new THREE.BufferAttribute(tm, 1));
    geo.setAttribute("aTw", new THREE.BufferAttribute(tw, 2));
    const mat = new THREE.ShaderMaterial({
      uniforms: uniFondo, vertexShader: VERT_FONDO, fragmentShader: FRAG_PUNTO,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const puntos = new THREE.Points(geo, mat);
    puntos.frustumCulled = false;
    scene.add(puntos);
  }

  // ---------- polvo de las galaxias ----------
  const uniPolvo = {
    uTime: { value: 0 }, uEscala: { value: escalaPx }, uRatio: { value: 1 }, uIntro: { value: 0 },
    uModo: { value: 0 }, uEjeU: { value: ejeU }, uEjeV: { value: ejeV }, uEjeW: { value: ejeW },
    uGalPos: { value: Array.from({ length: MAX_G }, (_, i) => galaxias[i] ? galaxias[i].pos.clone() : new THREE.Vector3()) },
    uGalQuat: { value: Array.from({ length: MAX_G }, (_, i) => galaxias[i] ? new THREE.Vector4(galaxias[i].quat.x, galaxias[i].quat.y, galaxias[i].quat.z, galaxias[i].quat.w) : new THREE.Vector4(0, 0, 0, 1)) },
    uGalColor: { value: Array.from({ length: MAX_G }, () => new THREE.Color(1, 1, 1)) },
    uGalParam: { value: Array.from({ length: MAX_G }, (_, i) => new THREE.Vector4(galaxias[i] ? galaxias[i].giro : 0, 1, 1, 0)) },
  };
  {
    const cantidad = g => Math.round(Math.min(22000, 3600 + 560 * g.n));
    const total = galaxias.reduce((s, g) => s + cantidad(g), 0);
    const aGal = new Float32Array(total), aPolar = new Float32Array(total * 3), aMix = new Float32Array(total * 4), aRand = new Float32Array(total * 4);
    let k = 0;
    for (const g of galaxias) {
      const rnd = azar(hashTexto("polvo:" + (g.clave || g.nombre)));
      const R = g.radio, r0 = 0.09 * R, cnt = cantidad(g);
      const nudos = Array.from({ length: 6 + Math.round(g.n * 0.5) }, () => ({ b: Math.floor(rnd() * g.nBrazos), t: 0.12 + rnd() * 0.78 }));
      for (let j = 0; j < cnt; j++, k++) {
        let rho, th, y, blanco, brillo, tm, umbral;
        const u = rnd();
        if (u < 0.13) { // bulbo central
          rho = Math.min(Math.abs(gauss(rnd)) * 0.11 * R, 0.5 * R);
          th = rnd() * Math.PI * 2;
          y = gauss(rnd) * 0.065 * R * (1 - rho / (0.55 * R));
          blanco = 0.35 + 0.45 * Math.exp(-rho / (0.05 * R));
          brillo = 0.4 + 0.3 * rnd();
          tm = 2.3 + rnd() * 1.4;
          umbral = rnd() * 0.22;
        } else if (u < 0.84) { // brazos espirales (con nudos de formación estelar)
          let b, t, ancho = 1;
          if (rnd() < 0.22) {
            const nd = nudos[Math.floor(rnd() * nudos.length)];
            b = nd.b; t = nd.t + gauss(rnd) * 0.025; ancho = 0.45;
          } else {
            b = Math.floor(rnd() * g.nBrazos); t = Math.pow(rnd(), 0.9);
          }
          t = clamp01(t);
          rho = r0 + (R - r0) * t;
          th = anguloBrazo(g, b, rho);
          const disp = R * (0.022 + 0.09 * t) * ancho;
          rho = Math.abs(rho + gauss(rnd) * disp);
          th += (gauss(rnd) * disp * 0.6) / Math.max(rho, r0);
          y = gauss(rnd) * R * (0.01 + 0.025 * (1 - t));
          blanco = 0.32 * Math.exp(-t * 4) + 0.12 * rnd() * rnd();
          brillo = 0.5 + 0.5 * rnd();
          tm = 1.8 + rnd() * 1.6;
          umbral = clamp01(0.08 + t * 0.75 + (rnd() - 0.5) * 0.25);
        } else { // disco difuso
          rho = R * (0.12 + 1.1 * Math.sqrt(rnd()));
          th = rnd() * Math.PI * 2;
          y = gauss(rnd) * R * 0.045;
          blanco = 0.06;
          brillo = 0.22 + 0.25 * rnd();
          tm = 1.6 + rnd() * 1.2;
          umbral = clamp01(0.3 + rnd() * 0.7);
        }
        aGal[k] = g.gi;
        aPolar[k * 3] = rho; aPolar[k * 3 + 1] = th; aPolar[k * 3 + 2] = y;
        aMix[k * 4] = blanco; aMix[k * 4 + 1] = brillo; aMix[k * 4 + 2] = tm; aMix[k * 4 + 3] = umbral;
        aRand[k * 4] = rnd() * 6.283; aRand[k * 4 + 1] = 0.25 + rnd() * 0.7;
        aRand[k * 4 + 2] = 0.012 + rnd() * 0.04; aRand[k * 4 + 3] = rnd() < 0.3 ? rnd() * 0.6 : 0;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(total * 3), 3));
    geo.setAttribute("aGal", new THREE.BufferAttribute(aGal, 1));
    geo.setAttribute("aPolar", new THREE.BufferAttribute(aPolar, 3));
    geo.setAttribute("aMix", new THREE.BufferAttribute(aMix, 4));
    geo.setAttribute("aRand", new THREE.BufferAttribute(aRand, 4));
    const mat = new THREE.ShaderMaterial({
      uniforms: uniPolvo, vertexShader: VERT_POLVO, fragmentShader: FRAG_PUNTO,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const polvo = new THREE.Points(geo, mat);
    polvo.frustumCulled = false;
    scene.add(polvo);
  }

  // ---------- núcleos y nebulosas de cada galaxia ----------
  for (const g of galaxias) {
    const rnd = azar(hashTexto("nebulosa:" + (g.clave || g.nombre)));
    const capas = [
      { escala: 0.2, op: 0.75, blanco: 0.55, grow: 0.85 }, // núcleo brillante
      { escala: 0.8, op: 0.1, blanco: 0.08, grow: 0.55 }, // nebulosa interior
    ];
    // Nubes de color sobre los brazos (algunas con el tono algo corrido, como en las galaxias reales).
    for (let k = 0; k < 3; k++) {
      const rho = g.radio * (0.3 + rnd() * 0.45);
      capas.push({ escala: 0.28 + rnd() * 0.22, op: 0.04 + rnd() * 0.035, blanco: 0, grow: 0.8, polar: [rho, anguloBrazo(g, k % g.nBrazos, rho), 0], tono: (rnd() - 0.5) * 0.12 });
    }
    g.capas = capas.map(c => {
      const m = new THREE.SpriteMaterial({ map: texRadial, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 });
      const sp = new THREE.Sprite(m);
      sp.position.copy(g.pos);
      sp.scale.setScalar(g.radio * c.escala * 2);
      scene.add(sp);
      return { ...c, sp, m };
    });
  }

  // ---------- estrellas (notas) ----------
  const uniEstrella = { uEscala: { value: escalaPx }, uRatio: { value: 1 }, uModo: { value: 0 } };
  const ePos = new Float32Array(N * 3), eCol = new Float32Array(N * 3), eTam = new Float32Array(N), eAlpha = new Float32Array(N), eFlash = new Float32Array(N);
  const geoE = new THREE.BufferGeometry();
  geoE.setAttribute("position", new THREE.BufferAttribute(ePos, 3));
  geoE.setAttribute("aColor", new THREE.BufferAttribute(eCol, 3));
  geoE.setAttribute("aTam", new THREE.BufferAttribute(eTam, 1));
  geoE.setAttribute("aAlpha", new THREE.BufferAttribute(eAlpha, 1));
  geoE.setAttribute("aFlash", new THREE.BufferAttribute(eFlash, 1));
  const estrellas = new THREE.Points(geoE, new THREE.ShaderMaterial({
    uniforms: uniEstrella, vertexShader: VERT_ESTRELLA, fragmentShader: FRAG_ESTRELLA,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  estrellas.frustumCulled = false;
  scene.add(estrellas);
  const tamBase = nodos.map(n => (n.hub || n.centro ? 58 : Math.min(42, 21 + 6 * Math.sqrt(n.grado))));
  const semilla = nodos.map(n => (hashTexto(n.id) % 1000) / 159.2);
  const alphaAct = new Float32Array(N).fill(1);

  // ---------- enlaces ----------
  const A = aristas.length;
  const lPos = new Float32Array(A * 6), lCol = new Float32Array(A * 6), lAlpha = new Float32Array(A * 2);
  const geoL = new THREE.BufferGeometry();
  geoL.setAttribute("position", new THREE.BufferAttribute(lPos, 3));
  geoL.setAttribute("aColor", new THREE.BufferAttribute(lCol, 3));
  geoL.setAttribute("aAlpha", new THREE.BufferAttribute(lAlpha, 1));
  const lineas = new THREE.LineSegments(geoL, new THREE.ShaderMaterial({
    uniforms: { uModo: uniEstrella.uModo }, vertexShader: VERT_LINEA, fragmentShader: FRAG_LINEA, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  lineas.frustumCulled = false;
  scene.add(lineas);
  const lAlphaAct = new Float32Array(A).fill(0.2);

  // ---------- agujero negro ----------
  const T = trazos.length;
  const tPos = new Float32Array(T * 6), tAlpha = new Float32Array(T * 2);
  const geoT = new THREE.BufferGeometry();
  geoT.setAttribute("position", new THREE.BufferAttribute(tPos, 3));
  geoT.setAttribute("aColor", new THREE.BufferAttribute(new Float32Array(T * 6).fill(0.9), 3));
  geoT.setAttribute("aAlpha", new THREE.BufferAttribute(tAlpha, 1));
  const lineasT = new THREE.LineSegments(geoT, lineas.material);
  const uniAgu = {
    tCielo: { value: null }, uTime: { value: 0 }, uRs: { value: RS }, uOp: { value: 0 }, uLado: { value: RS * 13 },
    uNormal: { value: new THREE.Vector3() }, uDA: { value: new THREE.Vector3() }, uDB: { value: new THREE.Vector3() },
  };
  // Disco casi de canto respecto de la vista inicial (7°), con una leve inclinación lateral.
  uniAgu.uNormal.value.copy(ejeV).multiplyScalar(Math.cos(0.12)).addScaledVector(ejeW, Math.sin(0.12)).applyAxisAngle(ejeW, -0.05);
  uniAgu.uDA.value.crossVectors(uniAgu.uNormal.value, ejeW).normalize();
  uniAgu.uDB.value.crossVectors(uniAgu.uNormal.value, uniAgu.uDA.value);
  const agujero = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: uniAgu, vertexShader: VERT_AGUJERO, fragmentShader: FRAG_AGUJERO, transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  }));
  const uniCielo = { tCielo: uniAgu.tCielo, uOp: { value: 0 } };
  const cieloMalla = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), new THREE.ShaderMaterial({
    uniforms: uniCielo, vertexShader: VERT_CIELO, fragmentShader: FRAG_CIELO, side: THREE.BackSide,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  }));
  const resplandor = [[430, 120, 0.3], [250, 190, 0.2]].map(([x, y, op]) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: texRadial, color: new THREE.Color(1, 0.62, 0.28), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
    return { sp, x, y, op };
  });
  const uniArco = { uTime: uniAgu.uTime, uOp: { value: 0 }, uRatio: { value: 1 }, uPant: { value: new THREE.Vector2(1, 1) }, uEjeU: { value: ejeU }, uEjeV: { value: ejeV }, uEjeW: { value: ejeW } };
  const matArco = (v, f) => new THREE.ShaderMaterial({ uniforms: uniArco, vertexShader: v, fragmentShader: f, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const cometas = [];
  {
    const rnd = azar(2024), NC = 11, SEG = 72, arcos = [], lugares = [], idx = [], cab = [];
    for (let c = 0; c < NC; c++) {
      const arco = [650 + (c * 470) / NC + rnd() * 30, c * 2.4 + rnd(), (0.035 + rnd() * 0.05) * (c % 4 === 3 ? -1 : 1), 0.55 + rnd() * 0.75];
      cab.push(...arco);
      const base = arcos.length / 4;
      for (let k = 0; k <= SEG; k++) for (const lado of [-1, 1]) { arcos.push(...arco); lugares.push(k / SEG, lado); }
      for (let k = 0; k < SEG; k++) { const o = base + k * 2; idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
    }
    const ga = new THREE.BufferGeometry(), gc = new THREE.BufferGeometry();
    ga.setAttribute("position", new THREE.BufferAttribute(new Float32Array((arcos.length / 4) * 3), 3));
    ga.setAttribute("aArco", new THREE.Float32BufferAttribute(arcos, 4));
    ga.setAttribute("aLugar", new THREE.Float32BufferAttribute(lugares, 2));
    ga.setIndex(idx);
    gc.setAttribute("position", new THREE.BufferAttribute(new Float32Array(NC * 3), 3));
    gc.setAttribute("aArco", new THREE.Float32BufferAttribute(cab, 4));
    cometas.push(new THREE.Mesh(ga, matArco(VERT_ARCO, FRAG_ARCO)), new THREE.Points(gc, matArco(VERT_CABEZA, FRAG_CABEZA)));
  }
  const soloAgujero = [cieloMalla, agujero, ...resplandor.map(e => e.sp), ...cometas, lineasT];
  soloAgujero.forEach((o, k) => { o.frustumCulled = false; o.visible = false; o.renderOrder = [-4, -2, -3, -3][k] ?? 0; scene.add(o); });

  // ---------- etiquetas ----------
  const etiquetasGal = galaxias.map(g => {
    const el = document.createElement("div");
    el.className = "gc-gal";
    el.innerHTML = `<i></i><b>${escaparHTML(g.nombre || g.clave || "")}</b><span>${g.n}<em> ${g.n === 1 ? "nota" : "notas"}</em></span>`;
    capa.appendChild(el);
    escuchar(el, "pointerenter", () => { galFoco = g.gi; });
    escuchar(el, "pointerleave", () => { if (galFoco === g.gi) galFoco = null; });
    escuchar(el, "click", ev => { ev.stopPropagation(); volarAGalaxia(g); });
    return { el, x: 0, y: 0, a: 0 };
  });
  const etiquetasNota = new Map(); // índice de nota -> {el, x, y, a}
  const fijas = new Set();
  for (const g of galaxias) if (g.n) fijas.add([...g.miembros].sort((a, b) => (b.hub - a.hub) || (b.grado - a.grado))[0].i);
  const anchoGal = new Float32Array(G);
  const medidor = document.createElement("canvas").getContext("2d");
  const anchos = new Map();
  const anchoTexto = i => {
    if (!anchos.has(i)) { medidor.font = `500 11.5px ${SANS}`; anchos.set(i, Math.min(240, medidor.measureText(nodos[i].id).width)); }
    return anchos.get(i);
  };
  const etiquetaNota = i => {
    let e = etiquetasNota.get(i);
    if (!e) {
      const el = document.createElement("div");
      el.className = "gc-nota";
      el.textContent = nodos[i].id;
      capa.appendChild(el);
      e = { el, x: 0, y: 0, a: 0, vis: false };
      etiquetasNota.set(i, e);
    }
    return e;
  };

  // ---------- paletas ----------
  let paleta = 0;
  try { paleta = Math.max(0, PALETAS.findIndex(p => p.nombre === localStorage.getItem("agujero-negro-3d-paleta"))); } catch { /* sin almacenamiento */ }
  const colorGal = gi => {
    const p = PALETAS[paleta];
    if (!p.colores) return galaxias[gi].color || "#ffffff";
    const L = p.colores.length;
    return p.colores[G <= L ? Math.floor((gi * L) / G) % L : gi % L];
  };
  function aplicarPaleta() {
    galaxias.forEach(g => {
      const hex = colorGal(g.gi);
      g.hex = hex;
      g.cBrillo = colorBrillo(hex);
      g.cLinea = colorLinea(hex);
      uniPolvo.uGalColor.value[g.gi].copy(g.cBrillo);
      g.capas.forEach(c => {
        const col = colorBrillo(hex, 0.5);
        if (c.tono) { const hsl = {}; col.getHSL(hsl); col.setHSL((hsl.h + c.tono + 1) % 1, hsl.s, hsl.l); }
        c.m.color.copy(col.lerp(new THREE.Color(1, 1, 1), c.blanco));
      });
      etiquetasGal[g.gi].el.style.setProperty("--c", hex);
    });
    nodos.forEach(n => { const c = galaxias[n.g].cBrillo; eCol.set([c.r, c.g, c.b], n.i * 3); });
    geoE.attributes.aColor.needsUpdate = true;
    aristas.forEach(([a, b], k) => {
      const ca = galaxias[nodos[a].g].cLinea, cb = galaxias[nodos[b].g].cLinea;
      lCol.set([ca.r, ca.g, ca.b, cb.r, cb.g, cb.b], k * 6);
    });
    geoL.attributes.aColor.needsUpdate = true;
  }
  aplicarPaleta();

  // ---------- postprocesado propio ----------
  // Brillo (bloom) en tres niveles chicos (1/4, 1/8 y 1/16 de la pantalla) y tono + sRGB en la
  // misma pasada final: solo dos pasadas a resolución completa. En gráficas integradas esto
  // rinde casi el doble que EffectComposer + UnrealBloomPass + OutputPass.
  renderer.autoClear = false;
  const rtOpc = { type: THREE.HalfFloatType, depthBuffer: false };
  const rtEscena = new THREE.WebGLRenderTarget(2, 2, rtOpc);
  const niveles = [0, 1, 2].map(() => [new THREE.WebGLRenderTarget(2, 2, rtOpc), new THREE.WebGLRenderTarget(2, 2, rtOpc)]);
  const camQuad = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const geoQuad = new THREE.BufferGeometry();
  geoQuad.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const quad = new THREE.Mesh(geoQuad);
  quad.frustumCulled = false;
  const escenaQuad = new THREE.Scene();
  escenaQuad.add(quad);
  const pasadaMat = (frag, uniforms) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERT_QUAD, fragmentShader: frag, depthTest: false, depthWrite: false });
  const matUmbral = pasadaMat(FRAG_REDUCIR, { tIn: { value: null }, uTexel: { value: new THREE.Vector2() }, uUmbral: { value: 0.45 } });
  const matReducir = pasadaMat(FRAG_REDUCIR, { tIn: { value: null }, uTexel: { value: new THREE.Vector2() }, uUmbral: { value: 0 } });
  const matBlur = pasadaMat(FRAG_BLUR, { tIn: { value: null }, uDir: { value: new THREE.Vector2() } });
  const matFinal = pasadaMat(FRAG_FINAL, {
    tEscena: { value: rtEscena.texture }, tB1: { value: niveles[0][0].texture }, tB2: { value: niveles[1][0].texture },
    tB3: { value: niveles[2][0].texture }, uFuerza: { value: 0.72 },
  });
  const matHornear = pasadaMat(FRAG_HORNEAR, { uBanda: { value: new THREE.Vector3(0.8, -0.6, 0).applyAxisAngle(ejeU, -ELEVACION).normalize() } });
  const materialesPost = [matUmbral, matReducir, matBlur, matFinal, matHornear];
  let rtCielo = null;
  function prepararCielo() { // la primera vez que se abre el agujero negro
    if (rtCielo) return;
    rtCielo = new THREE.WebGLRenderTarget(2048, 1024, { ...rtOpc, wrapS: THREE.RepeatWrapping });
    pasada(matHornear, rtCielo);
    uniAgu.tCielo.value = rtCielo.texture;
  }
  function pasada(mat, destino) {
    mat.uniformsNeedUpdate = true; // el mismo material se usa varias veces por cuadro con otros valores
    quad.material = mat;
    renderer.setRenderTarget(destino);
    renderer.render(escenaQuad, camQuad);
  }
  function dibujar() {
    renderer.setRenderTarget(rtEscena);
    renderer.clear();
    renderer.render(scene, camera);
    let fuente = rtEscena;
    niveles.forEach(([a, b], k) => {
      const m = k === 0 ? matUmbral : matReducir;
      m.uniforms.tIn.value = fuente.texture;
      m.uniforms.uTexel.value.set(1 / fuente.width, 1 / fuente.height);
      pasada(m, a);
      matBlur.uniforms.tIn.value = a.texture;
      matBlur.uniforms.uDir.value.set(1 / a.width, 0);
      pasada(matBlur, b);
      matBlur.uniforms.tIn.value = b.texture;
      matBlur.uniforms.uDir.value.set(0, 1 / a.height);
      pasada(matBlur, a);
      fuente = a;
    });
    pasada(matFinal, null);
  }

  // ---------- cámara ----------
  function distanciaEncuadre() {
    if (modo === "agujero") return (640 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.min(1, camera.aspect)) * 1.16;
    let R = 0;
    for (const g of galaxias) R = Math.max(R, g.pos.length() + g.radio * 1.05);
    if (!R) R = 400;
    const vfov = THREE.MathUtils.degToRad(camera.fov), hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
    return (R / Math.sin(Math.min(vfov, hfov) / 2)) * 0.8;
  }
  const vistaGeneral = () => {
    const d = distanciaEncuadre();
    return { pos: new THREE.Vector3(0, Math.sin(ELEVACION) * d, Math.cos(ELEVACION) * d), obj: new THREE.Vector3() };
  };
  const vuelo = { activo: false };
  function volarA(pos, obj, dur = 1.4, facil = facilInOut) {
    Object.assign(vuelo, { activo: true, t0: tiempo, dur, facil, p0: camera.position.clone(), o0: controls.target.clone(), p1: pos.clone(), o1: obj.clone() });
    ultimaInteraccion = tiempo;
  }
  function reencuadrar() {
    seleccion = null;
    const v = vistaGeneral();
    volarA(v.pos, v.obj, 1.6);
  }
  function volarAGalaxia(g) {
    seleccion = null;
    if (modo === "agujero") {
      const c = enAnillo((ANILLO_DENTRO + ANILLO_FUERA) / 2, g.sector.ang, 0, reloj, new THREE.Vector3());
      volarA(c.clone().addScaledVector(ejeW, Math.min(1150, 420 + g.sector.ancho * 420)), c, 1.5);
      return;
    }
    // De frente al disco, del lado donde ya está la cámara, con un poco de ángulo para que se vea en 3D.
    const n = g.normal.clone();
    if (n.dot(camera.position.clone().sub(g.pos)) < 0) n.negate();
    const dir = n.lerp(camera.position.clone().sub(g.pos).normalize(), 0.3).normalize();
    volarA(g.pos.clone().addScaledVector(dir, g.radio * 3.1), g.pos, 1.5);
  }
  function seleccionar(i) {
    seleccion = i;
    const n = nodos[i], g = galaxias[n.g];
    const p = posNota(n, reloj, new THREE.Vector3());
    const dir = camera.position.clone().sub(controls.target).normalize();
    if (modo === "agujero") { volarA(p.clone().addScaledVector(dir, 430), p, 1.3); return; }
    // Lo bastante cerca para leer la estrella y sus vecinas, sin perder de vista su galaxia.
    volarA(p.clone().addScaledVector(dir, n.centro ? g.radio * 2.6 : Math.max(280, g.radio * 1.7)), p, 1.3);
  }

  // ---------- saludo y zoom ----------
  const elSaludo = $(".gc-saludo b"), elDatos = $(".gc-saludo span");
  const sinMovimiento = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  function pintarModo() {
    raiz.classList.add("gc-agujero");
    const h = new Date().getHours();
    elSaludo.textContent = `${h < 6 || h >= 20 ? "Buenas noches" : h < 12 ? "Buenos días" : "Buenas tardes"}${op.nombre ? `, ${op.nombre}` : ""}.`;
  }
  function acercar(f) {
    const d = camera.position.clone().sub(controls.target);
    volarA(controls.target.clone().add(d.setLength(THREE.MathUtils.clamp(d.length() * f, controls.minDistance, controls.maxDistance))), controls.target, 0.45, facilOut);
  }
  pintarModo();

  // ---------- estado ----------
  let tiempo = 0, reloj = 0, ultimo = performance.now(), raf = 0;
  let intro = op.intro && !op.camara ? 0 : 1;
  let masa = 1, fps = 60, tFps = 0;
  let pausado = false, limpia = false, ultimaInteraccion = -10, deriva = 0, tDeriva = 0;
  const esf = new THREE.Spherical();
  let hover = null, seleccion = null, galFoco = null, arrastrando = false;
  const visible = new Uint8Array(N).fill(1);
  const nace = new Float64Array(N).fill(-1e9);
  const crecer = { activo: false, pausa: false, t: 0, dur: 8, orden: [], visibles: 0, fin: 0 };
  let grabacion = null;
  const pantalla = nodos.map(() => ({ x: 0, y: 0, r: 0, z: 0, ok: false }));
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  const posAct = nodos.map(() => new THREE.Vector3());

  // Calidad adaptable: si la GPU no da abasto (gráficas integradas), se baja la resolución
  // interna del 3D. Las etiquetas y la interfaz son HTML, así que siguen nítidas.
  let ratioMax = Math.min(window.devicePixelRatio || 1, 2), ratio3D = ratioMax;
  const medidas = [];
  let malas = 0, esperaCalidad = 3;
  function vigilarCalidad(dtReal) {
    esperaCalidad -= dtReal;
    if (esperaCalidad > 0) return;
    medidas.push(dtReal);
    if (medidas.length < 45) return;
    const media = medidas.reduce((a, b) => a + b, 0) / medidas.length;
    medidas.length = 0;
    malas = media > 0.027 ? malas + 1 : 0;
    if (malas >= 2 && ratio3D > 0.62) {
      ratio3D = Math.max(0.62, ratio3D * 0.84);
      malas = 0;
      esperaCalidad = 1.5;
      tam.w = 0; // fuerza a reaplicar tamaños
    }
  }
  function ajustarTamano() {
    const w = Math.max(1, raiz.clientWidth), h = Math.max(1, raiz.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (dpr !== ratioMax) { ratio3D = dpr * (ratio3D / ratioMax); ratioMax = dpr; tam.w = 0; } // cambio de pantalla
    if (w === tam.w && h === tam.h) return;
    tam.w = w; tam.h = h;
    const ratio = ratio3D;
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    const W = Math.max(2, Math.round(w * ratio)), H = Math.max(2, Math.round(h * ratio));
    rtEscena.setSize(W, H);
    niveles.forEach((par, k) => {
      const d = 4 << k; // 1/4, 1/8, 1/16
      par.forEach(rt => rt.setSize(Math.max(2, Math.round(W / d)), Math.max(2, Math.round(H / d))));
    });
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    escalaPx = h / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    uniPolvo.uEscala.value = uniEstrella.uEscala.value = escalaPx;
    uniPolvo.uRatio.value = uniEstrella.uRatio.value = uniFondo.uRatio.value = uniArco.uRatio.value = ratio;
    uniArco.uPant.value.set(w, h);
    controls.maxDistance = distanciaEncuadre() * 3.5;
  }
  ajustarTamano();
  if (op.camara) {
    camera.position.fromArray(op.camara.pos);
    controls.target.fromArray(op.camara.obj);
  } else {
    const v = vistaGeneral();
    if (intro < 1) {
      camera.position.copy(v.pos).multiplyScalar(2.6).add(new THREE.Vector3(0, v.pos.length() * 0.5, 0));
      volarA(v.pos, v.obj, 3.4, facilOut);
    } else camera.position.copy(v.pos);
  }
  controls.update();

  // ---------- ver crecer ----------
  const cuentaGal = new Float32Array(G);
  function iniciarCrecer() {
    if (!N) return;
    crecer.orden = nodos.map(n => n.i).sort((a, b) => (nodos[a].fecha - nodos[b].fecha) || (a - b));
    Object.assign(crecer, { activo: true, pausa: false, t: 0, visibles: 0, fin: 0, dur: Math.min(16, Math.max(6, N * 0.11)) });
    visible.fill(0);
    nace.fill(-1e9);
    cuentaGal.fill(0);
    galaxias.forEach(g => { g.crecObj = 0; });
    seleccion = null;
    raiz.classList.add("gc-creciendo");
    elPausaCrecer.innerHTML = ICONOS.pausa;
    actualizarPill();
  }
  function terminarCrecer() {
    crecer.activo = false;
    for (let i = 0; i < N; i++) if (!visible[i]) { visible[i] = 1; nace[i] = tiempo; }
    galaxias.forEach(g => { g.crecObj = 1; });
    raiz.classList.remove("gc-creciendo");
  }
  function actualizarPill() {
    const k = crecer.visibles;
    const ref = nodos[crecer.orden[Math.max(0, k - 1)]];
    const f = new Date(ref ? ref.fecha : Date.now());
    elFecha.textContent = `${MESES[f.getUTCMonth()]} ${f.getUTCFullYear()}`;
    elCuenta.textContent = `${k} ${k === 1 ? "nota" : "notas"}`;
    elBarra.style.width = `${(crecer.t * 100).toFixed(2)}%`;
  }
  function pasoCrecer(dt) {
    if (!crecer.activo) return;
    if (!crecer.pausa && !pausado) crecer.t = Math.min(1, crecer.t + dt / crecer.dur);
    const objetivo = Math.min(N, Math.floor(crecer.t * N + 1e-6));
    while (crecer.visibles < objetivo) {
      const i = crecer.orden[crecer.visibles++];
      visible[i] = 1;
      nace[i] = tiempo;
      cuentaGal[nodos[i].g]++;
    }
    galaxias.forEach(g => { g.crecObj = g.n ? cuentaGal[g.gi] / g.n : 1; });
    actualizarPill();
    if (crecer.t >= 1) {
      if (!crecer.fin) crecer.fin = tiempo;
      else if (tiempo - crecer.fin > 1.8) terminarCrecer();
    }
  }

  // ---------- grabar ----------
  function iniciarGrabacion() {
    const lienzo = document.createElement("canvas");
    if (!window.MediaRecorder || !lienzo.captureStream) { aviso("Grabar no está disponible aquí"); return; }
    // Resolución del video: la de la pantalla (hasta 2x), con tope de 1920 px por lado y medidas pares (H.264).
    const esc = Math.min(Math.min(window.devicePixelRatio || 1, 2), 1920 / Math.max(tam.w, tam.h));
    lienzo.width = Math.max(2, Math.round((tam.w * esc) / 2) * 2);
    lienzo.height = Math.max(2, Math.round((tam.h * esc) / 2) * 2);
    const ctx = lienzo.getContext("2d");
    // MP4 (H.264) primero: lo codifica la gráfica, sale fluido y lo aceptan TikTok e Instagram tal cual.
    const tipo = ["video/mp4;codecs=avc1.640033", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=h264", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]
      .find(t => MediaRecorder.isTypeSupported(t)) || "";
    const mp4 = tipo.startsWith("video/mp4");
    let rec;
    // captureStream(0) + requestFrame(): cada cuadro compuesto llega al codificador, sin desfases de muestreo.
    const flujo = lienzo.captureStream(0);
    const pista = flujo.getVideoTracks()[0];
    try { rec = new MediaRecorder(flujo, tipo ? { mimeType: tipo, videoBitsPerSecond: 14e6 } : {}); }
    catch (e) { aviso("No se pudo iniciar la grabación"); return; }
    const trozos = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) trozos.push(e.data); };
    rec.onstop = () => {
      const blob = new Blob(trozos, { type: mp4 ? "video/mp4" : "video/webm" });
      const d = new Date(), z = x => String(x).padStart(2, "0");
      const nombre = `agujero-negro-3d-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.${mp4 ? "mp4" : "webm"}`;
      if (op.guardarVideo) op.guardarVideo(blob, nombre);
      else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = nombre;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
    };
    rec.start(500);
    grabacion = { rec, ctx, lienzo, pista, t0: tiempo, ultimo: -1 };
    raiz.classList.add("gc-grabando");
    aviso("Grabando · R para detener");
  }
  function detenerGrabacion() {
    if (!grabacion) return;
    try { grabacion.rec.stop(); } catch { /* ya detenida */ }
    grabacion = null;
    raiz.classList.remove("gc-grabando");
    elGrabar.querySelector("span").textContent = "Grabar";
    aviso("Grabación guardada");
  }
  const alternarGrabar = () => (grabacion ? detenerGrabacion() : iniciarGrabacion());
  function componerGrabacion() {
    const { ctx, lienzo } = grabacion;
    if (tiempo - grabacion.ultimo < 1 / 31) return; // el video va a 30 cuadros por segundo
    grabacion.ultimo = tiempo;
    ctx.drawImage(canvas, 0, 0, lienzo.width, lienzo.height);
    const s = lienzo.width / Math.max(1, tam.w);
    ctx.save();
    ctx.scale(s, s);
    ctx.textBaseline = "middle";
    if (!limpia && !crecer.activo) {
      galaxias.forEach(g => {
        const e = etiquetasGal[g.gi];
        if (e.a < 0.02) return;
        ctx.globalAlpha = e.a;
        if (modo === "agujero") {
          const cx = e.x + anchoGal[g.gi] / 2;
          if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
          ctx.textAlign = "center";
          ctx.fillStyle = "#fff";
          ctx.font = `600 13px ${SANS}`;
          ctx.fillText(g.nombre || "", cx, e.y + 8);
          ctx.fillStyle = "rgba(255,255,255,0.62)";
          ctx.font = `400 10.5px ${SANS}`;
          ctx.fillText(`${g.n} ${g.n === 1 ? "nota" : "notas"}`, cx, e.y + 23);
          ctx.textAlign = "left";
          return;
        }
        ctx.fillStyle = g.hex;
        ctx.shadowColor = g.hex;
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(e.x + 3, e.y + 7, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.font = `700 10.5px ${MONO}`;
        if ("letterSpacing" in ctx) ctx.letterSpacing = "1.7px";
        ctx.fillStyle = "rgba(255,255,255,0.92)";
        const nombre = String(g.nombre || "").toUpperCase();
        ctx.fillText(nombre, e.x + 13, e.y + 7);
        const w = ctx.measureText(nombre).width;
        ctx.font = `500 10.5px ${MONO}`;
        ctx.fillStyle = "rgba(255,255,255,0.42)";
        ctx.fillText(String(g.n), e.x + 13 + w + 7, e.y + 7);
      });
      if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
      ctx.font = `500 11.5px ${SANS}`;
      etiquetasNota.forEach((e, i) => {
        if (!e.vis || e.a < 0.02) return;
        ctx.globalAlpha = e.a * 0.8;
        ctx.fillStyle = "#fff";
        let texto = nodos[i].id;
        if (ctx.measureText(texto).width > 240) { // mismo recorte con "…" que en pantalla
          while (texto.length > 1 && ctx.measureText(texto + "…").width > 240) texto = texto.slice(0, -1);
          texto += "…";
        }
        ctx.fillText(texto, e.x, e.y);
      });
    }
    if (crecer.activo && !limpia) {
      const w = 330, h = 44, x = tam.w / 2 - w / 2, y = tam.h - 30 - h;
      ctx.globalAlpha = 1;
      ctx.fillStyle = "rgba(14,14,22,0.78)";
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, h / 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#f2f2f2";
      ctx.beginPath();
      ctx.arc(x + 22, y + h / 2, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = `400 18px ${SERIF}`;
      ctx.fillText(elFecha.textContent, x + 46, y + h / 2 + 1);
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.fillRect(x + 140, y + h / 2 - 1, 110, 2);
      ctx.fillStyle = "#fff";
      ctx.fillRect(x + 140, y + h / 2 - 1, 110 * crecer.t, 2);
      ctx.font = `500 10.5px ${MONO}`;
      ctx.fillStyle = "rgba(255,255,255,0.55)";
      ctx.fillText(elCuenta.textContent, x + 262, y + h / 2);
    }
    ctx.restore();
    if (grabacion.pista && grabacion.pista.requestFrame) grabacion.pista.requestFrame();
    const seg = Math.floor(tiempo - grabacion.t0);
    elGrabar.querySelector("span").textContent = `${String(Math.floor(seg / 60)).padStart(2, "0")}:${String(seg % 60).padStart(2, "0")}`;
  }

  // ---------- avisos, búsqueda y modos ----------
  let avisoT = 0;
  function aviso(texto) {
    elAviso.textContent = texto;
    elAviso.classList.add("visible");
    clearTimeout(avisoT);
    avisoT = setTimeout(() => elAviso.classList.remove("visible"), 1800);
  }
  function alternarLimpia() {
    limpia = !limpia;
    raiz.classList.toggle("gc-limpia", limpia);
    if (limpia) aviso("Vista limpia · H para volver");
  }
  function alternarPausa() {
    pausado = !pausado;
    $('.gc-mandos [data-a="pausa"]').innerHTML = pausado ? ICONOS.play : ICONOS.pausa;
    elTxPausa.textContent = pausado ? "reanudar" : "pausar";
    aviso(pausado ? "En pausa" : "En movimiento");
  }
  function alternarPaleta() {
    paleta = (paleta + 1) % PALETAS.length;
    try { localStorage.setItem("agujero-negro-3d-paleta", PALETAS[paleta].nombre); } catch { /* sin almacenamiento */ }
    aplicarPaleta();
    aviso(`Paleta: ${PALETAS[paleta].nombre}`);
  }
  let resultados = [], activo = 0;
  function abrirBuscar() {
    elBuscar.classList.add("abierto");
    elCampo.value = "";
    pintarResultados();
    setTimeout(() => elCampo.focus(), 0);
  }
  function cerrarBuscar() {
    elBuscar.classList.remove("abierto");
    raiz.focus({ preventScroll: true });
  }
  function pintarResultados() {
    const q = normalizar(elCampo.value.trim());
    resultados = nodos
      .map(n => ({ n, k: normalizar(n.id) }))
      .filter(r => !q || r.k.includes(q))
      .sort((a, b) => (q ? (b.k.startsWith(q) - a.k.startsWith(q)) : 0) || (b.n.grado - a.n.grado) || a.n.id.localeCompare(b.n.id))
      .slice(0, 8)
      .map(r => r.n);
    activo = 0;
    elRes.innerHTML = resultados.length
      ? resultados.map((n, k) => `<div class="gc-r${k === 0 ? " activo" : ""}" data-k="${k}"><i style="--c:${galaxias[n.g].hex}"></i><span>${escaparHTML(n.id)}</span><small>${escaparHTML(galaxias[n.g].nombre || "")}</small></div>`).join("")
      : `<div class="gc-vacio">Sin resultados</div>`;
  }
  function elegir(k) {
    const n = resultados[k];
    if (!n) return;
    cerrarBuscar();
    if (crecer.activo) terminarCrecer();
    seleccionar(n.i);
  }
  escuchar(elCampo, "input", pintarResultados);
  escuchar(elCampo, "keydown", e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      activo = (activo + (e.key === "ArrowDown" ? 1 : resultados.length - 1)) % Math.max(1, resultados.length);
      elRes.querySelectorAll(".gc-r").forEach((el, k) => el.classList.toggle("activo", k === activo));
    } else if (e.key === "Enter") { e.preventDefault(); elegir(activo); }
    else if (e.key === "Escape") { e.preventDefault(); cerrarBuscar(); }
    e.stopPropagation();
  });
  escuchar(elRes, "pointerdown", e => {
    const r = e.target.closest(".gc-r");
    if (r) { e.preventDefault(); elegir(Number(r.dataset.k)); }
  });
  escuchar(elBuscar, "pointerdown", e => e.stopPropagation());

  escuchar($(".gc-b-buscar"), "click", abrirBuscar);
  escuchar($(".gc-b-centrar"), "click", reencuadrar);
  escuchar($(".gc-b-paleta"), "click", alternarPaleta);
  escuchar(elGrabar, "click", alternarGrabar);
  escuchar(elPausaCrecer, "click", () => {
    crecer.pausa = !crecer.pausa;
    elPausaCrecer.innerHTML = crecer.pausa ? ICONOS.play : ICONOS.pausa;
  });
  escuchar($(".gc-cerrar"), "click", terminarCrecer);
  escuchar($(".gc-mandos"), "click", e => {
    const a = e.target.closest("button")?.dataset.a;
    if (a === "menos") acercar(1.35);
    else if (a === "mas") acercar(0.74);
    else if (a === "volver") reencuadrar();
    else if (a === "pausa") alternarPausa();
  });

  // Atajos. Devuelve true si la tecla se usó. También lo llama el plugin desde el "scope" de Obsidian.
  function accionTecla(k) {
    if (k === "buscar") abrirBuscar();
    else if (k === "g") { crecer.activo ? terminarCrecer() : iniciarCrecer(); }
    else if (k === "r") alternarGrabar();
    else if (k === "h") alternarLimpia();
    else if (k === "f") reencuadrar();
    else if (k === " ") alternarPausa();
    else if (k === "escape") {
      if (elBuscar.classList.contains("abierto")) cerrarBuscar();
      else if (seleccion !== null) seleccion = null;
      else if (limpia) alternarLimpia();
      else if (crecer.activo) terminarCrecer();
      else return false;
    } else return false;
    return true;
  }
  escuchar(op.teclado || raiz, "keydown", e => {
    if (e.defaultPrevented) return; // ya la usó el scope de Obsidian
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = (e.key || "").toLowerCase();
    if (mod && !e.altKey && k === "k") accionTecla("buscar");
    else if (mod || e.altKey || !accionTecla(e.code === "Space" ? " " : k)) return;
    e.preventDefault();
    e.stopPropagation();
  });

  // ---------- puntero ----------
  function estrellaEn(cx, cy) {
    const r = canvas.getBoundingClientRect();
    const x = cx - r.left, y = cy - r.top;
    let mejor = null, mejorD = Infinity;
    for (let i = 0; i < N; i++) {
      const p = pantalla[i];
      if (!p.ok || !visible[i]) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      const lim = Math.max(9, p.r * 0.32);
      if (d < lim && d - p.z * 1e-4 < mejorD) { mejor = i; mejorD = d; }
    }
    return mejor;
  }
  const interaccion = () => { ultimaInteraccion = tiempo; };
  let abajo = null;
  escuchar(canvas, "pointerdown", e => {
    abajo = { x: e.clientX, y: e.clientY, t: performance.now() };
    arrastrando = true;
    vuelo.activo = false;
    raiz.focus({ preventScroll: true });
    interaccion();
  });
  escuchar(window, "pointerup", e => {
    arrastrando = false;
    if (!abajo) return;
    const quieto = Math.hypot(e.clientX - abajo.x, e.clientY - abajo.y) < 5 && performance.now() - abajo.t < 500;
    abajo = null;
    if (!quieto || e.target !== canvas) return;
    const i = estrellaEn(e.clientX, e.clientY);
    if (i !== null) seleccionar(i);
    else seleccion = null;
  });
  escuchar(canvas, "dblclick", e => {
    const i = estrellaEn(e.clientX, e.clientY);
    if (i !== null && op.abrirNota) op.abrirNota(nodos[i]);
  });
  let ultimoMov = null;
  escuchar(canvas, "pointermove", e => { ultimoMov = { x: e.clientX, y: e.clientY }; interaccion(); });
  escuchar(canvas, "pointerleave", () => { ultimoMov = null; hover = null; });
  escuchar(canvas, "wheel", () => { interaccion(); vuelo.activo = false; }, { passive: true });
  escuchar(canvas, "contextmenu", e => e.preventDefault());

  const ro = new ResizeObserver(() => ajustarTamano());
  ro.observe(raiz);

  // ---------- cuadro a cuadro ----------
  function cuadro(ahora) {
    raf = requestAnimationFrame(cuadro);
    const dtReal = Math.max(0, (ahora - ultimo) / 1000);
    const dt = Math.min(0.05, dtReal);
    ultimo = ahora;
    if (!raiz.isConnected || document.hidden || !raiz.clientWidth || !raiz.clientHeight) { medidas.length = 0; esperaCalidad = 1; return; }
    vigilarCalidad(dtReal);
    ajustarTamano();
    tiempo += dt;
    if (!pausado) reloj += dt;
    intro = Math.min(1, intro + dt / 2.6);
    const introE = facilOut(intro);
    pasoCrecer(dt);
    const destinoModo = modo === "agujero" ? 1 : 0;
    if (sinMovimiento) mezcla = destinoModo;
    else if (mezcla !== destinoModo) mezcla = clamp01(mezcla + (Math.sign(destinoModo - mezcla) * dt) / DUR_MODO);
    if (dtReal > 0) fps += (1 / dtReal - fps) * 0.05;
    if (modo === "agujero" && (tFps -= dt) <= 0) { tFps = 0.5; elDatos.textContent = `${datos.vault || "Vault"} · ${N} notas · ${Math.round(fps)} fps`; }

    // vuelo de cámara y seguimiento de la estrella elegida
    if (vuelo.activo) {
      const k = clamp01((tiempo - vuelo.t0) / vuelo.dur), e = vuelo.facil(k);
      camera.position.lerpVectors(vuelo.p0, vuelo.p1, e);
      controls.target.lerpVectors(vuelo.o0, vuelo.o1, e);
      if (k >= 1) vuelo.activo = false;
    } else if (seleccion !== null && !arrastrando) {
      posNota(nodos[seleccion], reloj, tmp);
      tmp2.subVectors(tmp, controls.target).multiplyScalar(0.08);
      controls.target.add(tmp2);
      camera.position.add(tmp2);
    }
    // Deriva suave cuando nadie toca la cámara: un vaivén lento en vez de girar 360°,
    // así las galaxias siempre se ven de frente y las etiquetas no se cruzan.
    const quieta = !vuelo.activo && !pausado && hover === null && !arrastrando && tiempo - ultimaInteraccion > 5;
    deriva += ((quieta ? 1 : 0) - deriva) * (1 - Math.exp(-dt * 0.7));
    if (deriva > 0.002) {
      const w1 = 0.085, w2 = 0.061;
      tDeriva += dt * deriva;
      esf.setFromVector3(tmp.subVectors(camera.position, controls.target));
      esf.theta += deriva * 0.34 * w1 * Math.cos(tDeriva * w1) * dt;
      esf.phi = THREE.MathUtils.clamp(esf.phi - deriva * 0.08 * w2 * Math.cos(tDeriva * w2) * dt, 0.15, Math.PI - 0.15);
      camera.position.copy(controls.target).add(tmp.setFromSpherical(esf));
    }
    controls.update(dt);

    // foco: lo seleccionado o lo que está bajo el puntero
    const foco = seleccion !== null ? seleccion : hover;
    const vecFoco = foco !== null ? vecinos[foco] : null;
    const galsFoco = new Set();
    if (foco !== null) { galsFoco.add(nodos[foco].g); vecFoco.forEach(v => galsFoco.add(nodos[v].g)); }
    const suav = 1 - Math.exp(-dt * 6);

    // galaxias: crecimiento, atenuación y nebulosas
    for (const g of galaxias) {
      g.crec += (g.crecObj - g.crec) * (1 - Math.exp(-dt * 2.5));
      const objAten = galFoco !== null ? (g.gi === galFoco ? 1 : 0.3) : foco !== null ? (galsFoco.has(g.gi) ? 1 : 0.45) : 1;
      g.aten += (objAten - g.aten) * suav;
      const P = uniPolvo.uGalParam.value[g.gi];
      P.y = g.crec;
      P.z = g.aten;
      for (const c of g.capas) {
        const cre = crecer.activo ? (1 - c.grow) + c.grow * g.crec : 1;
        c.m.opacity = Math.min(1, c.op * cre * g.aten * introE) * Math.pow(1 - mezcla, 2.5);
        if (c.polar) {
          const a = c.polar[1] + g.giro * reloj;
          c.sp.position.set(Math.cos(a) * c.polar[0], 0, Math.sin(a) * c.polar[0]).applyQuaternion(g.quat).add(g.pos);
        }
      }
      g.capas[0].sp.scale.setScalar(g.radio * g.capas[0].escala * 2 * (crecer.activo ? 0.35 + 0.65 * g.crec : 1));
    }

    // estrellas
    for (let i = 0; i < N; i++) {
      const p = posNota(nodos[i], reloj, posAct[i]);
      const enAgu = avance((i * 0.618034) % 1);
      ePos[i * 3] = p.x; ePos[i * 3 + 1] = p.y; ePos[i * 3 + 2] = p.z;
      const edad = tiempo - nace[i];
      const aparicion = visible[i] ? (crecer.activo || edad < 1 ? clamp01(edad / 0.55) : 1) : 0;
      let obj = 1;
      if (foco !== null) obj = i === foco || vecFoco.has(i) ? 1 : 0.16;
      else if (galFoco !== null) obj = nodos[i].g === galFoco ? 1 : 0.22;
      alphaAct[i] += (obj - alphaAct[i]) * suav;
      const tw = 0.9 + 0.1 * Math.sin(reloj * 1.7 + semilla[i] * 6.0);
      eAlpha[i] = alphaAct[i] * aparicion * tw * clamp01(introE * 1.6 - 0.4);
      const destello = visible[i] && edad < 1.2 ? Math.pow(1 - edad / 1.2, 2) : 0;
      const pop = aparicion < 1 ? 0.4 + 0.6 * facilOut(aparicion) + 0.5 * Math.sin(aparicion * Math.PI) : 1;
      eTam[i] = tamBase[i] * (1 - 0.5 * enAgu) * pop * (i === foco ? 1.35 : 1);
      eFlash[i] = destello * 1.5 + (i === foco ? 0.35 : 0);
    }
    geoE.attributes.position.needsUpdate = true;
    geoE.attributes.aAlpha.needsUpdate = true;
    geoE.attributes.aTam.needsUpdate = true;
    geoE.attributes.aFlash.needsUpdate = true;

    // enlaces (en "ver crecer" se dibujan desde la nota más antigua hacia la nueva)
    for (let k = 0; k < A; k++) {
      const [a, b] = aristas[k];
      const pa = posAct[a], pb = posAct[b];
      let prog = 1;
      if (!visible[a] || !visible[b]) prog = 0;
      else if (crecer.activo || tiempo - Math.max(nace[a], nace[b]) < 1) prog = clamp01((tiempo - Math.max(nace[a], nace[b])) / 0.7);
      const nueva = nace[a] > nace[b];
      const desde = nueva ? pb : pa, hacia = nueva ? pa : pb;
      tmp.lerpVectors(desde, hacia, facilOut(prog));
      const o = k * 6;
      if (nueva) { lPos.set([tmp.x, tmp.y, tmp.z, desde.x, desde.y, desde.z], o); }
      else { lPos.set([desde.x, desde.y, desde.z, tmp.x, tmp.y, tmp.z], o); }
      let obj = (nodos[a].g === nodos[b].g ? 0.26 : 0.16) * (1 - 0.93 * mezcla);
      if (foco !== null) obj = a === foco || b === foco ? 0.95 : 0.035;
      else if (galFoco !== null) obj = nodos[a].g === galFoco || nodos[b].g === galFoco ? 0.4 : 0.04;
      lAlphaAct[k] += (obj - lAlphaAct[k]) * suav;
      const al = lAlphaAct[k] * (prog > 0 ? 1 : 0) * introE;
      lAlpha[k * 2] = al;
      lAlpha[k * 2 + 1] = al;
    }
    geoL.attributes.position.needsUpdate = true;
    geoL.attributes.aAlpha.needsUpdate = true;

    // agujero negro: cielo, disco, cometas y trazos de las constelaciones
    uniPolvo.uModo.value = mezcla;
    uniEstrella.uModo.value = mezcla;
    matFinal.uniforms.uFuerza.value = 0.72 - 0.34 * mezcla; // menos resplandor: el interior del agujero queda negro
    const hayAgujero = mezcla > 0.001;
    if (hayAgujero) {
      prepararCielo();
      // En "ver crecer" el agujero gana masa con cada nota que nace.
      masa += ((crecer.activo ? 0.35 + (0.65 * crecer.visibles) / N : 1) - masa) * (1 - Math.exp(-dt * 2));
      const nacer = facilInOut(clamp01((mezcla - 0.3) / 0.6));
      uniAgu.uTime.value = reloj;
      uniAgu.uRs.value = RS * Math.max(0.02, nacer * masa);
      uniAgu.uLado.value = uniAgu.uRs.value * 13;
      uniAgu.uOp.value = clamp01(nacer * 3) * introE;
      uniCielo.uOp.value = mezcla * introE;
      uniArco.uOp.value = clamp01((mezcla - 0.55) / 0.45) * introE * (foco !== null || galFoco !== null ? 0.35 : 1);
      const chispa = 1 + 1.8 * Math.exp(-Math.pow((mezcla - 0.72) / 0.1, 2)) * (mezcla < 1 ? 1 : 0); // encendido
      for (const e of resplandor) {
        e.sp.scale.set(e.x * nacer * masa * chispa, e.y * nacer * masa * chispa, 1);
        e.sp.material.opacity = clamp01(e.op * nacer * chispa * introE);
      }
      for (let k = 0; k < T; k++) {
        const [a, b] = trazos[k], pa = posAct[a], pb = posAct[b];
        tPos.set([pa.x, pa.y, pa.z, pb.x, pb.y, pb.z], k * 6);
        const al = 0.5 * Math.min(eAlpha[a], eAlpha[b]) * clamp01((mezcla - 0.7) / 0.3) * (foco !== null ? 0.5 : 1);
        tAlpha[k * 2] = al; tAlpha[k * 2 + 1] = al;
      }
      geoT.attributes.position.needsUpdate = true;
      geoT.attributes.aAlpha.needsUpdate = true;
    }
    soloAgujero.forEach(o => { o.visible = hayAgujero; });

    uniPolvo.uTime.value = reloj;
    uniPolvo.uIntro.value = introE;
    uniFondo.uTime.value = reloj;
    uniFondo.uIntro.value = introE;

    // proyección a pantalla (para el puntero y las etiquetas)
    camera.updateMatrixWorld();
    const w = tam.w, h = tam.h;
    for (let i = 0; i < N; i++) {
      tmp.copy(posAct[i]).project(camera);
      const p = pantalla[i];
      p.ok = tmp.z < 1 && tmp.z > -1;
      p.x = (tmp.x * 0.5 + 0.5) * w;
      p.y = (-tmp.y * 0.5 + 0.5) * h;
      p.z = tmp.z;
      const dist = camera.position.distanceTo(posAct[i]);
      p.r = Math.min(90, (eTam[i] * escalaPx) / Math.max(dist, 1));
    }
    if (ultimoMov && !arrastrando) {
      const i = estrellaEn(ultimoMov.x, ultimoMov.y);
      hover = i;
      raiz.classList.toggle("gc-sobre", i !== null);
    } else if (!ultimoMov) raiz.classList.remove("gc-sobre");

    // etiquetas de galaxias
    const dEncuadre = distanciaEncuadre();
    for (const g of galaxias) {
      const e = etiquetasGal[g.gi];
      const eG = avance(0.5);
      const cG = enAnillo((ANILLO_DENTRO + ANILLO_FUERA) / 2, g.sector.ang, 0, reloj, tmp2).lerp(g.pos, 1 - eG);
      const dist = camera.position.distanceTo(cG);
      tmp.copy(cG).project(camera);
      const enFrente = tmp.z < 1 && tmp.z > -1;
      const pr = (g.radio * escalaPx) / Math.max(dist, 1);
      const agu = modo === "agujero";
      anchoGal[g.gi] = anchoGal[g.gi] || e.el.offsetWidth || 120;
      e.x = (tmp.x * 0.5 + 0.5) * w - (agu ? anchoGal[g.gi] / 2 : pr * 0.3);
      e.y = (-tmp.y * 0.5 + 0.5) * h - (agu ? 14 : pr * 0.62);
      let a = enFrente ? clamp01(1.6 - dist / (dEncuadre * 1.6)) : 0;
      a = Math.max(enFrente ? 0.35 : 0, a) * (galFoco !== null && galFoco !== g.gi ? 0.45 : 1) * (foco !== null && !galsFoco.has(g.gi) ? 0.4 : 1) * clamp01(introE * 2 - 0.8) * clamp01(Math.abs(mezcla - 0.5) * 4 - 1);
      e.a = a;
      e.el.style.transform = `translate3d(${e.x.toFixed(1)}px, ${e.y.toFixed(1)}px, 0)`;
      e.el.style.opacity = a.toFixed(3);
    }

    // Etiquetas de notas: primero la del foco, luego los hubs y después las vecinas,
    // saltándose las que se encimarían con otra etiqueta o con el tooltip.
    const candidatas = [];
    if (foco !== null) candidatas.push(foco);
    if (!crecer.activo && modo !== "agujero") fijas.forEach(i => candidatas.push(i));
    if (foco !== null) [...vecFoco].sort((a, b) => nodos[b].grado - nodos[a].grado).slice(0, seleccion !== null ? 18 : 8).forEach(v => candidatas.push(v));
    const cajas = [];
    if (!crecer.activo && !limpia) galaxias.forEach(g => {
      const e = etiquetasGal[g.gi];
      if (e.a < 0.1) return;
      anchoGal[g.gi] = anchoGal[g.gi] || e.el.offsetWidth || 120;
      cajas.push([e.x - 4, e.y - 3, e.x + anchoGal[g.gi] + 4, e.y + (modo === "agujero" ? 30 : 17)]);
    });
    if (hover !== null && pantalla[hover].ok) cajas.push([pantalla[hover].x - 120, pantalla[hover].y - 62, pantalla[hover].x + 120, pantalla[hover].y - 2]);
    const elegidas = new Set();
    for (const i of candidatas) {
      const p = pantalla[i];
      if (elegidas.has(i) || i === hover || !p.ok || !visible[i]) continue;
      const x = p.x + Math.max(8, p.r * 0.2) + 6;
      const caja = [x - 3, p.y - 9, x + anchoTexto(i) + 3, p.y + 9];
      if (cajas.some(c => caja[0] < c[2] && caja[2] > c[0] && caja[1] < c[3] && caja[3] > c[1])) continue;
      cajas.push(caja);
      elegidas.add(i);
    }
    for (const i of elegidas) etiquetaNota(i);
    etiquetasNota.forEach((e, i) => {
      const p = pantalla[i];
      const objA = elegidas.has(i) ? clamp01(eAlpha[i] * 1.2) * (foco !== null && !(i === foco || vecFoco.has(i)) ? 0.25 : 1) : 0;
      e.a += (objA - e.a) * (1 - Math.exp(-dt * 10));
      e.vis = e.a > 0.02;
      e.x = p.x + Math.max(8, p.r * 0.2) + 6;
      e.y = p.y;
      e.el.style.opacity = e.a.toFixed(3);
      e.el.style.transform = `translate3d(${e.x.toFixed(1)}px, ${e.y.toFixed(1)}px, 0) translateY(-50%)`;
    });

    // tooltip de la estrella bajo el puntero
    if (hover !== null && pantalla[hover].ok) {
      const n = nodos[hover], g = galaxias[n.g];
      const html = `<b>${escaparHTML(n.id)}</b><small><i style="--c:${g.hex}"></i>${escaparHTML(g.nombre || "")} · ${n.grado} ${n.grado === 1 ? "enlace" : "enlaces"}</small>`;
      if (tip.dataset.i !== String(hover) || tip.dataset.c !== g.hex) { tip.innerHTML = html; tip.dataset.i = String(hover); tip.dataset.c = g.hex; }
      tip.style.transform = `translate3d(${pantalla[hover].x.toFixed(1)}px, ${(pantalla[hover].y - Math.max(10, pantalla[hover].r * 0.18)).toFixed(1)}px, 0) translate(-50%, -100%)`;
      tip.classList.add("visible");
    } else tip.classList.remove("visible");

    dibujar();
    if (grabacion) componerGrabacion();
  }
  raf = requestAnimationFrame(cuadro);

  return {
    estadoCamara: () => ({ pos: camera.position.toArray(), obj: controls.target.toArray() }),
    crecer: () => iniciarCrecer(),
    tecla: k => accionTecla(k),
    destruir() {
      cancelAnimationFrame(raf);
      clearTimeout(avisoT);
      if (grabacion) detenerGrabacion();
      ro.disconnect();
      limpiezas.forEach(f => f());
      controls.dispose();
      scene.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
      texturas.forEach(t => t.dispose());
      rtEscena.dispose();
      if (rtCielo) rtCielo.dispose();
      niveles.forEach(par => par.forEach(rt => rt.dispose()));
      materialesPost.forEach(m => m.dispose());
      geoQuad.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      raiz.remove();
    },
  };
}
