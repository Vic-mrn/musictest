# AURA · Monochrome Liquid Glass Music Player

Aplicación web de reproductor y visualizador musical con diseño **Liquid Glass monocromático** (sin iluminación de cursor) y sistema de **administrador autenticado** para subir y guardar canciones en la carpeta `music/` de la web, dejando al resto de visitantes en **modo solo reproducción**.

## Cómo funciona la arquitectura (GitHub Pages)

- **Visitantes públicos (por defecto)**: Al abrir la web, la app carga `./music/catalog.json` y reproduce las pistas guardadas dentro de `music/`. Los visitantes **no ven controles de subida ni botones de eliminación**; únicamente pueden buscar, reproducir, ecualizar y disfrutar los 4 visualizadores monocromáticos.
- **Administrador autenticado**:
  - **En GitHub Pages (Producción)**: Haz clic en **Admin → GitHub Pages**, ingresa tu repositorio (`usuario/repo`, se autodetecta en `*.github.io`), rama (`main`) y un **GitHub Fine-Grained Personal Access Token** con permiso `Contents: Read & Write` sobre ese repositorio.
  - La app verifica tus permisos directamente contra la API de GitHub. Una vez autenticado, puedes arrastrar o subir archivos de audio que se guardan automáticamente en `music/` (junto con carátulas en `music/covers/` y el índice `music/catalog.json`). GitHub Actions redespliega la página y todos los visitantes ya pueden escuchar las canciones subidas.
  - **En desarrollo local (PC)**: En la pestaña **Carpeta Local** puedes autenticarte (usuario por defecto `admin`, contraseña por defecto `aura2026`, configurable en `js/config.js`) y vincular directamente tu carpeta `music/` del proyecto en Chrome/Edge para guardar los archivos en disco antes de hacer `git push`.

## Estructura del proyecto

```text
.
├── index.html                  # Interfaz principal y modal de autenticación Admin
├── .nojekyll                   # Desactiva procesamiento Jekyll en GitHub Pages
├── .github/
│   └── workflows/
│       └── deploy.yml          # Despliegue automático en GitHub Pages
├── music/
│   └── catalog.json            # Índice público de pistas guardadas en /music
├── css/
│   ├── variables.css           # Paleta Liquid Glass monocromática (Obsidiana / Alabastro)
│   └── styles.css              # Diseño sin brillo de cursor + reglas por rol Admin/Público
└── js/
    ├── config.js               # Autodetección de repo GitHub y configuración local
    ├── storage.js              # Respaldo opcional en IndexedDB para borradores locales
    ├── metadata.js             # Lector nativo ID3v2 (título, artista, álbum y carátula)
    ├── admin.js                # Autenticación Admin + guardado en /music vía GitHub API / Disco
    ├── visualizer.js           # Motor Web Audio API, EQ y 4 visualizadores monocromáticos
    └── app.js                  # Controlador principal y atajos de teclado
```

## Publicación en GitHub Pages

1. Sube este proyecto a un repositorio en GitHub en la rama `main`:
   ```bash
   git init
   git add .
   git commit -m "feat: AURA Monochrome Liquid Glass Player"
   git branch -M main
   git remote add origin https://github.com/TU-USUARIO/TU-REPOSITORIO.git
   git push -u origin main
   ```
2. En tu repositorio entra a **Settings → Pages → Build and deployment → Source** y selecciona **GitHub Actions**.
3. Crea un **Fine-Grained Personal Access Token** en GitHub (**Settings → Developer settings → Personal access tokens → Fine-grained tokens**):
   - **Repository access**: selecciona únicamente este repositorio.
   - **Permissions → Repository permissions → Contents**: `Read and write`.
4. Abre tu sitio publicado (`https://TU-USUARIO.github.io/TU-REPOSITORIO/`), pulsa **Admin**, autentícate con tu token y sube tus canciones a `/music`. Cualquier otra persona que entre a la URL podrá únicamente reproducirlas.
