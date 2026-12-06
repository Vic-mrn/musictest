/* ==========================================================================
   AURA · Admin Auth & /music/ Repository / Folder Publisher
   Permite autenticar a un administrador y guardar pistas + music/catalog.json
   directamente en la carpeta music/ de la web (vía GitHub API en GitHub Pages
   o vía File System Access API en desarrollo local).
   ========================================================================== */

(function (global) {
  "use strict";

  const SESSION_KEY = "aura_admin_session_v1";
  let localMusicDirHandle = null;

  /* ========================================================================
     Utilidades de codificación y nombres de archivo
     ======================================================================== */
  function slugifyFilename(name) {
    const extMatch = String(name || "").match(/\.([a-z0-9]{2,5})$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : "mp3";
    const stem = String(name || "track")
      .replace(/\.[^/.]+$/, "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);

    return `${Date.now()}-${stem || "audio"}.${ext}`;
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const str = String(reader.result || "");
        const commaIdx = str.indexOf(",");
        resolve(commaIdx >= 0 ? str.slice(commaIdx + 1) : str);
      };
      reader.onerror = () => reject(new Error("No se pudo leer el archivo de audio."));
      reader.readAsDataURL(blob);
    });
  }

  function utf8ToBase64(text) {
    const bytes = new TextEncoder().encode(text);
    const chunkSize = 0x8000;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function base64ToUtf8(b64) {
    const clean = String(b64 || "").replace(/\s+/g, "");
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8").decode(bytes);
  }

  async function sha256Hex(text) {
    const data = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  /* ========================================================================
     Gestión de sesión Admin (en sessionStorage)
     ======================================================================== */
  function getSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.mode ? parsed : null;
    } catch (_err) {
      return null;
    }
  }

  function saveSession(session) {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (_err) {
      // Ignorar si sessionStorage está restringido
    }
  }

  function logout() {
    localMusicDirHandle = null;
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (_err) {
      // Ignorar
    }
  }

  /* ========================================================================
     Catálogo público (solo lectura para visitantes)
     ======================================================================== */
  async function fetchPublicCatalog() {
    const catalogPath = (global.AURAConfig && global.AURAConfig.catalogPath) || "music/catalog.json";
    try {
      const url = `./${catalogPath}?t=${Date.now()}`;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return { tracks: [], source: "empty" };
      const data = await res.json();
      const tracks = Array.isArray(data.tracks) ? data.tracks : [];
      return { tracks, source: "public" };
    } catch (_err) {
      return { tracks: [], source: "offline" };
    }
  }

  /* ========================================================================
     GitHub REST API (Publicación real a /music en GitHub Pages)
     ======================================================================== */
  async function githubRequest(path, token, options = {}) {
    const res = await fetch(`https://api.github.com${path}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(options.headers || {}),
      },
    });

    if (!res.ok) {
      let msg = `Error GitHub (${res.status})`;
      try {
        const body = await res.json();
        if (body && body.message) msg = body.message;
      } catch (_e) {
        // Usar mensaje por defecto
      }
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }

    if (res.status === 204) return null;
    return res.json();
  }

  async function loginWithGitHub({ repo, branch, token }) {
    const cleanRepo = String(repo || "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, "");
    const cleanBranch = String(branch || "main").trim() || "main";
    const cleanToken = String(token || "").trim();

    if (!/^[^/\s]+\/[^/\s]+$/.test(cleanRepo)) {
      throw new Error("Ingresa el repositorio con el formato usuario/repositorio.");
    }
    if (!cleanToken) {
      throw new Error("Ingresa tu GitHub Personal Access Token.");
    }

    // Verificar identidad y permisos de escritura sobre el repositorio
    const [userData, repoData] = await Promise.all([
      githubRequest("/user", cleanToken),
      githubRequest(`/repos/${cleanRepo}`, cleanToken),
    ]);

    if (!repoData.permissions || !repoData.permissions.push) {
      throw new Error("Este token no tiene permisos de escritura (Contents: Read & Write) en el repositorio.");
    }

    const session = {
      mode: "github",
      repo: cleanRepo,
      branch: cleanBranch,
      token: cleanToken,
      username: userData.login || "admin",
    };

    saveSession(session);
    return session;
  }

  async function getGitHubFile(session, filePath) {
    try {
      return await githubRequest(
        `/repos/${session.repo}/contents/${filePath}?ref=${encodeURIComponent(session.branch)}`,
        session.token
      );
    } catch (err) {
      if (err.status === 404) return null;
      throw err;
    }
  }

  async function putGitHubFile(session, filePath, base64Content, message, sha) {
    const payload = {
      message,
      content: base64Content,
      branch: session.branch,
    };
    if (sha) payload.sha = sha;

    return githubRequest(`/repos/${session.repo}/contents/${filePath}`, session.token, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }

  async function deleteGitHubFile(session, filePath, message) {
    const existing = await getGitHubFile(session, filePath);
    if (!existing || !existing.sha) return;

    await githubRequest(`/repos/${session.repo}/contents/${filePath}`, session.token, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        sha: existing.sha,
        branch: session.branch,
      }),
    });
  }

  async function readGitHubCatalog(session) {
    const catalogPath = global.AURAConfig.catalogPath;
    const existing = await getGitHubFile(session, catalogPath);
    if (!existing) {
      return { sha: null, data: { version: 1, updatedAt: null, tracks: [] } };
    }
    const parsed = JSON.parse(base64ToUtf8(existing.content));
    return {
      sha: existing.sha,
      data: {
        version: 1,
        updatedAt: parsed.updatedAt || null,
        tracks: Array.isArray(parsed.tracks) ? parsed.tracks : [],
      },
    };
  }

  async function publishTrackToGitHub(session, trackMeta, audioFile, onProgress) {
    const maxBytes = global.AURAConfig.maxUploadSizeBytes;
    if (audioFile.size > maxBytes) {
      throw new Error(`El archivo supera el límite recomendado de ${Math.round(maxBytes / (1024 * 1024))} MB.`);
    }

    const musicDir = global.AURAConfig.musicFolder;
    const safeName = slugifyFilename(audioFile.name);
    const filePath = `${musicDir}/${safeName}`;

    onProgress?.(18, `Codificando ${trackMeta.title}...`);
    const audioBase64 = await blobToBase64(audioFile);

    onProgress?.(46, `Subiendo archivo a /${filePath}...`);
    await putGitHubFile(
      session,
      filePath,
      audioBase64,
      `music: add ${trackMeta.title}`,
      null
    );

    let coverPath = null;
    if (trackMeta.coverDataUrl && trackMeta.coverDataUrl.includes(",")) {
      onProgress?.(68, "Guardando carátula en /music/covers...");
      coverPath = `${musicDir}/covers/${trackMeta.id}.jpg`;
      const coverBase64 = trackMeta.coverDataUrl.split(",")[1];
      await putGitHubFile(
        session,
        coverPath,
        coverBase64,
        `music: add cover for ${trackMeta.title}`,
        null
      );
    }

    onProgress?.(84, "Actualizando music/catalog.json...");
    const { sha, data } = await readGitHubCatalog(session);

    const publicTrack = {
      id: trackMeta.id,
      title: trackMeta.title,
      artist: trackMeta.artist,
      album: trackMeta.album || "",
      duration: trackMeta.duration || 0,
      format: trackMeta.format || "AUDIO",
      size: audioFile.size || 0,
      addedAt: trackMeta.addedAt || Date.now(),
      file: filePath,
      cover: coverPath,
    };

    data.tracks.push(publicTrack);
    data.updatedAt = new Date().toISOString();

    const jsonB64 = utf8ToBase64(JSON.stringify(data, null, 2) + "\n");
    await putGitHubFile(
      session,
      global.AURAConfig.catalogPath,
      jsonB64,
      `music: update catalog (+${trackMeta.title})`,
      sha
    );

    onProgress?.(100, "Publicado en /music");
    return publicTrack;
  }

  async function deleteTrackFromGitHub(session, track) {
    if (track.file) {
      await deleteGitHubFile(session, track.file, `music: remove ${track.title}`);
    }
    if (track.cover && track.cover.startsWith(`${global.AURAConfig.musicFolder}/`)) {
      await deleteGitHubFile(session, track.cover, `music: remove cover for ${track.title}`);
    }

    const { sha, data } = await readGitHubCatalog(session);
    data.tracks = data.tracks.filter((t) => t.id !== track.id);
    data.updatedAt = new Date().toISOString();

    const jsonB64 = utf8ToBase64(JSON.stringify(data, null, 2) + "\n");
    await putGitHubFile(
      session,
      global.AURAConfig.catalogPath,
      jsonB64,
      `music: update catalog (-${track.title})`,
      sha
    );
  }

  /* ========================================================================
     Modo Carpeta Local (Desarrollo / PC con File System Access API)
     ======================================================================== */
  async function loginLocal({ username, password }) {
    const cfg = global.AURAConfig;
    const cleanUser = String(username || "").trim();
    const cleanPass = String(password || "");

    if (cleanUser !== cfg.localAdminUser) {
      throw new Error("Usuario administrador incorrecto.");
    }

    let validPass = false;
    if (cfg.localAdminPasswordHash) {
      const hashed = await sha256Hex(cleanPass);
      validPass = hashed.toLowerCase() === cfg.localAdminPasswordHash.toLowerCase();
    } else {
      validPass = cleanPass === cfg.localAdminPasscode;
    }

    if (!validPass) {
      throw new Error("Contraseña de administrador incorrecta.");
    }

    const session = {
      mode: "local",
      username: cleanUser,
      repo: "carpeta local",
      branch: "local",
    };

    saveSession(session);
    return session;
  }

  async function connectLocalMusicFolder() {
    if (!("showDirectoryPicker" in global)) {
      throw new Error("Tu navegador no soporta acceso directo a carpetas locales (usa Chrome o Edge, o usa el modo GitHub Pages).");
    }
    localMusicDirHandle = await global.showDirectoryPicker({ mode: "readwrite" });
    return localMusicDirHandle.name;
  }

  function hasLocalFolderHandle() {
    return Boolean(localMusicDirHandle);
  }

  async function publishTrackToLocalFolder(trackMeta, audioFile, currentTracks, onProgress) {
    const musicDir = global.AURAConfig.musicFolder;
    const safeName = slugifyFilename(audioFile.name);
    const filePath = `${musicDir}/${safeName}`;

    const publicTrack = {
      id: trackMeta.id,
      title: trackMeta.title,
      artist: trackMeta.artist,
      album: trackMeta.album || "",
      duration: trackMeta.duration || 0,
      format: trackMeta.format || "AUDIO",
      size: audioFile.size || 0,
      addedAt: trackMeta.addedAt || Date.now(),
      file: filePath,
      cover: trackMeta.coverDataUrl || null,
    };

    // Si el admin vinculó la carpeta /music de su proyecto, escribir archivos reales en disco
    if (localMusicDirHandle) {
      onProgress?.(40, `Guardando ${safeName} en carpeta local...`);
      const audioHandle = await localMusicDirHandle.getFileHandle(safeName, { create: true });
      const audioWriter = await audioHandle.createWritable();
      await audioWriter.write(audioFile);
      await audioWriter.close();

      if (trackMeta.coverDataUrl && trackMeta.coverDataUrl.includes(",")) {
        const coversDir = await localMusicDirHandle.getDirectoryHandle("covers", { create: true });
        const coverName = `${trackMeta.id}.jpg`;
        const coverBlob = await (await fetch(trackMeta.coverDataUrl)).blob();
        const coverHandle = await coversDir.getFileHandle(coverName, { create: true });
        const coverWriter = await coverHandle.createWritable();
        await coverWriter.write(coverBlob);
        await coverWriter.close();
        publicTrack.cover = `${musicDir}/covers/${coverName}`;
      }

      onProgress?.(82, "Actualizando catalog.json en disco...");
      const nextCatalog = {
        version: 1,
        updatedAt: new Date().toISOString(),
        tracks: [...currentTracks.map((t) => ({
          id: t.id,
          title: t.title,
          artist: t.artist,
          album: t.album || "",
          duration: t.duration || 0,
          format: t.format || "AUDIO",
          size: t.size || 0,
          addedAt: t.addedAt || Date.now(),
          file: t.file,
          cover: t.cover || null,
        })), publicTrack],
      };

      const catHandle = await localMusicDirHandle.getFileHandle("catalog.json", { create: true });
      const catWriter = await catHandle.createWritable();
      await catWriter.write(JSON.stringify(nextCatalog, null, 2) + "\n");
      await catWriter.close();

      onProgress?.(100, "Guardado en carpeta /music");
      return { track: publicTrack, savedToDisk: true };
    }

    // Sin carpeta vinculada: guardar en IndexedDB como borrador local
    onProgress?.(75, "Guardando en borrador local del navegador...");
    await global.AURAStorage.saveTrack({ ...publicTrack, blob: audioFile, coverDataUrl: trackMeta.coverDataUrl });
    onProgress?.(100, "Guardado localmente");
    return { track: { ...publicTrack, blob: audioFile, coverDataUrl: trackMeta.coverDataUrl, isDraft: true }, savedToDisk: false };
  }

  async function deleteTrackFromLocalFolder(track, remainingTracks) {
    if (track.isDraft) {
      await global.AURAStorage.deleteTrack(track.id);
      return;
    }

    if (localMusicDirHandle && track.file) {
      const fileName = track.file.split("/").pop();
      try {
        await localMusicDirHandle.removeEntry(fileName);
      } catch (_err) {
        // Ignorar si ya no existe en disco
      }

      const nextCatalog = {
        version: 1,
        updatedAt: new Date().toISOString(),
        tracks: remainingTracks
          .filter((t) => !t.isDraft)
          .map((t) => ({
            id: t.id,
            title: t.title,
            artist: t.artist,
            album: t.album || "",
            duration: t.duration || 0,
            format: t.format || "AUDIO",
            size: t.size || 0,
            addedAt: t.addedAt || Date.now(),
            file: t.file,
            cover: t.cover || null,
          })),
      };

      const catHandle = await localMusicDirHandle.getFileHandle("catalog.json", { create: true });
      const catWriter = await catHandle.createWritable();
      await catWriter.write(JSON.stringify(nextCatalog, null, 2) + "\n");
      await catWriter.close();
    }
  }

  global.AURAAdmin = {
    getSession,
    logout,
    fetchPublicCatalog,
    loginWithGitHub,
    publishTrackToGitHub,
    deleteTrackFromGitHub,
    loginLocal,
    connectLocalMusicFolder,
    hasLocalFolderHandle,
    publishTrackToLocalFolder,
    deleteTrackFromLocalFolder,
  };
})(window);
