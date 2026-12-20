"use strict";

(() => {
  const DB_NAME = "eco-do-mestre-v1";
  const STORE = "sessions";
  const PLAYER_LIBRARY_STORE = "player-library";
  const LIBRARY_FOLDERS_KEY = "eco-library-folders-v1";
  const MEMORY_BOARD_KEY = "eco-memory-board-v1";
  const MASTER_PASSWORD = "mestre2024";
  const MASTER_FLAG = "eco-master-auth-v1";
  const MAX_AUDIO = 100 * 1024 * 1024;
  const MAX_VIDEO = 250 * 1024 * 1024;
  const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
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

  function readLocalObject(key, fallback) {
    try { const value = localStorage.getItem(key); return value ? JSON.parse(value) : fallback; }
    catch { return fallback; }
  }
  function getLibraryFolders() { const saved = readLocalObject(LIBRARY_FOLDERS_KEY, null); return Array.isArray(saved) ? saved : [{ id: "geral", name: "Memórias gerais" }]; }
  function saveLibraryFolders(folders) { localStorage.setItem(LIBRARY_FOLDERS_KEY, JSON.stringify(folders)); }
  function getMemoryBoard() { const saved = readLocalObject(MEMORY_BOARD_KEY, null); return saved?.nodes && saved?.connections ? saved : { nodes: {}, connections: [] }; }
  function saveMemoryBoard(board) { localStorage.setItem(MEMORY_BOARD_KEY, JSON.stringify(board)); }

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
        reject(new Error("Este navegador não oferece armazenamento local para as relíquias."));
        return;
      }
      const request = indexedDB.open(DB_NAME, 2);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE)) {
          const store = database.createObjectStore(STORE, { keyPath: "id" });
          store.createIndex("code", "code", { unique: true });
        }
        if (!database.objectStoreNames.contains(PLAYER_LIBRARY_STORE)) database.createObjectStore(PLAYER_LIBRARY_STORE, { keyPath: "code" });
      };
      request.onsuccess = () => resolve(request.result);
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
        request = operation(transaction.objectStore(STORE));
      } catch (error) {
        reject(error);
        return;
      }
      let result;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error || new Error("Não foi possível acessar as relíquias."));
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error || new Error("Não foi possível salvar as alterações."));
      transaction.onabort = () => reject(transaction.error || new Error("A operação foi cancelada pelo navegador."));
    });
  }

  const getAllSessions = () => databaseRequest("readonly", (store) => store.getAll());
  const getSession = (id) => databaseRequest("readonly", (store) => store.get(id));
  const putSession = (session) => databaseRequest("readwrite", (store) => store.put(session));
  const deleteSession = (id) => databaseRequest("readwrite", (store) => store.delete(id));
  const getAllPlayerCopies = () => databaseRequest("readonly", (store) => store.getAll(), PLAYER_LIBRARY_STORE);
  const getPlayerCopy = (code) => databaseRequest("readonly", (store) => store.get(code), PLAYER_LIBRARY_STORE);
  const putPlayerCopy = (session) => databaseRequest("readwrite", (store) => store.put(session), PLAYER_LIBRARY_STORE);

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
      if (sessionStorage.getItem(MASTER_FLAG) === "true") {
        showView("adminView");
        await renderSessionList();
      } else {
        showView("loginView");
        $("masterPassword").focus();
      }
      return;
    }
    if (hash === "#library") { showView("playerLibraryView"); await renderPlayerLibrary(); return; }
    const savedMatch = hash.match(/^#saved=([A-Za-z0-9]{6,8})$/);
    if (savedMatch) { await openPlayer(savedMatch[1].toUpperCase(), { fromLibrary: true }); return; }
    if (hash.startsWith("#play=")) {
      const code = currentCode();
      if (!code) { showNotFound("Esse código não parece uma chave de relíquia. Confira se ele tem entre 6 e 8 caracteres."); return; }
      await openPlayer(code, { archive: true });
      return;
    }
    if (hash.startsWith("#created=")) {
      const code = hash.slice("#created=".length);
      if (/^[A-Z0-9]{6,8}$/.test(code) && sessionStorage.getItem(MASTER_FLAG) === "true") {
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
    const values = new Uint8Array(7);
    crypto.getRandomValues(values);
    return Array.from(values, (value) => CODE_ALPHABET[value % CODE_ALPHABET.length]).join("");
  }

  async function uniqueCode() {
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = randomCode();
      if (!await databaseRequest("readonly", (store) => store.index("code").get(code))) return code;
    }
    throw new Error("Não foi possível gerar um código disponível. Tente novamente.");
  }

  function fileLabel(input, label, defaultText) {
    const file = input.files[0];
    $(label).textContent = file ? `${file.name} · ${(file.size / (1024 * 1024)).toFixed(1)} MB` : defaultText;
  }

  function resetForm() {
    $("sessionForm").reset();
    $("editId").value = "";
    $("editorHeading").textContent = "Forjar uma relíquia";
    $("saveSessionButton").textContent = "✦ Criar relíquia";
    $("cancelEditButton").hidden = true;
    $("audioFileName").textContent = "MP3, OGG ou WAV · até 100 MB";
    $("videoFileName").textContent = "MP4, WebM ou OGG · até 250 MB";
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
    $("saveSessionButton").disabled = true;
    try {
      validFile(audio, "audio");
      validFile(video, "video");
      const title = $("titleInput").value.trim();
      const description = $("descriptionInput").value.trim();
      const story = $("storyInput").value.trim();
      if (!title || !story) throw new Error("Preencha o nome e a narrativa da sessão.");

      const existing = id ? await getSession(id) : null;
      if (id && !existing) throw new Error("Esta relíquia não existe mais. Atualize a lista e tente novamente.");
      if (!audio && !video && !existing?.audio && !existing?.video) {
        throw new Error("Envie pelo menos um arquivo de áudio ou vídeo.");
      }
      const session = {
        id: existing?.id || (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${randomCode()}`),
        code: existing?.code || await uniqueCode(),
        title,
        description,
        story,
        audio: audio || existing?.audio || null,
        audioName: audio?.name || existing?.audioName || "",
        video: video || existing?.video || null,
        videoName: video?.name || existing?.videoName || "",
        createdAt: existing?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await putSession(session);
      resetForm();
      await renderSessionList();
      location.hash = `created=${session.code}`;
    } catch (caught) {
      error.textContent = caught.message || "Não foi possível salvar a sessão.";
      error.hidden = false;
    } finally {
      $("saveSessionButton").disabled = false;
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
      const sessions = (await getAllSessions()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      $("sessionCount").textContent = String(sessions.length);
      if (!sessions.length) {
        const empty = document.createElement("div");
        empty.className = "empty-list";
        empty.textContent = "Nenhuma relíquia ainda. Sua primeira crônica começa ao lado.";
        root.appendChild(empty);
        return;
      }
      for (const session of sessions) {
        const card = document.createElement("article");
        card.className = "session-card";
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
        meta.textContent = `${session.audio ? "♫ Áudio" : ""}${session.audio && session.video ? " · " : ""}${session.video ? "▷ Vídeo" : ""}`;
        const actions = document.createElement("div");
        actions.className = "session-actions";
        actions.append(
          makeButton("▢ Copiar código", "copy", session.id),
          makeButton("Abrir", "open", session.id),
          makeButton("Editar", "edit", session.id),
          makeButton("Excluir", "delete", session.id, "delete-button")
        );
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

  async function editSession(id) {
    const session = await getSession(id);
    if (!session) throw new Error("Esta relíquia não foi encontrada.");
    $("editId").value = session.id;
    $("titleInput").value = session.title;
    $("descriptionInput").value = session.description;
    $("storyInput").value = session.story;
    $("audioInput").value = "";
    $("videoInput").value = "";
    $("audioFileName").textContent = session.audioName ? `Atual: ${session.audioName} · escolha outro para substituir` : "MP3, OGG ou WAV · até 100 MB";
    $("videoFileName").textContent = session.videoName ? `Atual: ${session.videoName} · escolha outro para substituir` : "MP4, WebM ou OGG · até 250 MB";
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
      if (!session) throw new Error("Esta relíquia não foi encontrada.");
      if (action === "copy") {
        await copyText(session.code);
        showToast(`Código ${session.code} copiado.`);
      } else if (action === "open") {
        location.hash = `play=${session.code}`;
      } else if (action === "edit") {
        await editSession(id);
      } else if (action === "delete") {
        if (!window.confirm(`Excluir “${session.title}” e seus arquivos? Esta ação não pode ser desfeita.`)) return;
        await deleteSession(id);
        await renderSessionList();
        if ($("editId").value === id) resetForm();
        showToast("Relíquia apagada do grimório.");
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
    eyebrow.textContent = "RELÍQUIA SONORA  ·  " + session.code;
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
    if (session.video) {
      video = document.createElement("video");
      video.className = "session-video";
      video.playsInline = true;
      video.preload = "metadata";
      video.src = URL.createObjectURL(session.video);
      objectUrls.push(video.src);
      video.setAttribute("aria-label", `Vídeo da sessão ${session.title}`);
      media.appendChild(video);
    }
    if (session.audio) {
      audio = document.createElement("audio");
      audio.className = "audio-native";
      audio.preload = "metadata";
      audio.src = URL.createObjectURL(session.audio);
      objectUrls.push(audio.src);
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
    showView("playView");
    const content = $("playContent");
    content.replaceChildren();
    try {
      let session;
      if (fromLibrary) session = await getPlayerCopy(code);
      else session = (await getAllSessions()).find((item) => item.code === code);
      if (!session) {
        showNotFound("Esta relíquia não existe neste arquivo. Confira o código com o Mestre.");
        return;
      }
      if (archive) {
        try {
          const existing = await getPlayerCopy(code);
          await putPlayerCopy({ ...session, unlockedAt: existing?.unlockedAt || new Date().toISOString(), lastOpenedAt: new Date().toISOString() });
          showToast("Memória desvendada e guardada na biblioteca.");
        } catch (error) { showToast(`Não foi possível guardar na biblioteca: ${error.message}`); }
        void updatePlayerLibraryCount();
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
      showNotFound(`O arquivo desta relíquia não pôde ser aberto: ${error.message}`);
    }
  }

  async function updatePlayerLibraryCount() {
    try { $("playerLibraryCount").textContent = String((await getAllPlayerCopies()).length); }
    catch { $("playerLibraryCount").textContent = "0"; }
  }

  function createLibraryCard(session) {
    const card = document.createElement("article");
    card.className = "player-library-card";
    card.draggable = true;
    card.dataset.code = session.code;
    card.innerHTML = `<h2></h2><p class="library-card-description"></p><div class="library-card-code"></div><p class="library-card-meta"></p><div class="library-card-actions"></div>`;
    card.querySelector("h2").textContent = session.title;
    card.querySelector(".library-card-description").textContent = session.description || "Uma história guardada para ouvir novamente.";
    card.querySelector(".library-card-code").textContent = `⌘  ${session.code}`;
    card.querySelector(".library-card-meta").textContent = `♫ Áudio ${session.audio ? "presente" : "não disponível"} · ▷ Vídeo ${session.video ? "presente" : "não disponível"}`;
    const actions = card.querySelector(".library-card-actions");
    const favorite = document.createElement("button"); favorite.type = "button"; favorite.className = `favorite-button${session.favorite ? " is-favorite" : ""}`; favorite.dataset.action = "favorite"; favorite.dataset.id = session.code; favorite.textContent = session.favorite ? "★ Favorita" : "☆ Favoritar";
    const listen = document.createElement("button"); listen.type = "button"; listen.className = "gold-button library-play"; listen.dataset.action = "listen"; listen.dataset.id = session.code; listen.textContent = "▶ Ouvir novamente";
    actions.append(favorite, listen);
    card.addEventListener("dragstart", (event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", session.code); card.classList.add("is-dragging"); });
    card.addEventListener("dragend", () => card.classList.remove("is-dragging"));
    return card;
  }

  async function moveLibraryCard(code, folderId) {
    if (!code) return;
    const session = await getPlayerCopy(code);
    if (!session) return;
    if (folderId === "favoritas") session.favorite = true;
    else session.folderId = folderId;
    await putPlayerCopy(session);
    await renderPlayerLibrary();
    showToast("Memória organizada.");
  }

  async function renderPlayerLibrary() {
    const root = $("playerLibraryList");
    root.replaceChildren();
    try {
      const sessions = await getAllPlayerCopies();
      $("playerLibraryCount").textContent = String(sessions.length);
      if (!sessions.length) { root.innerHTML = '<div class="library-empty">Sua biblioteca está vazia. Desvende uma memória para guardá-la aqui.</div>'; return; }
      const folders = [{ id: "favoritas", name: "★ Favoritas" }, ...getLibraryFolders()];
      for (const folder of folders) {
        const matches = folder.id === "favoritas" ? sessions.filter((session) => session.favorite) : sessions.filter((session) => (session.folderId || "geral") === folder.id);
        if (!matches.length && folder.id === "favoritas") continue;
        const section = document.createElement("section"); section.className = "library-folder"; section.dataset.folderId = folder.id;
        const heading = document.createElement("div"); heading.className = "library-folder-heading";
        heading.innerHTML = `<h2></h2>`; heading.querySelector("h2").textContent = folder.name;
        if (!["favoritas", "geral"].includes(folder.id)) { const remove = document.createElement("button"); remove.type = "button"; remove.className = "folder-action"; remove.dataset.action = "delete-folder"; remove.dataset.id = folder.id; remove.textContent = "Excluir pasta"; heading.appendChild(remove); }
        const cards = document.createElement("div"); cards.className = "player-library-list";
        if (!matches.length) cards.innerHTML = '<div class="library-folder-empty">Arraste uma memória para esta pasta.</div>';
        for (const session of matches) cards.appendChild(createLibraryCard(session));
        section.append(heading, cards); root.appendChild(section);
      }
    } catch (error) { root.innerHTML = `<div class="library-empty form-error">Não foi possível abrir a biblioteca: ${error.message}</div>`; }
  }

  async function playerLibraryAction(event) {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    if (button.dataset.action === "listen") { location.hash = `saved=${button.dataset.id}`; return; }
    if (button.dataset.action === "favorite") { const session = await getPlayerCopy(button.dataset.id); session.favorite = !session.favorite; await putPlayerCopy(session); await renderPlayerLibrary(); showToast(session.favorite ? "Memória adicionada às favoritas." : "Memória removida das favoritas."); return; }
    if (button.dataset.action === "delete-folder") {
      const id = button.dataset.id;
      if (!window.confirm("Excluir esta pasta? As memórias voltarão para Memórias gerais.")) return;
      saveLibraryFolders(getLibraryFolders().filter((folder) => folder.id !== id));
      const sessions = await getAllPlayerCopies();
      await Promise.all(sessions.filter((session) => session.folderId === id).map((session) => { session.folderId = "geral"; return putPlayerCopy(session); }));
      await renderPlayerLibrary(); showToast("Pasta removida.");
    }
  }

  function setLibraryTab(board) {
    $("libraryTab").hidden = board;
    $("boardTab").hidden = !board;
    $("libraryTabButton").classList.toggle("active", !board);
    $("boardTabButton").classList.toggle("active", board);
    if (board) void renderMemoryBoard();
  }

  async function addLibraryFolder() {
    const name = window.prompt("Nome da nova pasta:")?.trim();
    if (!name) return;
    const folders = getLibraryFolders();
    if (folders.some((folder) => folder.name.toLowerCase() === name.toLowerCase())) { showToast("Já existe uma pasta com esse nome."); return; }
    folders.push({ id: `pasta-${Date.now()}`, name }); saveLibraryFolders(folders); await renderPlayerLibrary(); showToast("Nova pasta criada.");
  }

  async function renderMemoryBoard() {
    const board = getMemoryBoard(); const sessions = await getAllPlayerCopies(); const root = $("memoryBoard"); root.replaceChildren();
    const from = $("connectionFrom"), to = $("connectionTo"); from.replaceChildren(); to.replaceChildren();
    if (!sessions.length) { root.innerHTML = '<div class="board-empty">Desvende memórias para criar conexões.</div>'; return; }
    for (const session of sessions) { for (const select of [from, to]) { const option = document.createElement("option"); option.value = session.code; option.textContent = session.title; select.appendChild(option); } }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.className = "memory-board-lines"; root.appendChild(svg);
    sessions.forEach((session, index) => {
      const position = board.nodes[session.code] || { x: 40 + (index % 3) * 250, y: 40 + Math.floor(index / 3) * 170 };
      const node = document.createElement("article"); node.className = "memory-node"; node.dataset.code = session.code; node.style.left = `${position.x}px`; node.style.top = `${position.y}px`; node.innerHTML = '<span class="memory-node-sigil">✦</span><h3></h3><small></small>'; node.querySelector("h3").textContent = session.title; node.querySelector("small").textContent = session.code; root.appendChild(node);
      let dragging = false, startX = 0, startY = 0, originX = position.x, originY = position.y;
      node.addEventListener("pointerdown", (event) => { dragging = true; startX = event.clientX; startY = event.clientY; originX = parseFloat(node.style.left); originY = parseFloat(node.style.top); node.setPointerCapture(event.pointerId); node.classList.add("is-moving"); });
      node.addEventListener("pointermove", (event) => { if (!dragging) return; node.style.left = `${Math.max(8, originX + event.clientX - startX)}px`; node.style.top = `${Math.max(8, originY + event.clientY - startY)}px`; });
      node.addEventListener("pointerup", (event) => { if (!dragging) return; dragging = false; node.releasePointerCapture(event.pointerId); node.classList.remove("is-moving"); const state = getMemoryBoard(); state.nodes[node.dataset.code] = { x: parseFloat(node.style.left), y: parseFloat(node.style.top) }; saveMemoryBoard(state); drawMemoryConnections(svg, board.connections); });
    });
    drawMemoryConnections(svg, board.connections);
  }

  function drawMemoryConnections(svg, connections) {
    svg.replaceChildren();
    const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
    const marker = document.createElementNS("http://www.w3.org/2000/svg", "marker"); marker.setAttribute("id", "memoryArrow"); marker.setAttribute("markerWidth", "8"); marker.setAttribute("markerHeight", "8"); marker.setAttribute("refX", "7"); marker.setAttribute("refY", "3"); marker.setAttribute("orient", "auto");
    const arrow = document.createElementNS("http://www.w3.org/2000/svg", "path"); arrow.setAttribute("d", "M0,0 L0,6 L7,3 z"); marker.appendChild(arrow); defs.appendChild(marker); svg.appendChild(defs);
    const nodes = [...$("memoryBoard").querySelectorAll(".memory-node")];
    for (const connection of connections) {
      const a = nodes.find((node) => node.dataset.code === connection.from); const b = nodes.find((node) => node.dataset.code === connection.to); if (!a || !b) continue;
      const ax = parseFloat(a.style.left) + a.offsetWidth / 2, ay = parseFloat(a.style.top) + a.offsetHeight / 2; const bx = parseFloat(b.style.left) + b.offsetWidth / 2, by = parseFloat(b.style.top) + b.offsetHeight / 2;
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line"); line.setAttribute("x1", ax); line.setAttribute("y1", ay); line.setAttribute("x2", bx); line.setAttribute("y2", by); line.setAttribute("marker-end", "url(#memoryArrow)"); svg.appendChild(line);
      if (connection.label) { const text = document.createElementNS("http://www.w3.org/2000/svg", "text"); text.setAttribute("x", (ax + bx) / 2); text.setAttribute("y", (ay + by) / 2 - 8); text.textContent = connection.label; svg.appendChild(text); }
    }
  }

  async function addMemoryConnection() {
    const from = $("connectionFrom").value, to = $("connectionTo").value;
    if (!from || !to) { showToast("Escolha duas memórias."); return; }
    if (from === to) { showToast("Uma memória não pode se ligar a si mesma."); return; }
    const board = getMemoryBoard(); const existing = board.connections.find((item) => item.from === from && item.to === to);
    if (existing) existing.label = $("connectionLabel").value.trim();
    else board.connections.push({ id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`, from, to, label: $("connectionLabel").value.trim() });
    saveMemoryBoard(board); $("connectionLabel").value = ""; await renderMemoryBoard(); showToast("Conexão registrada no quadro.");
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

  function init() {
    $("masterLink").addEventListener("click", () => { location.hash = "admin"; });
    $("homeLibraryLink").addEventListener("click", () => { location.hash = "library"; });
    $("playerLibraryList").addEventListener("click", playerLibraryAction);
    $("libraryTabButton").addEventListener("click", () => setLibraryTab(false));
    $("boardTabButton").addEventListener("click", () => setLibraryTab(true));
    $("addFolderButton").addEventListener("click", () => { void addLibraryFolder(); });
    $("addConnectionButton").addEventListener("click", () => { void addMemoryConnection(); });
    $("playerLibraryList").addEventListener("dragover", (event) => { const folder = event.target.closest(".library-folder"); if (folder) { event.preventDefault(); folder.classList.add("drag-over"); } });
    $("playerLibraryList").addEventListener("drop", (event) => { const folder = event.target.closest(".library-folder"); if (!folder) return; event.preventDefault(); folder.classList.remove("drag-over"); void moveLibraryCard(event.dataTransfer.getData("text/plain"), folder.dataset.folderId); });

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
    $("loginForm").addEventListener("submit", (event) => {
      event.preventDefault();
      if ($("masterPassword").value !== MASTER_PASSWORD) {
        $("loginError").hidden = false;
        $("masterPassword").select();
        return;
      }
      sessionStorage.setItem(MASTER_FLAG, "true");
      $("loginError").hidden = true;
      $("masterPassword").value = "";
      if (location.hash === "#admin") void route();
      else location.hash = "admin";
    });
    $("sessionForm").addEventListener("submit", saveSession);
    $("audioInput").addEventListener("change", () => fileLabel($("audioInput"), "audioFileName", "MP3, OGG ou WAV · até 100 MB"));
    $("videoInput").addEventListener("change", () => fileLabel($("videoInput"), "videoFileName", "MP4, WebM ou OGG · até 250 MB"));
    $("sessionList").addEventListener("click", sessionAction);
    $("cancelEditButton").addEventListener("click", resetForm);
    $("logoutButton").addEventListener("click", () => {
      sessionStorage.removeItem(MASTER_FLAG);
      resetForm();
      location.hash = "";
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
