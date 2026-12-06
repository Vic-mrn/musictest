/* ==========================================================================
   AURA · Configuración de la Biblioteca Pública y Administrador
   ========================================================================== */

(function (global) {
  "use strict";

  /**
   * Detecta automáticamente "usuario/repositorio" cuando la web corre en
   * GitHub Pages (https://<usuario>.github.io/<repositorio>/).
   */
  function detectGitHubRepo() {
    try {
      const host = global.location.hostname || "";
      const pathParts = (global.location.pathname || "")
        .split("/")
        .filter(Boolean);

      if (host.endsWith(".github.io")) {
        const owner = host.replace(/\.github\.io$/i, "");
        const repo = pathParts.length > 0 ? pathParts[0] : `${owner}.github.io`;
        return `${owner}/${repo}`;
      }
    } catch (_err) {
      // Ignorar fuera de entorno web
    }
    return "";
  }

  global.AURAConfig = {
    // Ruta pública relativa donde se guardan las canciones y el catálogo
    musicFolder: "music",
    catalogPath: "music/catalog.json",

    // Configuración por defecto para publicación desde GitHub Pages
    // Puedes dejar githubRepo vacío para autodetección o escribir "tu-usuario/tu-repo"
    githubRepo: detectGitHubRepo(),
    githubBranch: "main",

    // Tamaño máximo recomendado por pista vía GitHub Contents API (24 MB)
    maxUploadSizeBytes: 24 * 1024 * 1024,

    // Credenciales opcionales para modo Carpeta Local (pruebas sin GitHub API)
    // En producción (GitHub Pages) se autentica con Token GitHub (verificado por la API de GitHub).
    // Si deseas usar SHA-256 para el modo local, coloca el hash hexadecimal en localAdminPasswordHash.
    localAdminUser: "admin",
    localAdminPasscode: "aura2026",
    localAdminPasswordHash: "",
  };
})(window);
