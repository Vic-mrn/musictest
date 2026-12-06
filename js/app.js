/* ==========================================================================
   AURA · Main Application Controller (Monochrome + Admin /music Publisher)
   - Visitantes públicos: solo reproducción del catálogo publicado en /music.
   - Administrador autenticado: subida, guardado en /music y borrado de pistas.
   ========================================================================== */

(function (global) {
  "use strict";

  const SPEEDS = [0.75, 1.0, 1.25, 1.5];
  const REPEAT_MODES = ["off", "all", "one"];
  const PREFS_KEY = "aura_monochrome_prefs_v2";

  const state = {
    tracks: [],
    currentTrackId: null,
    activeTempUrl: null,
    isPlaying: false,
    isShuffled: false,
    repeatMode: "off",
    speedIndex: 1,
    volume: 0.85,
    lastVolume: 0.85,
    searchQuery: "",
    isSeeking: false,
    isUploading: false,
    theme: "dark",
    vizMode: "liquid",
    eqPreset: "flat",
    adminSession: null,
  };

  // URLs en memoria para reproducción instantánea tras subir mientras GitHub Pages redespliega
  const sessionAudioUrls = new Map();
  const sessionCoverUrls = new Map();

  let visualizer = null;
  let dragDepth = 0;

  const els = {};

  function cacheElements() {
    const ids = [
      "globalDropOverlay",
      "adminSessionPill",
      "adminUserLabel",
      "adminModeTag",
      "uploadHeaderBtn",
      "adminLogoutBtn",
      "adminLoginBtn",
      "themeToggleBtn",
      "visualizerStage",
      "visualizerCanvas",
      "eqPresetSelect",
      "fullscreenBtn",
      "coverImage",
      "coverPlaceholder",
      "stageStatusPill",
      "currentTitle",
      "currentArtist",
      "currentTime",
      "progressBar",
      "progressFill",
      "progressThumb",
      "progressTooltip",
      "totalDuration",
      "speedBtn",
      "audioFormatBadge",
      "shuffleBtn",
      "prevBtn",
      "playPauseBtn",
      "nextBtn",
      "repeatBtn",
      "muteBtn",
      "volumeSlider",
      "libraryStats",
      "linkLocalFolderBtn",
      "refreshCatalogBtn",
      "dropZone",
      "audioFileInput",
      "uploadTargetHint",
      "uploadProgressBox",
      "uploadProgressLabel",
      "uploadProgressPct",
      "uploadProgressFill",
      "searchInput",
      "playlistContainer",
      "emptyLibraryState",
      "adminModalBackdrop",
      "closeAdminModalBtn",
      "tabGithubBtn",
      "tabLocalBtn",
      "githubAuthForm",
      "ghRepoInput",
      "ghBranchInput",
      "ghTokenInput",
      "githubAuthError",
      "githubAuthSubmitBtn",
      "localAuthForm",
      "localUserInput",
      "localPassInput",
      "localAuthError",
      "localAuthSubmitBtn",
      "audioElement",
      "toastContainer",
    ];
    ids.forEach((id) => {
      els[id] = document.getElementById(id);
    });
    els.modeButtons = Array.from(document.querySelectorAll(".mode-btn"));
  }

  /* ========================================================================
     Utilidades
     ======================================================================== */
  function isAdmin() {
    return Boolean(state.adminSession);
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }

  function showToast(message) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    els.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.classList.add("toast-out");
      toast.addEventListener("animationend", () => toast.remove(), { once: true });
    }, 3100);
  }

  function loadPreferences() {
    try {
      const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
      if (saved.theme === "light" || saved.theme === "dark") state.theme = saved.theme;
      if (typeof saved.volume === "number") state.volume = Math.max(0, Math.min(1, saved.volume));
      if (["liquid", "bars", "orb", "particles"].includes(saved.vizMode)) state.vizMode = saved.vizMode;
      if (["flat", "bass", "crystal", "night"].includes(saved.eqPreset)) state.eqPreset = saved.eqPreset;
    } catch (_err) {
      // Ignorar si localStorage no está disponible
    }
  }

  function savePreferences() {
    try {
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({
          theme: state.theme,
          volume: state.volume,
          vizMode: state.vizMode,
          eqPreset: state.eqPreset,
        })
      );
    } catch (_err) {
      // Ignorar errores de cuota
    }
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", theme === "dark" ? "#060608" : "#e7e9ee");
    }
    if (visualizer) visualizer.setTheme(theme);
    savePreferences();
  }

  function resolveAudioSrc(track) {
    if (sessionAudioUrls.has(track.id)) return sessionAudioUrls.get(track.id);
    if (track.blob) {
      if (state.activeTempUrl) URL.revokeObjectURL(state.activeTempUrl);
      state.activeTempUrl = URL.createObjectURL(track.blob);
      return state.activeTempUrl;
    }
    return track.file ? `./${track.file}` : "";
  }

  function resolveCoverSrc(track) {
    if (sessionCoverUrls.has(track.id)) return sessionCoverUrls.get(track.id);
    if (track.coverDataUrl) return track.coverDataUrl;
    if (track.cover) {
      return track.cover.startsWith("data:") ? track.cover : `./${track.cover}`;
    }
    return null;
  }

  /* ========================================================================
     Estado de Sesión Admin y Modal de Autenticación
     ======================================================================== */
  function syncAdminUI() {
    const session = state.adminSession;
    document.body.classList.toggle("is-admin", Boolean(session));

    if (session) {
      els.adminUserLabel.textContent =
        session.mode === "github" ? `@${session.username}` : session.username;
      els.adminModeTag.textContent =
        session.mode === "github"
          ? `· ${session.repo}`
          : global.AURAAdmin.hasLocalFolderHandle()
            ? "· /music disco"
            : "· local";

      els.linkLocalFolderBtn.hidden = session.mode !== "local";
      els.uploadTargetHint.textContent =
        session.mode === "github"
          ? `Publica en ${session.repo}/music · Visible para todos`
          : global.AURAAdmin.hasLocalFolderHandle()
            ? "Guardando directamente en tu carpeta local /music"
            : "Pulsa el icono de carpeta para vincular /music o guarda borrador local";
    } else {
      els.linkLocalFolderBtn.hidden = true;
    }

    renderPlaylist();
  }

  function openAdminModal() {
    els.githubAuthError.hidden = true;
    els.localAuthError.hidden = true;

    if (!els.ghRepoInput.value && global.AURAConfig.githubRepo) {
      els.ghRepoInput.value = global.AURAConfig.githubRepo;
    }
    if (!els.ghBranchInput.value) {
      els.ghBranchInput.value = global.AURAConfig.githubBranch || "main";
    }

    els.adminModalBackdrop.classList.add("is-open");
    els.adminModalBackdrop.setAttribute("aria-hidden", "false");
    setTimeout(() => {
      if (!els.githubAuthForm.hidden) {
        (els.ghRepoInput.value ? els.ghTokenInput : els.ghRepoInput).focus();
      } else {
        els.localUserInput.focus();
      }
    }, 60);
  }

  function closeAdminModal() {
    els.adminModalBackdrop.classList.remove("is-open");
    els.adminModalBackdrop.setAttribute("aria-hidden", "true");
    els.ghTokenInput.value = "";
    els.localPassInput.value = "";
  }

  function switchAuthTab(tab) {
    const isGh = tab === "github";
    els.tabGithubBtn.classList.toggle("active", isGh);
    els.tabGithubBtn.setAttribute("aria-selected", String(isGh));
    els.tabLocalBtn.classList.toggle("active", !isGh);
    els.tabLocalBtn.setAttribute("aria-selected", String(!isGh));
    els.githubAuthForm.hidden = !isGh;
    els.localAuthForm.hidden = isGh;
    els.githubAuthError.hidden = true;
    els.localAuthError.hidden = true;
  }

  async function handleGitHubLoginSubmit(e) {
    e.preventDefault();
    els.githubAuthError.hidden = true;
    els.githubAuthSubmitBtn.disabled = true;
    els.githubAuthSubmitBtn.textContent = "Verificando permisos...";

    try {
      const session = await global.AURAAdmin.loginWithGitHub({
        repo: els.ghRepoInput.value,
        branch: els.ghBranchInput.value,
        token: els.ghTokenInput.value,
      });
      state.adminSession = session;
      closeAdminModal();
      syncAdminUI();
      showToast(`Sesión Admin activa (@${session.username})`);
    } catch (err) {
      els.githubAuthError.textContent = err.message || "No se pudo autenticar con GitHub.";
      els.githubAuthError.hidden = false;
    } finally {
      els.githubAuthSubmitBtn.disabled = false;
      els.githubAuthSubmitBtn.textContent = "Autenticar con GitHub";
    }
  }

  async function handleLocalLoginSubmit(e) {
    e.preventDefault();
    els.localAuthError.hidden = true;
    els.localAuthSubmitBtn.disabled = true;

    try {
      const session = await global.AURAAdmin.loginLocal({
        username: els.localUserInput.value,
        password: els.localPassInput.value,
      });
      state.adminSession = session;
      closeAdminModal();
      await loadLibraryCatalog();
      syncAdminUI();
      showToast("Sesión Admin local activa");
    } catch (err) {
      els.localAuthError.textContent = err.message || "Credenciales incorrectas.";
      els.localAuthError.hidden = false;
    } finally {
      els.localAuthSubmitBtn.disabled = false;
    }
  }

  function handleAdminLogout() {
    global.AURAAdmin.logout();
    state.adminSession = null;
    syncAdminUI();
    showToast("Sesión de administrador cerrada · Modo solo reproducción");
  }

  async function handleLinkLocalFolder() {
    try {
      const folderName = await global.AURAAdmin.connectLocalMusicFolder();
      syncAdminUI();
      showToast(`Carpeta "/${folderName}" vinculada para guardar canciones`);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      showToast(err.message || "No se pudo vincular la carpeta local");
    }
  }

  /* ========================================================================
     Carga del Catálogo Público (/music/catalog.json)
     ======================================================================== */
  async function loadLibraryCatalog(showFeedback = false) {
    const { tracks: publicTracks } = await global.AURAAdmin.fetchPublicCatalog();
    let merged = [...publicTracks];

    // Solo en modo Admin local añadimos borradores guardados en IndexedDB
    if (state.adminSession && state.adminSession.mode === "local") {
      try {
        const drafts = await global.AURAStorage.getAllTracks();
        const existingIds = new Set(merged.map((t) => t.id));
        drafts.forEach((d) => {
          if (!existingIds.has(d.id)) {
            merged.push({ ...d, isDraft: true });
          }
        });
      } catch (_err) {
        // Ignorar
      }
    }

    state.tracks = merged;
    renderPlaylist();

    if (!state.currentTrackId && state.tracks.length > 0) {
      selectAndPlayTrack(state.tracks[0].id, false);
    } else if (state.tracks.length === 0) {
      resetPlayerUI();
    }

    if (showFeedback) {
      showToast(`Catálogo actualizado (${state.tracks.length} pistas)`);
    }
  }

  /* ========================================================================
     Renderizado de la Lista (Seguro + Roles Admin/Visitante)
     ======================================================================== */
  function getFilteredTracks() {
    const q = state.searchQuery.trim().toLowerCase();
    if (!q) return state.tracks;
    return state.tracks.filter(
      (t) =>
        (t.title && t.title.toLowerCase().includes(q)) ||
        (t.artist && t.artist.toLowerCase().includes(q)) ||
        (t.album && t.album.toLowerCase().includes(q))
    );
  }

  function updateLibraryStats() {
    const count = state.tracks.length;
    const label = count === 1 ? "1 pista publicada" : `${count} pistas publicadas`;
    els.libraryStats.textContent = label;
  }

  function renderPlaylist() {
    const filtered = getFilteredTracks();
    els.playlistContainer.innerHTML = "";
    updateLibraryStats();

    if (state.tracks.length === 0) {
      els.emptyLibraryState.hidden = false;
      return;
    }

    els.emptyLibraryState.hidden = true;

    if (filtered.length === 0) {
      const noMatch = document.createElement("div");
      noMatch.className = "empty-state";
      const p = document.createElement("p");
      p.textContent = `Sin resultados para "${state.searchQuery}"`;
      noMatch.appendChild(p);
      els.playlistContainer.appendChild(noMatch);
      return;
    }

    const fragment = document.createDocumentFragment();
    const adminLoggedIn = isAdmin();

    filtered.forEach((track) => {
      const isActive = track.id === state.currentTrackId;
      const item = document.createElement("div");
      item.className = "track-item";
      if (isActive) item.classList.add("is-active");
      if (isActive && state.isPlaying) item.classList.add("is-playing");
      item.setAttribute("role", "listitem");
      item.tabIndex = 0;

      const thumb = document.createElement("div");
      thumb.className = "track-thumb";
      const coverSrc = resolveCoverSrc(track);
      if (coverSrc) {
        const img = document.createElement("img");
        img.src = coverSrc;
        img.alt = "";
        img.loading = "lazy";
        thumb.appendChild(img);
      } else {
        thumb.innerHTML =
          '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
      }

      const eqBars = document.createElement("div");
      eqBars.className = "track-eq";
      eqBars.innerHTML = "<span></span><span></span><span></span>";
      thumb.appendChild(eqBars);

      const info = document.createElement("div");
      info.className = "track-info";
      const titleEl = document.createElement("div");
      titleEl.className = "track-title";
      titleEl.textContent = track.title || "Pista sin título";

      const artistEl = document.createElement("div");
      artistEl.className = "track-artist";
      artistEl.textContent = track.artist || "Artista";

      info.appendChild(titleEl);
      info.appendChild(artistEl);

      const actions = document.createElement("div");
      actions.className = "track-actions";

      const durEl = document.createElement("span");
      durEl.className = "track-duration";
      durEl.textContent = formatTime(track.duration);
      actions.appendChild(durEl);

      // Botón eliminar únicamente si hay sesión de Administrador
      if (adminLoggedIn) {
        const delBtn = document.createElement("button");
        delBtn.className = "track-delete-btn admin-only";
        delBtn.type = "button";
        delBtn.title = "Eliminar de /music";
        delBtn.setAttribute("aria-label", `Eliminar ${track.title}`);
        delBtn.innerHTML =
          '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          handleDeleteTrack(track.id);
        });
        actions.appendChild(delBtn);
      }

      item.appendChild(thumb);
      item.appendChild(info);
      item.appendChild(actions);

      item.addEventListener("click", () => {
        if (state.currentTrackId === track.id) {
          togglePlayPause();
        } else {
          selectAndPlayTrack(track.id, true);
        }
      });

      item.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          item.click();
        }
      });

      fragment.appendChild(item);
    });

    els.playlistContainer.appendChild(fragment);
  }

  /* ========================================================================
     Subida y Eliminación en /music (Solo Administrador)
     ======================================================================== */
  function isSupportedAudioFile(file) {
    if (!file) return false;
    if (file.type && file.type.startsWith("audio/")) return true;
    return /\.(mp3|wav|ogg|flac|m4a|aac|webm|opus|aiff?)$/i.test(file.name || "");
  }

  function setUploadProgress(visible, pct = 0, label = "") {
    els.uploadProgressBox.hidden = !visible;
    els.uploadProgressPct.textContent = `${Math.round(pct)}%`;
    els.uploadProgressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (label) els.uploadProgressLabel.textContent = label;
  }

  async function handleFilesUpload(fileList) {
    if (!isAdmin()) {
      showToast("Solo un administrador autenticado puede subir música");
      openAdminModal();
      return;
    }

    if (state.isUploading) {
      showToast("Espera a que termine la subida actual");
      return;
    }

    const files = Array.from(fileList || []).filter(isSupportedAudioFile);
    if (files.length === 0) {
      showToast("Selecciona archivos de audio válidos (MP3, WAV, FLAC, OGG, M4A)");
      return;
    }

    state.isUploading = true;
    els.uploadHeaderBtn.disabled = true;
    let uploadedCount = 0;
    let firstUploadedId = null;

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const prefix = files.length > 1 ? `[${i + 1}/${files.length}] ` : "";
        setUploadProgress(true, 8, `${prefix}Leyendo metadatos...`);

        const meta = await global.AURAMetadata.extractTrackMetadata(file);
        let publishedTrack = null;

        if (state.adminSession.mode === "github") {
          publishedTrack = await global.AURAAdmin.publishTrackToGitHub(
            state.adminSession,
            meta,
            file,
            (pct, msg) => setUploadProgress(true, pct, `${prefix}${msg}`)
          );
          // Reproducción inmediata en la sesión actual mientras GitHub Pages redespliega
          sessionAudioUrls.set(publishedTrack.id, URL.createObjectURL(file));
          if (meta.coverDataUrl) sessionCoverUrls.set(publishedTrack.id, meta.coverDataUrl);
        } else {
          const res = await global.AURAAdmin.publishTrackToLocalFolder(
            meta,
            file,
            state.tracks,
            (pct, msg) => setUploadProgress(true, pct, `${prefix}${msg}`)
          );
          publishedTrack = res.track;
          sessionAudioUrls.set(publishedTrack.id, URL.createObjectURL(file));
          if (meta.coverDataUrl) sessionCoverUrls.set(publishedTrack.id, meta.coverDataUrl);
        }

        state.tracks.push(publishedTrack);
        if (!firstUploadedId) firstUploadedId = publishedTrack.id;
        uploadedCount++;
        renderPlaylist();
      }

      if (uploadedCount > 0) {
        const msg =
          state.adminSession.mode === "github"
            ? `${uploadedCount === 1 ? "Pista guardada" : `${uploadedCount} pistas guardadas`} en /music · GitHub Pages actualizará en segundos`
            : `${uploadedCount === 1 ? "Pista guardada" : `${uploadedCount} pistas guardadas`}`;
        showToast(msg);

        if (!state.currentTrackId && firstUploadedId) {
          selectAndPlayTrack(firstUploadedId, true);
        }
      }
    } catch (err) {
      showToast(err.message || "Error al guardar en /music");
    } finally {
      state.isUploading = false;
      els.uploadHeaderBtn.disabled = false;
      setTimeout(() => setUploadProgress(false, 0, ""), 900);
    }
  }

  async function handleDeleteTrack(trackId) {
    if (!isAdmin()) return;

    const idx = state.tracks.findIndex((t) => t.id === trackId);
    if (idx === -1) return;
    const track = state.tracks[idx];

    const ok = global.confirm(`¿Eliminar "${track.title}" de la biblioteca?`);
    if (!ok) return;

    try {
      showToast("Eliminando de /music...");

      if (state.adminSession.mode === "github") {
        await global.AURAAdmin.deleteTrackFromGitHub(state.adminSession, track);
      } else {
        const remaining = state.tracks.filter((t) => t.id !== trackId);
        await global.AURAAdmin.deleteTrackFromLocalFolder(track, remaining);
      }

      if (sessionAudioUrls.has(trackId)) {
        URL.revokeObjectURL(sessionAudioUrls.get(trackId));
        sessionAudioUrls.delete(trackId);
      }
      sessionCoverUrls.delete(trackId);

      const wasCurrent = state.currentTrackId === trackId;
      state.tracks.splice(idx, 1);

      if (wasCurrent) {
        if (state.tracks.length > 0) {
          selectAndPlayTrack(state.tracks[idx % state.tracks.length].id, state.isPlaying);
        } else {
          resetPlayerUI();
        }
      }

      renderPlaylist();
      showToast("Pista eliminada correctamente");
    } catch (err) {
      showToast(err.message || "No se pudo eliminar la pista");
    }
  }

  /* ========================================================================
     Reproductor y Controles
     ======================================================================== */
  function resetPlayerUI() {
    els.audioElement.pause();
    els.audioElement.removeAttribute("src");
    els.audioElement.load();

    state.currentTrackId = null;
    state.isPlaying = false;
    syncPlayingUI(false);

    els.currentTitle.textContent = "Sin canción seleccionada";
    els.currentArtist.textContent = "Elige una pista de la biblioteca para reproducir";
    els.stageStatusPill.textContent = "Biblioteca Pública";
    els.coverImage.hidden = true;
    els.coverImage.removeAttribute("src");
    els.coverPlaceholder.hidden = false;
    els.audioFormatBadge.hidden = true;
    els.currentTime.textContent = "0:00";
    els.totalDuration.textContent = "0:00";
    updateProgressUI(0);
  }

  function syncPlayingUI(playing) {
    state.isPlaying = playing;
    els.playPauseBtn.classList.toggle("is-playing", playing);
    els.playPauseBtn.setAttribute("aria-label", playing ? "Pausar" : "Reproducir");
    els.visualizerStage.classList.toggle("is-playing", playing);
    if (state.currentTrackId) {
      els.stageStatusPill.textContent = playing ? "Reproduciendo ahora" : "En pausa";
    }
    if (visualizer) visualizer.setPlaying(playing);
    renderPlaylist();
  }

  function selectAndPlayTrack(trackId, autoPlay) {
    const track = state.tracks.find((t) => t.id === trackId);
    if (!track) return;

    const src = resolveAudioSrc(track);
    if (!src) return;

    state.currentTrackId = track.id;
    els.audioElement.src = src;
    els.audioElement.playbackRate = SPEEDS[state.speedIndex];

    els.currentTitle.textContent = track.title || "Pista sin título";
    els.currentArtist.textContent = track.album
      ? `${track.artist} · ${track.album}`
      : track.artist || "Artista";

    const coverSrc = resolveCoverSrc(track);
    if (coverSrc) {
      els.coverImage.src = coverSrc;
      els.coverImage.hidden = false;
      els.coverPlaceholder.hidden = true;
    } else {
      els.coverImage.hidden = true;
      els.coverImage.removeAttribute("src");
      els.coverPlaceholder.hidden = false;
    }

    if (track.format) {
      els.audioFormatBadge.textContent = track.format;
      els.audioFormatBadge.hidden = false;
    } else {
      els.audioFormatBadge.hidden = true;
    }

    els.totalDuration.textContent = formatTime(track.duration);
    updateProgressUI(0);
    updateMediaSession(track, coverSrc);

    if (autoPlay) {
      if (visualizer) {
        visualizer.initAudioGraph();
        visualizer.setEqPreset(state.eqPreset);
      }
      els.audioElement
        .play()
        .then(() => syncPlayingUI(true))
        .catch(() => syncPlayingUI(false));
    } else {
      syncPlayingUI(false);
    }
  }

  function togglePlayPause() {
    if (state.tracks.length === 0) {
      showToast("Aún no hay canciones publicadas en la biblioteca");
      return;
    }

    if (!state.currentTrackId) {
      selectAndPlayTrack(state.tracks[0].id, true);
      return;
    }

    if (els.audioElement.paused) {
      if (visualizer) {
        visualizer.initAudioGraph();
        visualizer.setEqPreset(state.eqPreset);
      }
      els.audioElement
        .play()
        .then(() => syncPlayingUI(true))
        .catch(() => showToast("Pulsa de nuevo para iniciar la reproducción"));
    } else {
      els.audioElement.pause();
      syncPlayingUI(false);
    }
  }

  function playNext(fromEnded = false) {
    if (state.tracks.length === 0) return;

    if (fromEnded && state.repeatMode === "one") {
      els.audioElement.currentTime = 0;
      els.audioElement.play().catch(() => {});
      return;
    }

    const currentIdx = state.tracks.findIndex((t) => t.id === state.currentTrackId);
    let nextIdx;

    if (state.isShuffled && state.tracks.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * state.tracks.length);
      } while (nextIdx === currentIdx);
    } else {
      nextIdx = currentIdx + 1;
      if (nextIdx >= state.tracks.length) {
        if (fromEnded && state.repeatMode === "off") {
          syncPlayingUI(false);
          return;
        }
        nextIdx = 0;
      }
    }

    selectAndPlayTrack(state.tracks[nextIdx].id, true);
  }

  function playPrev() {
    if (state.tracks.length === 0) return;
    if (els.audioElement.currentTime > 3) {
      els.audioElement.currentTime = 0;
      return;
    }

    const currentIdx = state.tracks.findIndex((t) => t.id === state.currentTrackId);
    const prevIdx = currentIdx <= 0 ? state.tracks.length - 1 : currentIdx - 1;
    selectAndPlayTrack(state.tracks[prevIdx].id, true);
  }

  function updateProgressUI(percent) {
    const clamped = Math.max(0, Math.min(100, percent));
    els.progressFill.style.width = `${clamped}%`;
    els.progressThumb.style.left = `${clamped}%`;
    els.progressBar.setAttribute("aria-valuenow", Math.round(clamped));
  }

  function setVolume(vol) {
    const v = Math.max(0, Math.min(1, vol));
    state.volume = v;
    if (v > 0) state.lastVolume = v;
    els.audioElement.volume = v;
    els.volumeSlider.value = v;
    els.volumeSlider.style.setProperty("--vol-pct", `${(v * 100).toFixed(0)}%`);
    els.muteBtn.classList.toggle("is-muted", v === 0);
    savePreferences();
  }

  function toggleMute() {
    if (state.volume > 0) {
      setVolume(0);
    } else {
      setVolume(state.lastVolume > 0.05 ? state.lastVolume : 0.8);
    }
  }

  function updateMediaSession(track, coverSrc) {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title || "AURA",
        artist: track.artist || "Artista",
        album: track.album || "AURA Monochrome",
        artwork: coverSrc ? [{ src: coverSrc, sizes: "300x300", type: "image/jpeg" }] : [],
      });
      navigator.mediaSession.setActionHandler("play", () => togglePlayPause());
      navigator.mediaSession.setActionHandler("pause", () => togglePlayPause());
      navigator.mediaSession.setActionHandler("previoustrack", () => playPrev());
      navigator.mediaSession.setActionHandler("nexttrack", () => playNext(false));
    } catch (_err) {
      // Ignorar si MediaSession no está disponible
    }
  }

  /* ========================================================================
     Barra de Progreso y Drag & Drop (Solo Admin)
     ======================================================================== */
  function setupProgressScrubber() {
    const getRatioFromEvent = (e) => {
      const rect = els.progressBar.getBoundingClientRect();
      return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    };

    const seekToRatio = (ratio) => {
      const duration = els.audioElement.duration;
      if (!Number.isFinite(duration) || duration <= 0) return;
      els.audioElement.currentTime = ratio * duration;
      updateProgressUI(ratio * 100);
      els.currentTime.textContent = formatTime(ratio * duration);
    };

    els.progressBar.addEventListener("pointermove", (e) => {
      const ratio = getRatioFromEvent(e);
      const duration = els.audioElement.duration;
      els.progressTooltip.style.left = `${(ratio * 100).toFixed(1)}%`;
      els.progressTooltip.textContent =
        Number.isFinite(duration) && duration > 0 ? formatTime(ratio * duration) : "0:00";

      if (state.isSeeking) {
        updateProgressUI(ratio * 100);
        if (Number.isFinite(duration) && duration > 0) {
          els.currentTime.textContent = formatTime(ratio * duration);
        }
      }
    });

    els.progressBar.addEventListener("pointerdown", (e) => {
      if (!Number.isFinite(els.audioElement.duration) || els.audioElement.duration <= 0) return;
      state.isSeeking = true;
      els.progressBar.classList.add("is-dragging");
      els.progressBar.setPointerCapture(e.pointerId);
      updateProgressUI(getRatioFromEvent(e) * 100);
    });

    els.progressBar.addEventListener("pointerup", (e) => {
      if (!state.isSeeking) return;
      state.isSeeking = false;
      els.progressBar.classList.remove("is-dragging");
      seekToRatio(getRatioFromEvent(e));
    });

    els.progressBar.addEventListener("pointercancel", () => {
      state.isSeeking = false;
      els.progressBar.classList.remove("is-dragging");
    });
  }

  function setupAdminDragAndDrop() {
    window.addEventListener("dragenter", (e) => {
      if (!isAdmin()) return;
      e.preventDefault();
      dragDepth++;
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
        els.globalDropOverlay.classList.add("is-visible");
        els.globalDropOverlay.setAttribute("aria-hidden", "false");
      }
    });

    window.addEventListener("dragover", (e) => {
      if (!isAdmin()) return;
      e.preventDefault();
    });

    window.addEventListener("dragleave", (e) => {
      if (!isAdmin()) return;
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        els.globalDropOverlay.classList.remove("is-visible");
        els.globalDropOverlay.setAttribute("aria-hidden", "true");
      }
    });

    window.addEventListener("drop", (e) => {
      if (!isAdmin()) return;
      e.preventDefault();
      dragDepth = 0;
      els.globalDropOverlay.classList.remove("is-visible");
      els.globalDropOverlay.setAttribute("aria-hidden", "true");
      els.dropZone.classList.remove("is-dragover");

      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleFilesUpload(e.dataTransfer.files);
      }
    });

    els.dropZone.addEventListener("dragover", (e) => {
      if (!isAdmin()) return;
      e.preventDefault();
      els.dropZone.classList.add("is-dragover");
    });

    els.dropZone.addEventListener("dragleave", () => {
      els.dropZone.classList.remove("is-dragover");
    });
  }

  /* ========================================================================
     Eventos e Inicialización
     ======================================================================== */
  function bindEvents() {
    // Modal y sesión Admin
    els.adminLoginBtn.addEventListener("click", openAdminModal);
    els.closeAdminModalBtn.addEventListener("click", closeAdminModal);
    els.adminModalBackdrop.addEventListener("click", (e) => {
      if (e.target === els.adminModalBackdrop) closeAdminModal();
    });
    els.tabGithubBtn.addEventListener("click", () => switchAuthTab("github"));
    els.tabLocalBtn.addEventListener("click", () => switchAuthTab("local"));
    els.githubAuthForm.addEventListener("submit", handleGitHubLoginSubmit);
    els.localAuthForm.addEventListener("submit", handleLocalLoginSubmit);
    els.adminLogoutBtn.addEventListener("click", handleAdminLogout);
    els.linkLocalFolderBtn.addEventListener("click", handleLinkLocalFolder);

    // Subida de música (Solo Admin)
    els.uploadHeaderBtn.addEventListener("click", () => {
      if (isAdmin()) els.audioFileInput.click();
    });
    els.audioFileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files.length > 0) {
        handleFilesUpload(e.target.files);
        e.target.value = "";
      }
    });

    // Actualizar catálogo público
    els.refreshCatalogBtn.addEventListener("click", () => loadLibraryCatalog(true));

    // Tema
    els.themeToggleBtn.addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
    });

    // Visualizador y EQ
    els.modeButtons.forEach((btn) => {
      btn.addEventListener("click", () => setVisualizerMode(btn.dataset.mode));
    });

    els.eqPresetSelect.addEventListener("change", (e) => {
      state.eqPreset = e.target.value;
      if (visualizer) {
        visualizer.initAudioGraph();
        visualizer.setEqPreset(state.eqPreset);
      }
      savePreferences();
    });

    els.fullscreenBtn.addEventListener("click", () => {
      if (!document.fullscreenElement) {
        els.visualizerStage.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    // Transporte
    els.playPauseBtn.addEventListener("click", togglePlayPause);
    els.prevBtn.addEventListener("click", playPrev);
    els.nextBtn.addEventListener("click", () => playNext(false));

    els.shuffleBtn.addEventListener("click", () => {
      state.isShuffled = !state.isShuffled;
      els.shuffleBtn.classList.toggle("active", state.isShuffled);
      els.shuffleBtn.setAttribute("aria-pressed", String(state.isShuffled));
      showToast(state.isShuffled ? "Modo aleatorio activado" : "Modo aleatorio desactivado");
    });

    els.repeatBtn.addEventListener("click", () => {
      const nextIdx = (REPEAT_MODES.indexOf(state.repeatMode) + 1) % REPEAT_MODES.length;
      state.repeatMode = REPEAT_MODES[nextIdx];
      els.repeatBtn.dataset.repeat = state.repeatMode;
      els.repeatBtn.classList.toggle("active", state.repeatMode !== "off");

      const titles = {
        off: "Repetir: Desactivado",
        all: "Repetir: Toda la lista",
        one: "Repetir: Canción actual",
      };
      els.repeatBtn.title = titles[state.repeatMode];
      showToast(titles[state.repeatMode]);
    });

    els.speedBtn.addEventListener("click", () => {
      state.speedIndex = (state.speedIndex + 1) % SPEEDS.length;
      const speed = SPEEDS[state.speedIndex];
      els.speedBtn.textContent = `${speed.toFixed(speed % 1 === 0 ? 1 : 2)}x`;
      els.audioElement.playbackRate = speed;
    });

    // Volumen
    els.muteBtn.addEventListener("click", toggleMute);
    els.volumeSlider.addEventListener("input", (e) => setVolume(parseFloat(e.target.value)));

    // Buscador
    els.searchInput.addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderPlaylist();
    });

    // Eventos del audio
    els.audioElement.addEventListener("timeupdate", () => {
      if (state.isSeeking) return;
      const cur = els.audioElement.currentTime;
      const dur = els.audioElement.duration;
      els.currentTime.textContent = formatTime(cur);
      if (Number.isFinite(dur) && dur > 0) {
        updateProgressUI((cur / dur) * 100);
      }
    });

    els.audioElement.addEventListener("loadedmetadata", () => {
      const dur = els.audioElement.duration;
      if (Number.isFinite(dur) && dur > 0) {
        els.totalDuration.textContent = formatTime(dur);
      }
    });

    els.audioElement.addEventListener("ended", () => playNext(true));
    els.audioElement.addEventListener("pause", () => {
      if (state.isPlaying) syncPlayingUI(false);
    });
    els.audioElement.addEventListener("play", () => {
      if (!state.isPlaying) syncPlayingUI(true);
    });

    // Atajos de teclado
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && els.adminModalBackdrop.classList.contains("is-open")) {
        closeAdminModal();
        return;
      }

      const tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.code === "Space") {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === "ArrowRight") {
        if (Number.isFinite(els.audioElement.duration)) {
          els.audioElement.currentTime = Math.min(
            els.audioElement.duration,
            els.audioElement.currentTime + 5
          );
        }
      } else if (e.key === "ArrowLeft") {
        els.audioElement.currentTime = Math.max(0, els.audioElement.currentTime - 5);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setVolume(state.volume + 0.08);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setVolume(state.volume - 0.08);
      } else if (e.key.toLowerCase() === "m") {
        toggleMute();
      } else if (e.key.toLowerCase() === "n") {
        playNext(false);
      } else if (e.key.toLowerCase() === "p") {
        playPrev();
      }
    });
  }

  function setVisualizerMode(mode) {
    state.vizMode = mode;
    els.visualizerStage.dataset.vizMode = mode;
    els.modeButtons.forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    if (visualizer) visualizer.setMode(mode);
    savePreferences();
  }

  async function init() {
    cacheElements();
    loadPreferences();

    visualizer = new global.AURAVisualizerEngine(els.visualizerCanvas, els.audioElement);
    applyTheme(state.theme);
    setVisualizerMode(state.vizMode);
    els.eqPresetSelect.value = state.eqPreset;
    setVolume(state.volume);

    state.adminSession = global.AURAAdmin.getSession();

    setupProgressScrubber();
    setupAdminDragAndDrop();
    bindEvents();

    syncAdminUI();
    await loadLibraryCatalog();
  }

  document.addEventListener("DOMContentLoaded", init);
})(window);
