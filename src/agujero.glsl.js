// Shaders del modo "Agujero negro". Los une al motor universo.js.
// La luz se curva integrando geodésicas de Schwarzschild (unidades: radio del horizonte = 1),
// solo dentro de un cuadrado alrededor del agujero: así lo aguanta una gráfica integrada.

// Posición de una partícula al pasar de galaxia (e = 0) a agujero negro (e = 1): cae girando.
export const GLSL_MEZCLA = /* glsl */ `
uniform float uModo;
uniform vec3 uEjeU;
uniform vec3 uEjeV;
uniform vec3 uEjeW;
float avance(float retraso) {
  float t = clamp(uModo * 1.4 - retraso * 0.4, 0.0, 1.0);
  return t * t * t * (t * (6.0 * t - 15.0) + 10.0);
}
vec3 caida(vec3 a, vec3 b, float e) {
  vec3 p = mix(a, b, e);
  float g = 4.0 * e * (1.0 - e) * 1.25, x = dot(p, uEjeU), y = dot(p, uEjeV), z = dot(p, uEjeW);
  float c = cos(g), s = sin(g);
  return uEjeU * (x * c - y * s) + uEjeV * (x * s + y * c) + uEjeW * z;
}`;

const RUIDO = /* glsl */ `
float azar3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float ruido(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(azar3(i), azar3(i + vec3(1,0,0)), f.x), mix(azar3(i + vec3(0,1,0)), azar3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(azar3(i + vec3(0,0,1)), azar3(i + vec3(1,0,1)), f.x), mix(azar3(i + vec3(0,1,1)), azar3(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

// Cielo: nubes grises sobre índigo. Se calcula una sola vez y queda en una textura.
export const FRAG_HORNEAR = /* glsl */ `
varying vec2 vUv;
uniform vec3 uBanda;
${RUIDO}
float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 7; i++) { s += a * ruido(p); p = p * 2.07 + 17.3; a *= 0.52; } return s; }
void main() {
  float lon = (vUv.x - 0.5) * 6.2831853, lat = (vUv.y - 0.5) * 3.14159265;
  vec3 d = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
  vec3 q = d * 3.2;
  float f = fbm(q + 1.4 * vec3(fbm(q + 3.1), fbm(q + 9.7), fbm(q + 21.2)));
  float k = dot(d, uBanda) * 2.3;
  float banda = exp(-k * k) * smoothstep(0.32, 0.62, fbm(d * 1.7 + 5.0));
  float nube = smoothstep(0.47, 0.74, f) * banda;
  vec3 base = mix(vec3(0.0045, 0.0055, 0.018), vec3(0.012, 0.012, 0.044), fbm(d * 1.3 + 40.0));
  gl_FragColor = vec4(base + vec3(0.088, 0.09, 0.118) * nube * (0.45 + 0.9 * f), 1.0);
}`;

const CIELO = /* glsl */ `
vec3 cielo(vec3 d) {
  return texture2D(tCielo, vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5)).rgb;
}`;
export const VERT_CIELO = /* glsl */ `
varying vec3 vDir;
void main() { vDir = position; gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); }`;
export const FRAG_CIELO = /* glsl */ `
uniform sampler2D tCielo;
uniform float uOp;
varying vec3 vDir;
${CIELO}
void main() { gl_FragColor = vec4(cielo(normalize(vDir)) * uOp, 1.0); }`;

export const VERT_AGUJERO = /* glsl */ `
uniform float uLado;
varying vec3 vMundo;
void main() {
  // Cuadrado que siempre mira a la cámara, centrado en el agujero.
  vec3 der = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 arr = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vMundo = (der * position.x + arr * position.y) * uLado;
  gl_Position = projectionMatrix * viewMatrix * vec4(vMundo, 1.0);
}`;
export const FRAG_AGUJERO = /* glsl */ `
#define PASOS 80
#define BORDE 13.0
#define DENTRO 2.5
#define FUERA 7.7
uniform sampler2D tCielo;
uniform float uTime;
uniform float uRs;
uniform float uOp;
uniform vec3 uNormal;
uniform vec3 uDA;
uniform vec3 uDB;
varying vec3 vMundo;
${RUIDO}
${CIELO}
float vetas(float r, float a, float t) {
  a -= 2.6 * pow(r, -1.5) * t;
  vec3 p = vec3(r * 3.6, cos(a) * 2.3, sin(a) * 2.3);
  return 0.6 * ruido(p) + 0.4 * ruido(p * vec3(2.7, 1.9, 1.9) + 11.0);
}
vec4 disco(vec3 q, vec3 v) {
  float r = length(q);
  float k = (r - DENTRO) / (FUERA - DENTRO);
  if (k <= 0.0 || k >= 1.0) return vec4(0.0);
  float a = atan(dot(q, uDB), dot(q, uDA));
  // Dos fases cruzadas: el gas gira más rápido adentro sin que las vetas se enrollen al infinito.
  float f1 = fract(uTime / 16.0), f2 = fract(f1 + 0.5);
  float n = mix(vetas(r, a, f1 * 16.0), vetas(r, a + 2.1, f2 * 16.0), abs(2.0 * f1 - 1.0));
  float dens = smoothstep(0.0, 0.07, k) * pow(1.0 - k, 1.35) * (0.25 + 1.5 * smoothstep(0.25, 0.8, n));
  vec3 c = mix(vec3(1.0, 0.88, 0.66), vec3(1.0, 0.64, 0.27), smoothstep(0.0, 0.4, k));
  c = mix(c, vec3(0.86, 0.42, 0.16), smoothstep(0.35, 1.0, k));
  // El lado del disco que viene hacia la cámara se ve más brillante (efecto Doppler relativista).
  float beta = 0.42 * sqrt(DENTRO / r);
  float dop = pow(1.0 / (1.0 + beta * dot(normalize(cross(uNormal, q)), v)), 2.6);
  return vec4(c * dens * dop * 1.55 * (0.6 + 1.1 * exp(-k * 5.0)), clamp(dens * 0.9, 0.0, 0.94));
}
void main() {
  vec3 ro = cameraPosition / uRs, v = normalize(vMundo - cameraPosition);
  float b = dot(ro, v), h = b * b - dot(ro, ro) + BORDE * BORDE;
  if (h < 0.0) discard;
  vec3 p = ro + v * max(0.0, -b - sqrt(h));
  vec3 L = cross(p, v);
  float h2 = dot(L, L), acc = 0.0, dentro = 0.0;
  vec3 col = vec3(0.0);
  for (int i = 0; i < PASOS; i++) {
    float r = length(p);
    if (r < 1.02) { dentro = 1.0; break; }
    if (r > BORDE && dot(p, v) > 0.0) break;
    float dt = clamp(r * 0.13, 0.05, 0.9);
    v -= 1.5 * h2 * p / pow(r, 5.0) * dt;
    vec3 q = p + v * dt;
    float ya = dot(p, uNormal), yb = dot(q, uNormal);
    if (ya * yb < 0.0) {
      vec4 d = disco(mix(p, q, ya / (ya - yb)), normalize(v));
      col += (1.0 - acc) * d.rgb;
      acc += (1.0 - acc) * d.a;
    }
    p = q;
  }
  // El cielo que se ve cerca del agujero llega deformado por la lente gravitacional.
  float lente = 1.0 - smoothstep(4.5, 9.5, sqrt(h2));
  if (dentro < 0.5) {
    vec3 s = normalize(v);
    vec3 celda = floor(s * 70.0);
    float e = smoothstep(2.8, 3.6, sqrt(h2)) * step(0.985, azar3(celda + 7.0)) * smoothstep(0.35, 0.0, length(fract(s * 70.0) - 0.5));
    col += (1.0 - acc) * lente * (cielo(s) + vec3(0.8, 0.86, 1.0) * e);
  }
  gl_FragColor = vec4(col * uOp, max(max(acc, dentro), lente) * uOp);
}`;

// Cometas: arcos de luz que orbitan por fuera. aArco = radio, fase, velocidad, largo.
const ORBITA = /* glsl */ `
uniform vec3 uEjeU;
uniform vec3 uEjeV;
uniform vec3 uEjeW;
uniform float uTime;
attribute vec4 aArco;
vec3 orbita(float t) {
  float a = aArco.y + aArco.z * uTime - sign(aArco.z) * t * aArco.w;
  return aArco.x * (uEjeU * cos(a) + uEjeV * sin(a) + uEjeW * 0.12 * sin(a + aArco.y * 3.0));
}`;
export const VERT_ARCO = /* glsl */ `
${ORBITA}
uniform vec2 uPant;
attribute vec2 aLugar; // posición en la cola (0 = cabeza) y lado
varying float vT;
varying float vL;
void main() {
  vT = aLugar.x; vL = aLugar.y;
  vec4 a = projectionMatrix * viewMatrix * vec4(orbita(aLugar.x), 1.0);
  vec4 b = projectionMatrix * viewMatrix * vec4(orbita(aLugar.x + 0.01), 1.0);
  vec2 d = normalize((b.xy / b.w - a.xy / a.w) * uPant + 1e-5);
  a.xy += vec2(-d.y, d.x) * aLugar.y * mix(1.9, 0.9, aLugar.x) / uPant * 2.0 * a.w;
  gl_Position = a;
}`;
export const FRAG_ARCO = /* glsl */ `
uniform float uOp;
varying float vT;
varying float vL;
void main() {
  float a = pow(1.0 - vT, 1.6) * (1.0 - smoothstep(0.35, 1.0, abs(vL)));
  gl_FragColor = vec4(vec3(0.9, 0.95, 0.92) * a * uOp, 1.0);
}`;
export const VERT_CABEZA = /* glsl */ `
${ORBITA}
uniform float uRatio;
void main() { gl_Position = projectionMatrix * viewMatrix * vec4(orbita(0.0), 1.0); gl_PointSize = 15.0 * uRatio; }`;
export const FRAG_CABEZA = /* glsl */ `
uniform float uOp;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  gl_FragColor = vec4(vec3(0.95, 0.98, 1.0) * (1.6 * exp(-d * 26.0) + 0.3 * exp(-d * 5.0) * max(0.0, 1.0 - d)) * uOp, 1.0);
}`;
