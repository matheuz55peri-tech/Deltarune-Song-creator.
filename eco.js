"use strict";

(() => {
  const DB_NAME = "eco-do-mestre-v1";
  const STORE = "sessions";
  const PLAYER_LIBRARY_STORE = "player-library";
  const MASTER_PASSWORD = "1324";
  const MASTER_FLAG = "eco-master-auth-v1";
  const MAX_AUDIO = 100 * 1024 * 1024;
  const MAX_VIDEO = 250 * 1024 * 1024;
  const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const LIBRARY_FOLDERS_KEY = "eco-library-folders-v1";
  const MEMORY_BOARD_KEY = "eco-memory-board-v1";
  const $ = (id) => document.getElementById(id);
  const views = ["homeView", "playerLibraryView", "loginView", "adminView", "successView", "playView", "lostView"];
  let dbPromise;
  let toastTimer;
  let objectUrls = [];
  let visualizerFrame = 0;
  let audioContext;
  let analyser;
  let activeMedia;
  let activeParagraph = -1;
  let editingHasAudio = false;
  let editingHasVideo = false;
  let editingAudioName = "";
  let editingVideoName = "";
  let removeAudioOnSave = false;
  let removeVideoOnSave = false;
  let showingTrash = false;

  function readLocalObject(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeLocalObject(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      showToast(`Não foi possível salvar a organização: ${error.message}`);
    }
  }

  function getLibraryFolders() {
    const saved = readLocalObject(LIBRARY_FOLDERS_KEY, null);
    if (Array.isArray(saved)) return saved;
    return [{ id: "geral", name: "Memórias gerais" }];
  }

  function saveLibraryFolders(folders) {
    if (!window.EcoCloud.isConfigured() || !window.EcoCloud.hasSession()) {
      showToast("Entre em uma conta para salvar alterações da biblioteca na nuvem.");
      return;
    }
    writeLocalObject(LIBRARY_FOLDERS_KEY, folders);
    void syncPlayerPreferences().catch((error) => showToast(`A organização não sincronizou: ${error.message}`));
  }

  function getMemoryBoard() {
    const saved = readLocalObject(MEMORY_BOARD_KEY, null);
    return saved?.nodes && saved?.connections
      ? saved
      : { nodes: {}, connections: [] };
  }

  function saveMemoryBoard(board) {
    if (!window.EcoCloud.isConfigured() || !window.EcoCloud.hasSession()) {
      showToast("Entre em uma conta para salvar alterações do quadro na nuvem.");
      return;
    }
    writeLocalObject(MEMORY_BOARD_KEY, board);
    void syncPlayerPreferences().catch((error) => showToast(`O quadro não sincronizou: ${error.message}`));
  }

  async function syncPlayerPreferences() {
    if (!window.EcoCloud.isConfigured() || !window.EcoCloud.hasSession()) return;
    await window.EcoCloud.savePlayerPreferences({
      folders: getLibraryFolders(),
      board: getMemoryBoard()
    });
  }

  async function syncLocalPlayerDataToCloud() {
    const localCopies = await databaseRequest("readonly", (store) => store.getAll(), PLAYER_LIBRARY_STORE);
    const remoteCopies = await window.EcoCloud.getPlayerLibrary();
    const remoteCodes = new Set(remoteCopies.map((copy) => copy.code));
    for (const copy of localCopies) {
      if (!remoteCodes.has(copy.code)) await window.EcoCloud.archiveSession(copy);
    }

    const preferences = await window.EcoCloud.getPlayerPreferences();
    if (preferences) {
      localStorage.setItem(LIBRARY_FOLDERS_KEY, JSON.stringify(preferences.folders || [{ id: "geral", name: "Memórias gerais" }]));
      localStorage.setItem(MEMORY_BOARD_KEY, JSON.stringify(preferences.board || { nodes: {}, connections: [] }));
    } else {
      await syncPlayerPreferences();
    }
    await renderPlayerLibrary();
    await updatePlayerLibraryCount();
  }

  function showToast(message) {
    const toast = $("toast");
    toast.textContent = message;
    toast.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("visible"), 3200);
  }

  function openDatabase() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("Este navegador não oferece armazenamento local para as memórias."));
        return;
      }
      const request = indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE)) {
          const store = database.createObjectStore(STORE, { keyPath: "id" });
          store.createIndex("code", "code", { unique: true });
        }
        if (!database.objectStoreNames.contains(PLAYER_LIBRARY_STORE)) {
          database.createObjectStore(PLAYER_LIBRARY_STORE, { keyPath: "code" });
        }
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onblocked = () => reject(new Error("Feche outras abas do Eco do Mestre e atualize a página para preparar a biblioteca."));
      request.onerror = () => reject(request.error || new Error("Não foi possível abrir o grimório local."));
    });
    return dbPromise;
  }

  async function databaseRequest(mode, operation, storeName = STORE) {
    const database = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      let request;
      try {
        request = operation(transaction.objectStore(storeName));
      } catch (error) {
        reject(error);
        return;
      }
      let result;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error || new Error("Não foi possível acessar as memórias."));
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error || new Error("Não foi possível salvar as alterações."));
      transaction.onabort = () => reject(transaction.error || new Error("A operação foi cancelada pelo navegador."));
    });
  }

  const getAllLocalSessions = () => databaseRequest("readonly", (store) => store.getAll());
  const getAllLocalSessionKeys = () => databaseRequest("readonly", (store) => store.getAllKeys());
  const getLocalSessionById = (id) => databaseRequest("readonly", (store) => store.get(id));
  const getAllSessions = () => window.EcoCloud.isConfigured() && window.EcoCloud.hasSession()
    ? window.EcoCloud.getOwnSessions()
    : getAllLocalSessions();
  const getSession = (id) => window.EcoCloud.isConfigured() && window.EcoCloud.hasSession()
    ? window.EcoCloud.getOwnSession(id)
    : databaseRequest("readonly", (store) => store.get(id));
  const deleteSession = (id) => window.EcoCloud.deleteOwnSession(id);

  function canSyncPlayerLibrary() {
    return window.EcoCloud.isConfigured() && window.EcoCloud.hasSession();
  }

  function playerCopyFromCloud(row) {
    return {
      code: row.code,
      title: row.title,
      description: row.description || "",
      audioName: row.audio_name || "",
      videoName: row.video_name || "",
      favorite: row.favorite,
      folderId: row.folder_id,
      libraryOrder: row.library_order,
      unlockedAt: row.unlocked_at,
      cloud: true
    };
  }

  async function getAllPlayerCopies() {
    if (window.EcoCloud.isConfigured() && window.EcoCloud.hasSession()) {
      return (await window.EcoCloud.getPlayerLibrary()).map(playerCopyFromCloud);
    }
    return databaseRequest("readonly", (store) => store.getAll(), PLAYER_LIBRARY_STORE);
  }

  async function getPlayerCopy(code) {
    if (window.EcoCloud.isConfigured() && window.EcoCloud.hasSession()) {
      const row = await window.EcoCloud.getPlayerLibraryItem(code);
      return row ? playerCopyFromCloud(row) : null;
    }
    return databaseRequest("readonly", (store) => store.get(code), PLAYER_LIBRARY_STORE);
  }

  async function putPlayerCopy(session) {
    if (!canSyncPlayerLibrary()) throw new Error("Entre em uma conta para salvar a biblioteca na nuvem.");
    return window.EcoCloud.archiveSession(session);
  }

  async function countPlayerCopies() {
    return (await getAllPlayerCopies()).length;
  }

  async function isMasterAuthenticated() {
    if (!window.EcoCloud.isConfigured()) return sessionStorage.getItem(MASTER_FLAG) === "true";
    if (!window.EcoCloud.hasSession()) return false;
    try {
      return await window.EcoCloud.isMaster();
    } catch (error) {
      $("loginError").textContent = `Não foi possível verificar a conta do Mestre: ${error.message}`;
      $("loginError").hidden = false;
      return false;
    }
  }

  async function archiveUnlockedSession(session) {
    if (!canSyncPlayerLibrary()) return false;
    const existing = await getPlayerCopy(session.code);
    const now = new Date().toISOString();
    const copy = {
      ...session,
      unlockedAt: existing?.unlockedAt || now,
      lastOpenedAt: now
    };
    await putPlayerCopy(copy);
    return true;
  }

  function releaseMedia() {
    cancelAnimationFrame(visualizerFrame);
    visualizerFrame = 0;
    document.querySelectorAll(".audio-native, .session-video").forEach((media) => media.pause());
    activeMedia = null;
    analyser = null;
    activeParagraph = -1;
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls = [];
  }

  function showView(name) {
    if (name !== "playView") releaseMedia();
    for (const id of views) $(id).hidden = id !== name;
  }

  function showNotFound(message) {
    $("lostMessage").textContent = message;
    showView("lostView");
  }

  function currentCode() {
    const match = location.hash.match(/^#play=([A-Za-z0-9]{6,8})$/);
    return match ? match[1].toUpperCase() : "";
  }

  async function route() {
    const hash = location.hash;
    if (hash === "#admin") {
      if (await isMasterAuthenticated()) {
        showView("adminView");
        await renderSessionList();
      } else {
        showView("loginView");
        if (window.EcoCloud.isConfigured()) $("masterEmail").focus();
        else $("masterPassword").focus();
      }
      return;
    }
    if (hash === "#library") {
      showView("playerLibraryView");
      await updatePlayerCloudPanel();
      await renderPlayerLibrary();
      return;
    }
    const savedMatch = hash.match(/^#saved=([A-Za-z0-9]{6,8})$/);
    if (savedMatch) {
      await openPlayer(savedMatch[1].toUpperCase(), { fromLibrary: true });
      return;
    }
    const previewMatch = hash.match(/^#preview=([A-Za-z0-9]{6,8})$/);
    if (previewMatch) {
      if (!await isMasterAuthenticated()) {
        showNotFound("Somente o Mestre pode abrir uma prévia privada.");
        return;
      }
      await openPlayer(previewMatch[1].toUpperCase());
      return;
    }
    if (hash.startsWith("#play=")) {
      const code = currentCode();
      if (!code) {
        showNotFound("Esse código não parece uma chave de memória. Confira se ele tem entre 6 e 8 caracteres.");
        return;
      }
      await openPlayer(code, { archive: true });
      return;
    }
    if (hash.startsWith("#created=")) {
      const code = hash.slice("#created=".length);
      if (/^[A-Z0-9]{6,8}$/.test(code) && await isMasterAuthenticated()) {
        $("successCode").textContent = code;
        $("copyStatus").textContent = "";
        showView("successView");
        return;
      }
    }
    showView("homeView");
    void updatePlayerLibraryCount();
  }

  function validFile(file, type) {
    if (!file) return true;
    const extension = file.name.split(".").pop().toLowerCase();
    const allowed = type === "audio" ? ["mp3", "ogg", "wav"] : ["mp4", "webm", "ogv", "ogg"];
    if (!allowed.includes(extension)) throw new Error(type === "audio" ? "Envie áudio MP3, OGG ou WAV." : "Envie vídeo MP4, WebM ou OGG.");
    const limit = type === "audio" ? MAX_AUDIO : MAX_VIDEO;
    if (file.size > limit) throw new Error(`O arquivo de ${type === "audio" ? "áudio" : "vídeo"} excede o limite de ${type === "audio" ? "100" : "250"} MB.`);
    return true;
  }

  function randomCode() {
    const values = new Uint8Array(8);
    crypto.getRandomValues(values);
    return Array.from(values, (value) => CODE_ALPHABET[value % CODE_ALPHABET.length]).join("");
  }

  async function uniqueCode() {
    const codes = window.EcoCloud.isConfigured() && window.EcoCloud.hasSession()
      ? await window.EcoCloud.listSessionCodes()
      : new Set((await getAllLocalSessions()).map((session) => session.code));
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = randomCode();
      if (!codes.has(code)) return code;
    }
    throw new Error("Não foi possível gerar um código disponível. Tente novamente.");
  }

  function updateMediaInput(type) {
    const audio = type === "audio";
    const input = $(audio ? "audioInput" : "videoInput");
    const label = $(audio ? "audioFileName" : "videoFileName");
    const button = $(audio ? "removeAudioButton" : "removeVideoButton");
    const hasCurrent = audio ? editingHasAudio : editingHasVideo;
    const currentName = audio ? editingAudioName : editingVideoName;
    const removing = audio ? removeAudioOnSave : removeVideoOnSave;
    const mediaName = audio ? "áudio" : "vídeo";
    const file = input.files[0];
    if (file) {
      if (audio) removeAudioOnSave = false;
      else removeVideoOnSave = false;
      button.hidden = true;
      button.classList.remove("is-removing");
      label.textContent = `Novo arquivo: ${file.name} · ${(file.size / (1024 * 1024)).toFixed(1)} MB`;
      return;
    }
    button.hidden = !hasCurrent;
    button.textContent = removing ? `Manter ${mediaName} atual` : `Remover ${mediaName} atual`;
    button.classList.toggle("is-removing", removing);
    label.textContent = removing
      ? `${type === "audio" ? "Áudio" : "Vídeo"} será removido ao salvar`
      : currentName
        ? `Atual: ${currentName} · escolha outro para substituir`
        : audio ? "MP3, OGG ou WAV · até 100 MB" : "MP4, WebM ou OGG · até 250 MB";
  }

  function toggleMediaRemoval(type) {
    if (type === "audio") removeAudioOnSave = !removeAudioOnSave;
    else removeVideoOnSave = !removeVideoOnSave;
    updateMediaInput(type);
  }

  function resetForm() {
    $("sessionForm").reset();
    editingHasAudio = false;
    editingHasVideo = false;
    editingAudioName = "";
    editingVideoName = "";
    removeAudioOnSave = false;
    removeVideoOnSave = false;
    $("editId").value = "";
    $("editorHeading").textContent = "Forjar uma memória";
    $("saveSessionButton").textContent = "✦ Criar memória";
    $("cancelEditButton").hidden = true;
    updateMediaInput("audio");
    updateMediaInput("video");
    $("saveError").hidden = true;
    $("saveError").textContent = "";
  }

  async function saveSession(event) {
    event.preventDefault();
    const error = $("saveError");
    error.hidden = true;
    const audio = $("audioInput").files[0] || null;
    const video = $("videoInput").files[0] || null;
    const id = $("editId").value;
    const saveButton = $("saveSessionButton");
    const originalButtonText = saveButton.textContent;
    let savedSuccessfully = false;
    saveButton.disabled = true;
    try {
      if (!window.EcoCloud.isConfigured()) {
        throw new Error("Salvar está bloqueado até configurar a nuvem. As sessões antigas permanecem disponíveis para consulta.");
      }
      if (!await isMasterAuthenticated()) throw new Error("Entre na conta autorizada do Mestre para salvar na nuvem.");
      validFile(audio, "audio");
      validFile(video, "video");
      const title = $("titleInput").value.trim();
      const description = $("descriptionInput").value.trim();
      const story = $("storyInput").value.trim();
      if (!title || !story) throw new Error("Preencha o nome e a narrativa da sessão.");

      const existing = id ? await getSession(id) : null;
      if (id && !existing) throw new Error("Esta memória não existe mais. Atualize a lista e tente novamente.");
      const session = {
        id: existing?.id || (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${randomCode()}`),
        code: existing?.code || await uniqueCode(),
        title,
        description,
        story,
        audio: audio || existing?.audio || null,
        audioPath: existing?.audioPath || null,
        audioName: audio?.name || (existing?.audioPath || existing?.audio ? existing?.audioName || "" : ""),
        video: video || existing?.video || null,
        videoPath: existing?.videoPath || null,
        videoName: video?.name || (existing?.videoPath || existing?.video ? existing?.videoName || "" : ""),
        createdAt: existing?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await window.EcoCloud.saveOwnSession(session, {
        audioFile: audio,
        audioName: audio?.name || session.audioName,
        videoFile: video,
        videoName: video?.name || session.videoName,
        existingAudioPath: existing?.audioPath,
        existingVideoPath: existing?.videoPath,
        removeAudio: removeAudioOnSave,
        removeVideo: removeVideoOnSave,
        onAudioProgress: (loaded, total) => {
          saveButton.textContent = `Enviando áudio ${Math.floor(loaded / total * 100)}%`;
        },
        onVideoProgress: (loaded, total) => {
          saveButton.textContent = `Enviando vídeo ${Math.floor(loaded / total * 100)}%`;
        }
      });
      savedSuccessfully = true;
      resetForm();
      await renderSessionList();
      location.hash = `created=${session.code}`;
    } catch (caught) {
      error.textContent = caught.message || "Não foi possível salvar a sessão.";
      error.hidden = false;
    } finally {
      saveButton.disabled = false;
      if (!savedSuccessfully) saveButton.textContent = originalButtonText;
    }
  }

  function makeButton(text, action, id, className = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.dataset.action = action;
    button.dataset.id = id;
    if (className) button.className = className;
    return button;
  }

  async function renderSessionList() {
    const root = $("sessionList");
    root.replaceChildren();
    try {
      const allSessions = (await getAllSessions()).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
      const activeSessions = allSessions.filter((session) => !session.deletedAt);
      const deletedSessions = allSessions.filter((session) => session.deletedAt);
      const sessions = showingTrash ? deletedSessions : activeSessions;
      $("sessionCount").textContent = String(activeSessions.length);
      const trashButton = $("showTrashButton");
      trashButton.hidden = !window.EcoCloud.isConfigured();
      trashButton.textContent = showingTrash ? "Voltar às memórias" : `Lixeira (${deletedSessions.length})`;
      trashButton.disabled = !showingTrash && deletedSessions.length === 0;
      if (!sessions.length) {
        const empty = document.createElement("div");
        empty.className = "empty-list";
        empty.textContent = showingTrash
          ? "A lixeira está vazia."
          : "Nenhuma memória ainda. Sua primeira crônica começa ao lado.";
        root.appendChild(empty);
        return;
      }
      for (const session of sessions) {
        const card = document.createElement("article");
        card.className = session.deletedAt ? "session-card is-deleted" : "session-card";
        const head = document.createElement("div");
        head.className = "session-card-head";
        const title = document.createElement("h3");
        title.textContent = session.title;
        head.appendChild(title);
        const description = document.createElement("p");
        description.textContent = session.description || "Uma crônica sem descrição.";
        const code = document.createElement("div");
        code.className = "session-code";
        code.textContent = `⌘  ${session.code}`;
        const meta = document.createElement("div");
        meta.className = "session-meta";
        const hasAudio = Boolean(session.audio || session.audioPath);
        const hasVideo = Boolean(session.video || session.videoPath);
        meta.textContent = `${hasAudio ? "♫ Áudio" : ""}${hasAudio && hasVideo ? " · " : ""}${hasVideo ? "▷ Vídeo" : ""}`;
        const actions = document.createElement("div");
        actions.className = "session-actions";
        if (session.deletedAt) {
          actions.append(
            makeButton("Restaurar", "restore", session.id),
            ...(window.EcoCloud.isConfigured()
              ? [makeButton("Versão anterior", "restore-version", session.id)]
              : [])
          );
        } else {
          actions.append(makeButton("▢ Copiar código", "copy", session.id));
          actions.append(makeButton("Abrir", "open", session.id));
          if (window.EcoCloud.isConfigured()) {
            actions.append(
              makeButton("Editar", "edit", session.id),
              makeButton("Mover para lixeira", "delete", session.id, "delete-button"),
              makeButton("Versão anterior", "restore-version", session.id)
            );
          }
        }
        card.append(head, description, code, meta, actions);
        root.appendChild(card);
      }
    } catch (error) {
      const message = document.createElement("p");
      message.className = "form-error";
      message.textContent = `O grimório não pôde ser lido: ${error.message}`;
      root.appendChild(message);
    }
  }

  async function renderPlayerLibrary() {
    const root = $("playerLibraryList");
    root.replaceChildren();
    try {
      const sessions = await getAllPlayerCopies();
      $("playerLibraryCount").textContent = String(sessions.length);
      if (!sessions.length) {
        const empty = document.createElement("div");
        empty.className = "library-empty";
        empty.textContent = "Sua biblioteca ainda está vazia. Desvende uma memória com o código do Mestre e ela ficará guardada aqui.";
        root.appendChild(empty);
        return;
      }

      const folders = [{ id: "favoritas", name: "★ Favoritas" }, ...getLibraryFolders()];
      for (const folder of folders) {
        const folderSessions = folder.id === "favoritas"
          ? sessions.filter((session) => session.favorite)
          : sessions.filter((session) => (session.folderId || "geral") === folder.id);
        if (!folderSessions.length && folder.id === "favoritas") continue;
        const section = document.createElement("section");
        section.className = "library-folder";
        section.dataset.folderId = folder.id;
        const heading = document.createElement("div");
        heading.className = "library-folder-heading";
        const title = document.createElement("h2");
        title.textContent = folder.name;
        heading.appendChild(title);
        if (canSyncPlayerLibrary() && !["favoritas", "geral"].includes(folder.id)) {
          const remove = makeButton("Excluir pasta", "delete-folder", folder.id, "folder-action");
          heading.appendChild(remove);
        }
        section.appendChild(heading);
        const cards = document.createElement("div");
        cards.className = "player-library-list";
        if (!folderSessions.length) {
          const empty = document.createElement("div");
          empty.className = "library-folder-empty";
          empty.textContent = "Arraste uma memória para esta pasta.";
          cards.appendChild(empty);
        }
        folderSessions
          .sort((a, b) => (a.libraryOrder ?? 999999) - (b.libraryOrder ?? 999999))
          .forEach((session, index) => {
            cards.appendChild(createLibraryCard(session, index));
          });
        section.appendChild(cards);
        root.appendChild(section);
      }
    } catch (error) {
      const message = document.createElement("div");
      message.className = "library-empty form-error";
      message.setAttribute("role", "alert");
      message.textContent = `Não foi possível abrir sua biblioteca: ${error.message}`;
      root.appendChild(message);
    }
  }

  function createLibraryCard(session, index) {
    const card = document.createElement("article");
    card.className = "player-library-card";
    const canManage = canSyncPlayerLibrary();
    card.draggable = canManage;
    card.dataset.code = session.code;
    card.dataset.libraryIndex = String(index);
    const title = document.createElement("h2");
    title.textContent = session.title;
    const description = document.createElement("p");
    description.textContent = session.description || "Uma história guardada para ouvir novamente.";
    const code = document.createElement("div");
    code.className = "library-card-code";
    code.textContent = `⌘  ${session.code}`;
    const date = document.createElement("p");
    date.className = "library-card-meta";
    const unlockedDate = new Date(session.unlockedAt);
    date.textContent = `Desvendada em ${Number.isNaN(unlockedDate.getTime()) ? "data desconhecida" : unlockedDate.toLocaleDateString("pt-BR")}`;
    const media = document.createElement("p");
    media.className = "library-card-meta";
    const hasAudio = Boolean(session.audio || session.audioPath || session.audioName);
    const hasVideo = Boolean(session.video || session.videoPath || session.videoName);
    media.textContent = `${hasAudio ? "♫ Áudio" : ""}${hasAudio && hasVideo ? " · " : ""}${hasVideo ? "▷ Vídeo" : ""}`;
    const actions = document.createElement("div");
    actions.className = "library-card-actions";
    const listen = makeButton("▶  Ouvir novamente", "listen", session.code, "gold-button library-play");
    if (canManage) {
      const favorite = makeButton(session.favorite ? "★ Favorita" : "☆ Favoritar", "favorite", session.code, session.favorite ? "favorite-button is-favorite" : "favorite-button");
      actions.append(favorite);
    }
    actions.append(listen);
    card.append(title, description, code, date, media, actions);
    card.addEventListener("dragstart", (event) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", session.code);
      card.classList.add("is-dragging");
    });
    card.addEventListener("dragend", () => card.classList.remove("is-dragging"));
    card.addEventListener("dragover", (event) => {
      event.preventDefault();
      card.classList.add("drag-target");
    });
    card.addEventListener("dragleave", () => card.classList.remove("drag-target"));
    card.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      card.classList.remove("drag-target");
      const sourceCode = event.dataTransfer.getData("text/plain");
      const targetFolder = card.closest(".library-folder")?.dataset.folderId;
      void moveLibraryCard(sourceCode, targetFolder, Number(card.dataset.libraryIndex));
    });
    return card;
  }

  async function moveLibraryCard(code, folderId, targetIndex) {
    if (!code) return;
    if (!canSyncPlayerLibrary()) return;
    try {
      const session = await getPlayerCopy(code);
      if (!session) return;
      if (folderId === "favoritas") session.favorite = true;
      else {
        session.folderId = folderId === "geral" ? "geral" : folderId;
      }
      session.libraryOrder = targetIndex;
      await putPlayerCopy(session);
      await renderPlayerLibrary();
      showToast("Memória organizada.");
    } catch (error) {
      showToast(`A biblioteca não foi atualizada: ${error.message}`);
    }
  }

  async function updatePlayerLibraryCount() {
    try {
      $("playerLibraryCount").textContent = String(await countPlayerCopies());
    } catch (error) {
      showToast(`Não foi possível consultar a biblioteca: ${error.message}`);
    }
  }

  async function playerLibraryAction(event) {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    if (button.dataset.action === "listen") {
      location.hash = `saved=${button.dataset.id}`;
      return;
    }
    if (!canSyncPlayerLibrary()) {
      showToast("Entre em uma conta para alterar sua biblioteca sincronizada.");
      return;
    }
    if (button.dataset.action === "favorite") {
      const session = await getPlayerCopy(button.dataset.id);
      if (!session) return;
      session.favorite = !session.favorite;
      await putPlayerCopy(session);
      await renderPlayerLibrary();
      showToast(session.favorite ? "Memória adicionada às favoritas." : "Memória removida das favoritas.");
      return;
    }
    if (button.dataset.action === "delete-folder") {
      const folderId = button.dataset.id;
      const name = getLibraryFolders().find((folder) => folder.id === folderId)?.name || "esta pasta";
      if (!window.confirm(`Excluir a pasta “${name}”? As memórias voltarão para Memórias gerais.`)) return;
      const folders = getLibraryFolders().filter((folder) => folder.id !== folderId);
      saveLibraryFolders(folders);
      const sessions = await getAllPlayerCopies();
      await Promise.all(sessions
        .filter((session) => session.folderId === folderId)
        .map(async (session) => {
          session.folderId = "geral";
          await putPlayerCopy(session);
        }));
      await renderPlayerLibrary();
      showToast("Pasta removida.");
    }
  }

  async function editSession(id) {
    const session = await getSession(id);
    if (!session) throw new Error("Esta memória não foi encontrada.");
    $("editId").value = session.id;
    $("titleInput").value = session.title;
    $("descriptionInput").value = session.description;
    $("storyInput").value = session.story;
    $("audioInput").value = "";
    $("videoInput").value = "";
    editingHasAudio = Boolean(session.audio || session.audioPath);
    editingHasVideo = Boolean(session.video || session.videoPath);
    editingAudioName = session.audioName || "";
    editingVideoName = session.videoName || "";
    removeAudioOnSave = false;
    removeVideoOnSave = false;
    updateMediaInput("audio");
    updateMediaInput("video");
    $("editorHeading").textContent = `Editar ${session.code}`;
    $("saveSessionButton").textContent = "✦ Salvar alterações";
    $("cancelEditButton").hidden = false;
    $("saveError").hidden = true;
    $("titleInput").focus();
  }

  async function sessionAction(event) {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const { action, id } = button.dataset;
    try {
      const session = await getSession(id);
      if (!session) throw new Error("Esta memória não foi encontrada.");
      if (action === "copy") {
        await copyText(session.code);
        showToast(`Código ${session.code} copiado.`);
      } else if (action === "open") {
        location.hash = `preview=${session.code}`;
      } else if (action === "edit") {
        await editSession(id);
      } else if (action === "delete") {
        const message = window.EcoCloud.isConfigured()
          ? `Mover “${session.title}” para a lixeira? A mídia será mantida e poderá ser restaurada.`
          : `Excluir “${session.title}” e seus arquivos? Esta ação não pode ser desfeita.`;
        if (!window.confirm(message)) return;
        await deleteSession(id);
        await renderSessionList();
        if ($("editId").value === id) resetForm();
        showToast(window.EcoCloud.isConfigured() ? "Memória movida para a lixeira; os arquivos foram preservados." : "Memória removida do grimório.");
      } else if (action === "restore") {
        await window.EcoCloud.restoreOwnSession(id);
        showingTrash = false;
        await renderSessionList();
        showToast("Memória restaurada.");
      } else if (action === "restore-version") {
        if (!window.confirm(`Restaurar a versão anterior de “${session.title}”? A versão atual será preservada no histórico.`)) return;
        await window.EcoCloud.restoreLastSession(id);
        showingTrash = false;
        await renderSessionList();
        showToast("Versão anterior restaurada. A versão substituída continua no histórico.");
      }
    } catch (error) {
      showToast(error.message || "Não foi possível completar a operação.");
    }
  }

  function createPlayerMarkup(session) {
    const card = document.createElement("article");
    card.className = "panel play-card";
    const head = document.createElement("header");
    head.className = "play-head";
    const eyebrow = document.createElement("div");
    eyebrow.className = "eyebrow";
    eyebrow.textContent = "MEMÓRIA SONORA  ·  " + session.code;
    const title = document.createElement("h1");
    title.className = "play-title";
    title.textContent = session.title;
    const description = document.createElement("p");
    description.className = "play-description";
    description.textContent = session.description || "Uma história guardada para quem souber ouvi-la.";
    head.append(eyebrow, title, description);
    const media = document.createElement("div");
    media.className = "media-stack";
    let video = null;
    let audio = null;
    const videoSource = resolveMediaSource(session.video);
    const audioSource = resolveMediaSource(session.audio);
    if (videoSource) {
      video = document.createElement("video");
      video.className = "session-video";
      video.playsInline = true;
      video.preload = "metadata";
      video.src = videoSource;
      video.setAttribute("aria-label", `Vídeo da sessão ${session.title}`);
      media.appendChild(video);
    }
    if (audioSource) {
      audio = document.createElement("audio");
      audio.className = "audio-native";
      audio.preload = "metadata";
      audio.src = audioSource;
      audio.setAttribute("aria-label", `Áudio da sessão ${session.title}`);
      const player = document.createElement("div");
      player.className = "audio-player";
      player.innerHTML = '<button class="audio-play" type="button" aria-label="Reproduzir áudio">▶</button><div class="audio-main"><div class="audio-title"></div><div class="wave-wrap"><canvas aria-label="Visualizador de áudio"></canvas></div></div><span class="audio-time">0:00 / 0:00</span><input class="audio-seek" type="range" min="0" max="1000" value="0" aria-label="Posição do áudio">';
      player.querySelector(".audio-title").textContent = session.audioName || "Trilha sonora";
      media.append(audio, player);
    } else if (video) {
      video.controls = true;
      const visualizer = document.createElement("div");
      visualizer.className = "audio-player";
      visualizer.innerHTML = '<div class="aside-mark" aria-hidden="true">▷</div><div class="audio-main"><div class="audio-title">VÍDEO DA CENA · VISUALIZADOR SONORO</div><div class="wave-wrap"><canvas aria-label="Visualizador de áudio"></canvas></div></div><span class="audio-time">0:00</span>';
      media.appendChild(visualizer);
    }

    const body = document.createElement("div");
    body.className = "play-body";
    const storyColumn = document.createElement("section");
    const storyHeading = document.createElement("div");
    storyHeading.className = "story-heading";
    storyHeading.innerHTML = "<h2>A narrativa</h2><span>PALAVRAS DO MESTRE</span>";
    const story = document.createElement("div");
    story.className = "story-text";
    const paragraphs = session.story.split(/\n\s*\n/).map((text) => text.trim()).filter(Boolean);
    paragraphs.forEach((paragraph) => {
      const node = document.createElement("p");
      node.className = "story-paragraph";
      const time = paragraph.match(/^\[?(\d{1,2}):([0-5]\d)\]?\s+/);
      node.dataset.time = time ? String(Number(time[1]) * 60 + Number(time[2])) : "";
      node.textContent = time ? paragraph.slice(time[0].length) : paragraph;
      story.appendChild(node);
    });
    storyColumn.append(storyHeading, story);
    const aside = document.createElement("aside");
    aside.className = "play-aside";
    aside.innerHTML = '<div class="aside-mark" aria-hidden="true">✦</div><h3>Uma palavra ao viajante</h3><p>Encontre um lugar confortável, aumente o volume e permita que a história se revele.</p><div class="player-note">Parágrafos marcados com um horário, como 01:24, são destacados durante a reprodução.</div>';
    body.append(storyColumn, aside);
    card.append(head, media, body);
    return { card, audio, video };
  }

  function resolveMediaSource(media) {
    if (media instanceof Blob) {
      const url = URL.createObjectURL(media);
      objectUrls.push(url);
      return url;
    }
    return typeof media === "string" ? media : null;
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return "0:00";
    const minutes = Math.floor(seconds / 60);
    return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  }

  function setActiveParagraph(media) {
    const nodes = [...document.querySelectorAll(".story-paragraph")];
    const timed = nodes.map((node, index) => ({ node, index, time: Number(node.dataset.time) }))
      .filter((entry) => nodeHasTime(entry.node));
    let current = -1;
    for (const item of timed) {
      if (item.time <= media.currentTime) current = item.index;
      else break;
    }
    if (current === activeParagraph) return;
    activeParagraph = current;
    nodes.forEach((node, index) => node.classList.toggle("is-active", index === current));
    if (current >= 0 && media === activeMedia) {
      nodes[current].scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  function nodeHasTime(node) {
    return node.dataset.time !== "";
  }

  function drawWave(canvas, media) {
    const context = canvas.getContext("2d");
    if (!context) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    const values = new Uint8Array(analyser?.frequencyBinCount || 48);
    if (analyser) analyser.getByteFrequencyData(values);
    const bars = Math.max(18, Math.floor(width / 5));
    const gap = 2;
    const barWidth = Math.max(1, width / bars - gap);
    const time = performance.now() / 1000;
    for (let i = 0; i < bars; i++) {
      const sourceIndex = Math.floor(i / bars * values.length);
      const signal = analyser ? values[sourceIndex] / 255 : .13 + Math.abs(Math.sin(time * 1.7 + i * .29)) * .2;
      const pulse = media && !media.paused ? 1 : .55;
      const barHeight = Math.max(3, signal * height * .88 * pulse);
      const x = i * (barWidth + gap);
      const gradient = context.createLinearGradient(0, height / 2 - barHeight / 2, 0, height / 2 + barHeight / 2);
      gradient.addColorStop(0, "#83c7c1");
      gradient.addColorStop(.52, "#d5b578");
      gradient.addColorStop(1, "#9d7caa");
      context.fillStyle = gradient;
      context.globalAlpha = .5 + signal * .5;
      context.beginPath();
      context.roundRect(x, (height - barHeight) / 2, barWidth, barHeight, 2);
      context.fill();
    }
    context.globalAlpha = 1;
    visualizerFrame = requestAnimationFrame(() => drawWave(canvas, media));
  }

  async function connectVisualizer(media) {
    activeMedia = media;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      audioContext ||= new AudioContextClass();
      if (audioContext.state === "suspended") await audioContext.resume();
      if (!media.__ecoSource) {
        const source = audioContext.createMediaElementSource(media);
        const mediaAnalyser = audioContext.createAnalyser();
        mediaAnalyser.fftSize = 128;
        source.connect(mediaAnalyser);
        mediaAnalyser.connect(audioContext.destination);
        media.__ecoSource = source;
        media.__ecoAnalyser = mediaAnalyser;
      }
      analyser = media.__ecoAnalyser;
    } catch (error) {
      showToast("A visualização sonora está indisponível neste navegador; a reprodução continua normal.");
    }
    const canvas = document.querySelector(".wave-wrap canvas");
    if (canvas) {
      cancelAnimationFrame(visualizerFrame);
      drawWave(canvas, media);
    }
  }

  function updatePlayer(media, audio, video) {
    const time = document.querySelector(".audio-time");
    if (audio && time) time.textContent = `${formatTime(audio.currentTime)} / ${formatTime(audio.duration)}`;
    else if (video && time) time.textContent = formatTime(video.currentTime);
    const seek = document.querySelector(".audio-seek");
    if (audio && seek && Number.isFinite(audio.duration) && audio.duration > 0) {
      seek.value = String(Math.round(audio.currentTime / audio.duration * 1000));
    }
    setActiveParagraph(media);
  }

  async function openPlayer(code, { archive = false, fromLibrary = false } = {}) {
    releaseMedia();
    showView("playView");
    const content = $("playContent");
    content.replaceChildren();
    try {
      let session;
      if (window.EcoCloud.isConfigured()) {
        try {
          session = await window.EcoCloud.unlockSession(code);
        } catch (error) {
          if (error.status !== 404) throw error;
        }
      }
      if (!session && fromLibrary) {
        session = await getPlayerCopy(code);
      }
      if (!session && !window.EcoCloud.isConfigured()) {
        session = (await getAllLocalSessions()).find((item) => item.code === code);
        if (!session) session = await getPlayerCopy(code);
      }
      if (!session && window.EcoCloud.isConfigured() && await isMasterAuthenticated()) {
        session = (await getAllLocalSessions()).find((item) => item.code === code);
      }
      if (!session) {
        showNotFound("Esta memória não existe neste arquivo. Confira o código com o Mestre.");
        return;
      }
      if (archive) {
        try {
          const synced = await archiveUnlockedSession(session);
          showToast(synced
            ? "Memória salva na biblioteca sincronizada."
            : window.EcoCloud.isConfigured()
              ? "Memória aberta, mas não salva. Entre/crie uma conta na biblioteca para sincronizar."
              : "Memória aberta, mas não salva: a nuvem ainda não foi configurada.");
          void updatePlayerLibraryCount();
        } catch (error) {
          showToast(`A memória abriu, mas não pôde ser guardada: ${error.message}`);
        }
      }
      const player = createPlayerMarkup(session);
      content.appendChild(player.card);
      const { audio, video } = player;
      const primary = audio || video;
      if (!primary) throw new Error("Esta sessão não possui mídia para reproduzir.");
      if (audio && video) {
        video.muted = true;
        audio.addEventListener("play", async () => {
          try {
            if (video.readyState < 1) {
              await new Promise((resolve, reject) => {
                video.addEventListener("loadedmetadata", resolve, { once: true });
                video.addEventListener("error", reject, { once: true });
              });
            }
            video.currentTime = audio.currentTime;
            await video.play();
          } catch {
            showToast("A trilha toca normalmente, mas o vídeo não iniciou neste navegador.");
          }
        });
        audio.addEventListener("pause", () => video.pause());
        audio.addEventListener("ended", () => video.pause());
        audio.addEventListener("timeupdate", () => {
          if (Math.abs(video.currentTime - audio.currentTime) > .6 && !video.paused) video.currentTime = audio.currentTime;
        });
      }
      if (video && !audio) {
        video.addEventListener("play", () => connectVisualizer(video));
      }
      if (audio) {
        audio.addEventListener("play", () => connectVisualizer(audio));
        $("playView").querySelector(".audio-play").addEventListener("click", async () => {
          if (audio.paused) {
            try { await audio.play(); } catch { showToast("Não foi possível reproduzir este áudio neste navegador."); }
          } else audio.pause();
        });
        audio.addEventListener("play", () => $("playView").querySelector(".audio-play").textContent = "Ⅱ");
        audio.addEventListener("pause", () => $("playView").querySelector(".audio-play").textContent = "▶");
        audio.addEventListener("ended", () => $("playView").querySelector(".audio-play").textContent = "▶");
        $("playView").querySelector(".audio-seek").addEventListener("input", (event) => {
          if (Number.isFinite(audio.duration)) audio.currentTime = Number(event.target.value) / 1000 * audio.duration;
        });
        audio.addEventListener("timeupdate", () => updatePlayer(audio, audio, video));
        audio.addEventListener("loadedmetadata", () => updatePlayer(audio, audio, video));
        audio.addEventListener("error", () => showToast("O navegador não conseguiu decodificar este áudio."));
      }
      primary.addEventListener("timeupdate", () => updatePlayer(primary, audio, video));
      primary.addEventListener("loadedmetadata", () => updatePlayer(primary, audio, video));
      if (video && !audio) video.addEventListener("error", () => showToast("O navegador não conseguiu decodificar este vídeo."));
      const canvas = content.querySelector(".wave-wrap canvas");
      if (canvas) drawWave(canvas, primary);
    } catch (error) {
      showNotFound(`O arquivo desta memória não pôde ser aberto: ${error.message}`);
    }
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const input = document.createElement("textarea");
    input.value = text;
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.select();
    const copied = document.execCommand("copy");
    input.remove();
    if (!copied) throw new Error("Não foi possível copiar. Selecione e copie o código manualmente.");
  }

  function setLibraryTab(tab) {
    const board = tab === "board";
    $("libraryTab").hidden = board;
    $("boardTab").hidden = !board;
    $("libraryTabButton").classList.toggle("active", !board);
    $("boardTabButton").classList.toggle("active", board);
    $("libraryTabButton").setAttribute("aria-selected", String(!board));
    $("boardTabButton").setAttribute("aria-selected", String(board));
    if (board) void renderMemoryBoard().catch((error) => showToast(`O quadro não pôde ser aberto: ${error.message}`));
  }

  async function addLibraryFolder() {
    if (!canSyncPlayerLibrary()) {
      showToast("Entre em uma conta para criar pastas sincronizadas.");
      return;
    }
    const name = window.prompt("Nome da nova pasta:");
    const trimmed = name?.trim();
    if (!trimmed) return;
    const folders = getLibraryFolders();
    if (folders.some((folder) => folder.name.toLowerCase() === trimmed.toLowerCase())) {
      showToast("Já existe uma pasta com esse nome.");
      return;
    }
    folders.push({ id: `pasta-${Date.now()}`, name: trimmed });
    saveLibraryFolders(folders);
    await renderPlayerLibrary();
    showToast("Nova pasta criada.");
  }

  async function renderMemoryBoard() {
    const board = getMemoryBoard();
    const sessions = await getAllPlayerCopies();
    const boardRoot = $("memoryBoard");
    boardRoot.replaceChildren();
    const from = $("connectionFrom");
    const to = $("connectionTo");
    from.replaceChildren();
    to.replaceChildren();
    if (!sessions.length) {
      boardRoot.innerHTML = '<div class="board-empty">Desvende algumas memórias para criar conexões entre elas.</div>';
      return;
    }
    for (const session of sessions) {
      for (const select of [from, to]) {
        const option = document.createElement("option");
        option.value = session.code;
        option.textContent = session.title;
        select.appendChild(option);
      }
    }

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.className = "memory-board-lines";
    svg.setAttribute("aria-hidden", "true");
    boardRoot.appendChild(svg);

    sessions.forEach((session, index) => {
      const position = board.nodes[session.code] || {
        x: 50 + (index % 3) * 270,
        y: 45 + Math.floor(index / 3) * 170
      };
      const node = document.createElement("article");
      node.className = "memory-node";
      node.dataset.code = session.code;
      node.style.left = `${position.x}px`;
      node.style.top = `${position.y}px`;
      node.innerHTML = '<span class="memory-node-sigil">✦</span>';
      const title = document.createElement("h3");
      title.textContent = session.title;
      const code = document.createElement("small");
      code.textContent = session.code;
      node.append(title, code);
      boardRoot.appendChild(node);
      setupBoardNodeDrag(node, board, sessions);
      node.addEventListener("dblclick", () => {
        const fromValue = from.value;
        if (!fromValue) from.value = session.code;
        else if (fromValue === session.code) to.value = session.code;
        else to.value = session.code;
        showToast("Memória selecionada. Ajuste os sentidos e ligue.");
      });
    });
    drawMemoryConnections(svg, board.connections, sessions);
  }

  function setupBoardNodeDrag(node, board, sessions) {
    if (!canSyncPlayerLibrary()) return;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originX = 0;
    let originY = 0;
    node.addEventListener("pointerdown", (event) => {
      dragging = true;
      startX = event.clientX;
      startY = event.clientY;
      originX = parseFloat(node.style.left);
      originY = parseFloat(node.style.top);
      node.setPointerCapture(event.pointerId);
      node.classList.add("is-moving");
    });
    node.addEventListener("pointermove", (event) => {
      if (!dragging) return;
      const x = Math.max(8, originX + event.clientX - startX);
      const y = Math.max(8, originY + event.clientY - startY);
      node.style.left = `${x}px`;
      node.style.top = `${y}px`;
      drawMemoryConnections(
        $("memoryBoard").querySelector(".memory-board-lines"),
        board.connections,
        sessions
      );
    });
    node.addEventListener("pointerup", (event) => {
      if (!dragging) return;
      dragging = false;
      node.releasePointerCapture(event.pointerId);
      node.classList.remove("is-moving");
      const boardState = getMemoryBoard();
      boardState.nodes[node.dataset.code] = {
        x: parseFloat(node.style.left),
        y: parseFloat(node.style.top)
      };
      saveMemoryBoard(boardState);
      void renderMemoryBoard().catch((error) => showToast(`O quadro não pôde ser aberto: ${error.message}`));
    });
  }

  async function addMemoryConnection() {
    if (!canSyncPlayerLibrary()) {
      showToast("Entre em uma conta para salvar conexões na nuvem.");
      return;
    }
    const from = $("connectionFrom").value;
    const to = $("connectionTo").value;
    if (!from || !to) {
      showToast("Escolha duas memórias.");
      return;
    }
    if (from === to) {
      showToast("Uma memória não pode se ligar a si mesma.");
      return;
    }
    const board = getMemoryBoard();
    const existing = board.connections.find((connection) =>
      connection.from === from && connection.to === to
    );
    if (existing) {
      existing.label = $("connectionLabel").value.trim();
    } else {
      board.connections.push({
        id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`,
        from,
        to,
        label: $("connectionLabel").value.trim()
      });
    }
    saveMemoryBoard(board);
    $("connectionLabel").value = "";
    await renderMemoryBoard();
    showToast("Conexão registrada no quadro.");
  }

  function drawMemoryConnections(svg, connections, sessions) {
    if (!svg) return;
    svg.replaceChildren();
    const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
    const marker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
    marker.setAttribute("id", "memoryArrow");
    marker.setAttribute("markerWidth", "8");
    marker.setAttribute("markerHeight", "8");
    marker.setAttribute("refX", "7");
    marker.setAttribute("refY", "3");
    marker.setAttribute("orient", "auto");
    const arrow = document.createElementNS("http://www.w3.org/2000/svg", "path");
    arrow.setAttribute("d", "M0,0 L0,6 L7,3 z");
    marker.appendChild(arrow);
    defs.appendChild(marker);
    svg.appendChild(defs);
    const board = $("memoryBoard");
    const nodes = [...board.querySelectorAll(".memory-node")];
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    svg.setAttribute("viewBox", `0 0 ${board.scrollWidth || 900} ${board.scrollHeight || 520}`);
    const sessionMap = new Map(sessions.map((session) => [session.code, session]));
    for (const connection of connections) {
      const fromNode = nodes.find((node) => node.dataset.code === connection.from);
      const toNode = nodes.find((node) => node.dataset.code === connection.to);
      if (!fromNode || !toNode || !sessionMap.has(connection.from) || !sessionMap.has(connection.to)) continue;
      const ax = parseFloat(fromNode.style.left) + fromNode.offsetWidth / 2;
      const ay = parseFloat(fromNode.style.top) + fromNode.offsetHeight / 2;
      const bx = parseFloat(toNode.style.left) + toNode.offsetWidth / 2;
      const by = parseFloat(toNode.style.top) + toNode.offsetHeight / 2;
      const dx = bx - ax;
      const dy = by - ay;
      const length = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const sx = ax + dx / length * 68;
      const sy = ay + dy / length * 44;
      const tx = bx - dx / length * 68;
      const ty = by - dy / length * 44;
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", sx);
      line.setAttribute("y1", sy);
      line.setAttribute("x2", tx);
      line.setAttribute("y2", ty);
      line.setAttribute("marker-end", "url(#memoryArrow)");
      svg.appendChild(line);
      if (connection.label) {
        const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
        label.setAttribute("x", (sx + tx) / 2);
        label.setAttribute("y", (sy + ty) / 2 - 8);
        label.textContent = connection.label;
        svg.appendChild(label);
      }
    }
  }

  function configureCloudUi() {
    const configured = window.EcoCloud.isConfigured();
    $("localOnlyBanner").hidden = configured;
    $("saveSessionButton").disabled = !configured;
    $("masterEmailField").hidden = !configured;
    $("masterEmail").required = configured;
    $("masterEmail").disabled = !configured;
    $("masterPassword").previousElementSibling.textContent = configured ? "SENHA DA CONTA" : "SENHA DO MESTRE";
    $("masterLoginNote").textContent = configured
      ? "Acesse com a conta do Mestre cadastrada no Supabase."
      : "A senha local inicial é 1324. Configure o Supabase para sincronizar os dados na nuvem.";
    $("playerCloudPanel").hidden = !configured;
    $("importLocalButton").hidden = !configured;
    $("showTrashButton").hidden = !configured;
    $("adminStorageNote").textContent = configured
      ? "Sessões e mídias ficam na nuvem; alterações anteriores são preservadas no histórico e a lixeira não apaga os arquivos."
      : "Modo somente leitura: sessões antigas continuam acessíveis, mas salvar e excluir estão bloqueados até configurar a nuvem.";
    $("playerStorageNote").textContent = configured
      ? "Entre/crie uma conta para sincronizar a biblioteca, favoritos, pastas e quadro entre dispositivos. Sem conta, a biblioteca fica neste navegador."
      : "Modo somente leitura até configurar a nuvem; sessões antigas podem ser abertas, mas não serão salvas novamente neste navegador.";
    setPlayerLibraryControls(false);
  }

  function setPlayerLibraryControls(enabled) {
    $("addFolderButton").disabled = !enabled;
    $("addConnectionButton").disabled = !enabled;
    $("connectionFrom").disabled = !enabled;
    $("connectionTo").disabled = !enabled;
    $("connectionLabel").disabled = !enabled;
  }

  async function updatePlayerCloudPanel() {
    if (!window.EcoCloud.isConfigured()) return;
    const credentials = $("playerCredentials");
    const logout = $("playerLogoutButton");
    const message = $("playerCloudMessage");
    $("playerAuthError").hidden = true;
    if (!window.EcoCloud.hasSession()) {
      credentials.hidden = false;
      logout.hidden = true;
      message.textContent = "Entre ou crie uma conta para sincronizar sua biblioteca entre dispositivos.";
      setPlayerLibraryControls(false);
      return;
    }
    try {
      const user = await window.EcoCloud.getUser();
      credentials.hidden = true;
      logout.hidden = false;
      message.textContent = `Biblioteca sincronizada na conta ${user.email}.`;
      setPlayerLibraryControls(true);
    } catch (error) {
      credentials.hidden = false;
      logout.hidden = true;
      setPlayerLibraryControls(false);
      $("playerAuthError").textContent = error.message;
      $("playerAuthError").hidden = false;
    }
  }

  async function migrateLocalSessionsToCloud() {
    const button = $("importLocalButton");
    const status = $("migrationStatus");
    const sessionKeys = await getAllLocalSessionKeys();
    if (!sessionKeys.length) {
      status.textContent = "Não há sessões locais neste endereço. Abra o preview do Codespaces onde elas foram criadas e execute a importação lá.";
      status.hidden = false;
      return;
    }
    if (!window.confirm(`Foram encontradas ${sessionKeys.length} sessões locais. Importá-las para a nuvem? As cópias locais não serão apagadas.`)) return;

    button.disabled = true;
    status.hidden = false;
    let imported = 0;
    let skipped = 0;
    const failures = [];
    try {
      const existingCodes = await window.EcoCloud.listSessionCodes();
      for (const [index, key] of sessionKeys.entries()) {
        button.textContent = `Importando ${index + 1}/${sessionKeys.length}…`;
        const session = await getLocalSessionById(key);
        if (!session || session.deletedAt) {
          skipped++;
          continue;
        }
        if (existingCodes.has(session.code)) {
          skipped++;
          continue;
        }
        try {
          await window.EcoCloud.migrateSession(session);
          existingCodes.add(session.code);
          imported++;
        } catch (error) {
          failures.push(`${session.code}: ${error.message}`);
        }
      }
      await renderSessionList();
      const summary = `${imported} importada(s), ${skipped} já existente(s), ${failures.length} falha(s). As originais locais foram mantidas.`;
      status.textContent = failures.length ? `${summary} Erros: ${failures.slice(0, 3).join(" | ")}` : summary;
      showToast(failures.length ? "Importação concluída com falhas; veja os detalhes na lista." : "Importação concluída; as cópias locais continuam intactas.");
    } catch (error) {
      status.textContent = `A importação foi interrompida: ${error.message}. As cópias locais foram mantidas.`;
      throw error;
    } finally {
      button.disabled = false;
      button.textContent = "Importar dados deste navegador";
    }
  }

  async function initPlayerAuth(signUp = false) {
    const error = $("playerAuthError");
    error.hidden = true;
    if (!$("playerAuthForm").reportValidity()) return;
    try {
      const email = $("playerEmail").value.trim();
      const password = $("playerPassword").value;
      if (signUp) {
        const result = await window.EcoCloud.signUp(email, password);
        if (!result.session) {
          $("playerCloudMessage").textContent = "Conta criada. Confirme o e-mail enviado e depois entre para sincronizar.";
          return;
        }
      } else {
        await window.EcoCloud.signIn(email, password);
      }
      await syncLocalPlayerDataToCloud();
      await updatePlayerCloudPanel();
      showToast("Biblioteca sincronizada com a nuvem.");
    } catch (caught) {
      error.textContent = caught.message || "Não foi possível acessar a conta.";
      error.hidden = false;
    }
  }

  function init() {
    configureCloudUi();
    $("masterLink").addEventListener("click", () => { location.hash = "admin"; });
    $("homeLibraryLink").addEventListener("click", () => { location.hash = "library"; });
    $("topLibraryLink").addEventListener("click", () => { location.hash = "library"; });
    $("playerLibraryList").addEventListener("click", (event) => {
      void playerLibraryAction(event).catch((error) => showToast(`A biblioteca não foi atualizada: ${error.message}`));
    });
    $("libraryTabButton").addEventListener("click", () => setLibraryTab("library"));
    $("boardTabButton").addEventListener("click", () => setLibraryTab("board"));
    $("addFolderButton").addEventListener("click", () => {
      void addLibraryFolder().catch((error) => showToast(`A pasta não pôde ser salva: ${error.message}`));
    });
    $("addConnectionButton").addEventListener("click", () => {
      void addMemoryConnection().catch((error) => showToast(`A conexão não pôde ser salva: ${error.message}`));
    });
    $("playerLibraryList").addEventListener("dragover", (event) => {
      const folder = event.target.closest(".library-folder");
      if (!folder) return;
      event.preventDefault();
      folder.classList.add("drag-over");
    });
    $("playerLibraryList").addEventListener("dragleave", (event) => {
      const folder = event.target.closest(".library-folder");
      if (folder) folder.classList.remove("drag-over");
    });
    $("playerLibraryList").addEventListener("drop", (event) => {
      const folder = event.target.closest(".library-folder");
      if (!folder) return;
      event.preventDefault();
      folder.classList.remove("drag-over");
      const code = event.dataTransfer.getData("text/plain");
      void moveLibraryCard(code, folder.dataset.folderId, 999999);
    });
    $("codeForm").addEventListener("submit", (event) => {
      event.preventDefault();
      const code = $("sessionCode").value.trim().toUpperCase();
      if (!/^[A-Z0-9]{6,8}$/.test(code)) {
        showNotFound("O código deve conter de 6 a 8 letras ou números. Confira com o Mestre.");
        return;
      }
      location.hash = `play=${code}`;
    });
    $("sessionCode").addEventListener("input", (event) => {
      event.target.value = event.target.value.replace(/[^a-z0-9]/gi, "").toUpperCase();
    });
    $("loginForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      $("loginError").hidden = true;
      try {
        if (window.EcoCloud.isConfigured()) {
          await window.EcoCloud.signIn($("masterEmail").value.trim(), $("masterPassword").value);
          if (!await window.EcoCloud.isMaster()) {
            $("loginError").textContent = "Esta conta não está autorizada como Mestre. Peça ao administrador para cadastrá-la no Supabase.";
            $("loginError").hidden = false;
            return;
          }
        } else {
          if ($("masterPassword").value !== MASTER_PASSWORD) {
            $("loginError").textContent = "Essa senha não abriu o portal. Tente novamente.";
            $("loginError").hidden = false;
            $("masterPassword").select();
            return;
          }
          sessionStorage.setItem(MASTER_FLAG, "true");
        }
        $("masterPassword").value = "";
        if (location.hash === "#admin") void route();
        else location.hash = "admin";
      } catch (error) {
        $("loginError").textContent = error.message || "Não foi possível entrar.";
        $("loginError").hidden = false;
      }
    });
    $("playerAuthForm").addEventListener("submit", (event) => {
      event.preventDefault();
      void initPlayerAuth(false);
    });
    $("playerSignUpButton").addEventListener("click", () => { void initPlayerAuth(true); });
    $("playerLogoutButton").addEventListener("click", async () => {
      try {
        await window.EcoCloud.signOut();
        await updatePlayerCloudPanel();
        await renderPlayerLibrary();
        showToast("Conta desconectada.");
      } catch (error) {
        $("playerAuthError").textContent = error.message;
        $("playerAuthError").hidden = false;
      }
    });
    $("importLocalButton").addEventListener("click", () => {
      void migrateLocalSessionsToCloud().catch((error) => {
        $("migrationStatus").textContent = `Não foi possível importar as sessões: ${error.message}`;
        $("migrationStatus").hidden = false;
        showToast("A importação não foi concluída; as cópias locais foram mantidas.");
      });
    });
    $("showTrashButton").addEventListener("click", () => {
      showingTrash = !showingTrash;
      void renderSessionList();
    });
    $("sessionForm").addEventListener("submit", saveSession);
    $("audioInput").addEventListener("change", () => updateMediaInput("audio"));
    $("videoInput").addEventListener("change", () => updateMediaInput("video"));
    $("removeAudioButton").addEventListener("click", () => toggleMediaRemoval("audio"));
    $("removeVideoButton").addEventListener("click", () => toggleMediaRemoval("video"));
    $("sessionList").addEventListener("click", sessionAction);
    $("cancelEditButton").addEventListener("click", resetForm);
    $("logoutButton").addEventListener("click", async () => {
      sessionStorage.removeItem(MASTER_FLAG);
      try {
        if (window.EcoCloud.isConfigured()) await window.EcoCloud.signOut();
      } catch (error) {
        showToast(`A sessão local foi encerrada, mas o logout remoto falhou: ${error.message}`);
      } finally {
        resetForm();
        location.hash = "";
      }
    });
    $("successDashboardButton").addEventListener("click", () => { location.hash = "admin"; });
    $("successHomeButton").addEventListener("click", () => { location.hash = ""; });
    $("copyCodeButton").addEventListener("click", async () => {
      try {
        await copyText($("successCode").textContent);
        $("copyStatus").textContent = "Código copiado para compartilhar.";
      } catch (error) {
        $("copyStatus").textContent = error.message;
      }
    });
    window.addEventListener("hashchange", () => { void route(); });
    void route();
  }

  init();
})();
