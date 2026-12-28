// Plugin "Agujero Negro 3D": tus notas como constelaciones alrededor de un agujero negro que curva la luz.
// build.mjs lo empaqueta con Three.js en main.js.
import { ItemView, Notice, Plugin, PluginSettingTab, Scope, Setting, debounce } from "obsidian";
import { crearUniverso } from "./universo.js";

const VISTA = "agujero-negro-3d";
const VERSION = "v1.0";

// Cada carpeta de primer nivel es una galaxia y sus subcarpetas son los brazos de la espiral.
const COLORES = ["#00ff88", "#2a6bff", "#ff1a4e", "#8a3ffc", "#2ef2c9", "#ffd23f", "#ff4fd8", "#3dc8ff", "#a3ff3d", "#ff8a5c"];
const AJUSTES = { nombre: "", excluir: "", campoFecha: "date" };
const MAX_GALAXIAS = 20;

// "2026-10-04" -> milisegundos (UTC). Si no hay fecha válida, null.
function leerFecha(v) {
  if (typeof v === "number" && isFinite(v)) return v;
  const m = typeof v === "string" && v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
}
const nombreCarpeta = c => c.replace(/^\d+[-_ ]*/, "").replace(/[-_]+/g, " ").trim() || c;

function construirDatos(app, ajustes) {
  const excluidas = ajustes.excluir.split("\n").map(x => x.trim().replace(/\/+$/, "")).filter(Boolean);
  const archivos = app.vault.getMarkdownFiles()
    .filter(f => !excluidas.some(x => f.path === x || f.path.startsWith(x + "/")))
    .sort((a, b) => a.path.localeCompare(b.path));
  const indice = new Map(archivos.map((f, i) => [f.path, i]));
  const unicas = new Set();
  const resueltos = app.metadataCache.resolvedLinks;
  archivos.forEach((f, i) => {
    for (const destino of Object.keys(resueltos[f.path] || {})) {
      const j = indice.get(destino);
      if (j !== undefined && j !== i) unicas.add(i < j ? `${i}-${j}` : `${j}-${i}`);
    }
  });
  const aristas = [...unicas].map(s => s.split("-").map(Number));
  const vecinos = archivos.map(() => []);
  aristas.forEach(([a, b]) => { vecinos[a].push(b); vecinos[b].push(a); });

  // Galaxia = carpeta de primer nivel. Las notas sueltas en la raíz van a la galaxia con la que más se enlazan.
  const carpeta = archivos.map(f => (f.path.includes("/") ? f.path.split("/")[0] : null));
  carpeta.forEach((c, i) => {
    if (c) return;
    const conteo = {};
    vecinos[i].forEach(v => { if (carpeta[v]) conteo[carpeta[v]] = (conteo[carpeta[v]] || 0) + 1; });
    const mejor = Object.entries(conteo).sort((x, y) => y[1] - x[1])[0];
    carpeta[i] = mejor ? mejor[0] : "Sueltas";
  });
  const cuenta = {};
  carpeta.forEach(c => { cuenta[c] = (cuenta[c] || 0) + 1; });
  let claves = Object.keys(cuenta).sort((a, b) => cuenta[b] - cuenta[a] || a.localeCompare(b));
  if (claves.length > MAX_GALAXIAS) {
    const sobran = new Set(claves.slice(MAX_GALAXIAS - 1));
    carpeta.forEach((c, i) => { if (sobran.has(c)) carpeta[i] = "Otras"; });
    claves = [...claves.slice(0, MAX_GALAXIAS - 1), "Otras"];
  }
  const galaxias = claves.map((c, k) => ({ clave: c, nombre: nombreCarpeta(c), color: COLORES[k % COLORES.length] }));
  const idx = new Map(claves.map((c, k) => [c, k]));

  const nodos = archivos.map((f, i) => {
    const partes = f.path.split("/");
    const fm = app.metadataCache.getFileCache(f)?.frontmatter;
    return {
      id: f.basename,
      ruta: f.path.replace(/\.md$/, ""),
      g: idx.get(carpeta[i]),
      brazo: partes.length > 2 ? partes[1] : "",
      hub: false, // al centro va la nota con más enlaces de cada carpeta
      fecha: leerFecha(fm?.[ajustes.campoFecha]) ?? f.stat.ctime,
    };
  });
  return { vault: app.vault.getName(), galaxias, nodos, aristas, archivos };
}

// Huella de nodos, galaxias y aristas: si no cambia, no hace falta reconstruir.
function firma(d) {
  return d.nodos.map(n => `${n.ruta}@${n.g}`).join("|") + "#" + d.aristas.map(a => a.join("-")).join(",");
}

class GrafoView extends ItemView {
  constructor(leaf, plugin) { super(leaf); this.plugin = plugin; }

  getViewType() { return VISTA; }
  getDisplayText() { return "Agujero Negro 3D"; }
  getIcon() { return "orbit"; }

  async onOpen() {
    this.addAction("refresh-cw", "Actualizar grafo", () => this.reconstruir(true));
    this.contentEl.addClass("agujero-negro-3d");
    // Atajos activos apenas la pestaña del grafo está enfocada (sin tener que hacer clic adentro).
    // Mientras se escribe en un campo de texto, las teclas se dejan pasar.
    if (Scope) {
      this.scope = new Scope(this.app.scope);
      const escribiendo = () => {
        const a = document.activeElement;
        return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable);
      };
      const atajo = k => () => (escribiendo() || !this.motor?.tecla(k)); // false = tecla usada
      for (const k of ["g", "r", "h", "f"]) this.scope.register([], k, atajo(k));
      this.scope.register([], " ", atajo(" "));
      this.scope.register([], "Escape", atajo("escape"));
      this.scope.register(["Mod"], "k", atajo("buscar"));
    }
    // Al recargar Obsidian, esta pestaña se restaura antes de que termine de indexar los enlaces.
    // Por eso se espera a que el layout esté listo, y luego se reconstruye cada vez que Obsidian
    // termina de resolver enlaces, pero solo si cambiaron (editar texto no reinicia el universo).
    this.app.workspace.onLayoutReady(() => this.reconstruir(false));
    const revisar = debounce(() => {
      if (firma(construirDatos(this.app, this.plugin.ajustes)) !== this.firmaActual) this.reconstruir(true);
    }, 800, true);
    this.registerEvent(this.app.metadataCache.on("resolved", revisar));
  }

  async onClose() { this.destruir(); }

  destruir() {
    try { this.motor?.destruir(); } catch (e) { console.error("[Agujero Negro 3D]", e); }
    this.motor = null;
    this.contentEl.empty();
  }

  reconstruir(conservarCamara) {
    const camara = conservarCamara && this.motor ? this.motor.estadoCamara() : null;
    this.destruir();
    try {
      const datos = construirDatos(this.app, this.plugin.ajustes);
      this.firmaActual = firma(datos);
      this.motor = crearUniverso(this.contentEl, datos, {
        version: VERSION,
        nombre: this.plugin.ajustes.nombre,
        intro: !camara,
        camara,
        abrirNota: n => this.app.workspace.getLeaf("tab").openFile(datos.archivos[n.i]),
        guardarVideo: (blob, nombre) => this.guardarVideo(blob, nombre),
      });
    } catch (e) {
      this.mostrarError(e);
    }
  }

  // Las grabaciones van a la carpeta Descargas, no al vault.
  async guardarVideo(blob, nombre) {
    const datos = new Uint8Array(await blob.arrayBuffer());
    try {
      const req = window.require;
      const fs = req("fs"), os = req("os"), path = req("path");
      let carpeta = path.join(os.homedir(), "Downloads");
      if (!fs.existsSync(carpeta)) carpeta = os.homedir();
      const destino = path.join(carpeta, nombre);
      await fs.promises.writeFile(destino, datos);
      new Notice(`Grabación guardada en ${destino}`, 8000);
    } catch (e) {
      console.error("[Agujero Negro 3D] No se pudo guardar en Descargas", e);
      await this.app.vault.createBinary(nombre, datos.buffer);
      new Notice(`Grabación guardada en el vault: ${nombre}`, 8000);
    }
  }

  mostrarError(e) {
    console.error("[Agujero Negro 3D]", e);
    this.contentEl.querySelector(".agujero-negro-3d-error")?.remove();
    this.contentEl.createDiv({ cls: "agujero-negro-3d-error", text: "Error en Agujero Negro 3D: " + (e?.stack || e) });
  }
}

class PestanaAjustes extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    this.containerEl.empty();
    const campo = (clave, nombre, desc, area) => {
      const st = new Setting(this.containerEl).setName(nombre).setDesc(desc);
      st[area ? "addTextArea" : "addText"](t => t.setValue(this.plugin.ajustes[clave]).onChange(async v => {
        this.plugin.ajustes[clave] = v;
        await this.plugin.guardarAjustes();
      }));
    };
    campo("nombre", "Tu nombre", "Aparece en el saludo. Puede quedar vacío.");
    campo("excluir", "Carpetas o notas excluidas", "Una ruta por línea. Ejemplo: Plantillas", true);
    campo("campoFecha", "Campo de fecha", "Propiedad de la nota con la fecha (AAAA-MM-DD) que usa \"ver crecer\". Si falta, se usa la fecha de creación del archivo.");
  }
}

export default class AgujeroNegroPlugin extends Plugin {
  async onload() {
    this.ajustes = Object.assign({}, AJUSTES, await this.loadData());
    this.addSettingTab(new PestanaAjustes(this.app, this));
    this.registerView(VISTA, leaf => new GrafoView(leaf, this));
    this.addRibbonIcon("orbit", "Abrir Agujero Negro 3D", () => this.abrir());
    this.addCommand({ id: "abrir", name: "Abrir grafo 3D", callback: () => this.abrir() });
  }

  async guardarAjustes() {
    await this.saveData(this.ajustes);
    this.refrescar ??= debounce(() => this.app.workspace.getLeavesOfType(VISTA).forEach(l => l.view.reconstruir?.(true)), 800, true);
    this.refrescar();
  }

  async abrir() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VISTA)[0];
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: VISTA, active: true });
    }
    workspace.revealLeaf(leaf);
  }
}
