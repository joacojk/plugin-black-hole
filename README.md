# Agujero Negro 3D

Plugin de Obsidian. Tus notas como constelaciones alrededor de un agujero negro que curva la luz.

![Agujero Negro 3D](capturas/agujero-negro.png)

- **Agujero negro** con disco de gas y luz curvada: un shader integra geodésicas de Schwarzschild por cada píxel.
- **Constelaciones:** cada carpeta ocupa un sector y sus notas forman grupos de estrellas. Los trazos claros dibujan cada grupo; los enlaces reales se encienden al pasar el mouse.
- **Ver crecer:** el agujero gana masa con cada nota nueva.
- **Al abrir**, las notas parten como galaxias que caen en espiral hacia el agujero.

La captura usa notas inventadas.

## Instalar

1. Crea la carpeta `.obsidian/plugins/agujero-negro-3d/` en tu vault.
2. Copia ahí `main.js`, `manifest.json` y `styles.css`.
3. Recarga Obsidian y activa **Agujero Negro 3D** en los plugins de la comunidad.
4. Ábrelo con el ícono del plugin de la barra lateral.

En los ajustes puedes poner tu nombre, excluir carpetas y elegir la propiedad que guarda la fecha.

## Controles

| Acción | Cómo |
|---|---|
| Ver crecer el vault nota a nota | G |
| Grabar un video (va a Descargas) | R |
| Vista limpia | H |
| Pausar | Espacio |
| Reencuadrar | F |
| Buscar | Ctrl/Cmd + K |
| Acercarse a una nota | Clic |
| Abrir una nota | Doble clic |

## Compilar

```bash
npm install
npm run build
```

El plugin funciona sin conexión y no envía tus notas a ninguna parte.

## Créditos

Hecho con [Three.js](https://threejs.org). El diseño está inspirado en un TikTok de @wayndeer; el código se escribió desde cero.

Licencia MIT.
