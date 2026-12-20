"use strict";

(() => {
  const config = window.ECO_SUPABASE_CONFIG || {};
  const baseUrl = String(config.url || "").trim().replace(/\/+$/, "");
  const anonKey = String(config.anonKey || "").trim();
  const SESSION_KEY = "eco-supabase-session-v1";
  const BUCKET = "eco-media";
  let session = readSession();
  let refreshPromise;

  function readSession() {
    try {
      const saved = localStorage.getItem(SESSION_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  }

  function saveSession(value) {
    session = value;
    if (value) localStorage.setItem(SESSION_KEY, JSON.stringify(value));
    else localStorage.removeItem(SESSION_KEY);
  }

  function isConfigured() {
    if (!baseUrl || !anonKey) return false;
    try {
      const endpoint = new URL(baseUrl);
      return endpoint.protocol === "https:"
        && endpoint.hostname.endsWith(".supabase.co")
        && endpoint.pathname === "/"
        && !endpoint.search
        && !endpoint.hash;
    } catch {
      return false;
    }
  }

  function requireConfiguration() {
    if (!isConfigured()) {
      throw new Error("A nuvem ainda não foi configurada. O armazenamento continua local neste navegador.");
    }
  }

  function errorMessage(data, fallback) {
    return data?.msg || data?.message || data?.error_description || data?.error || fallback;
  }

  async function readResponse(response) {
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  async function refreshAccessToken() {
    if (!session?.refresh_token) {
      saveSession(null);
      throw new Error("Sua sessão expirou. Entre novamente.");
    }
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      const response = await fetch(`${baseUrl}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: { apikey: anonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: session.refresh_token })
      });
      const data = await readResponse(response);
      if (!response.ok) {
        saveSession(null);
        throw new Error(errorMessage(data, "Não foi possível renovar a sessão."));
      }
      saveSession(data);
      return data;
    })();
    try {
      return await refreshPromise;
    } finally {
      refreshPromise = null;
    }
  }

  async function request(path, options = {}, retried = false) {
    requireConfiguration();
    const headers = {
      apikey: anonKey,
      Authorization: `Bearer ${session?.access_token || anonKey}`,
      ...options.headers
    };
    let body = options.body;
    if (body !== undefined && !(body instanceof Blob) && !(body instanceof ArrayBuffer)) {
      headers["Content-Type"] ||= "application/json";
      body = JSON.stringify(body);
    }
    const response = await fetch(`${baseUrl}${path}`, {
      method: options.method || "GET",
      headers,
      body
    });
    if (response.status === 401 && session?.refresh_token && !retried) {
      await refreshAccessToken();
      return request(path, options, true);
    }
    const data = await readResponse(response);
    if (!response.ok) {
      const error = new Error(errorMessage(data, `Supabase respondeu ${response.status}.`));
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function authorizedFetch(url, options, retried = false) {
    const headers = {
      apikey: anonKey,
      Authorization: `Bearer ${session?.access_token || anonKey}`,
      ...options.headers
    };
    const response = await fetch(url, { ...options, headers });
    if (response.status === 401 && session?.refresh_token && !retried) {
      await refreshAccessToken();
      return authorizedFetch(url, options, true);
    }
    return response;
  }

  async function authRequest(path, body) {
    requireConfiguration();
    const response = await fetch(`${baseUrl}/auth/v1/${path}`, {
      method: "POST",
      headers: { apikey: anonKey, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await readResponse(response);
    if (!response.ok) throw new Error(errorMessage(data, "Falha na autenticação."));
    if (data?.access_token) saveSession(data);
    return data;
  }

  async function signIn(email, password) {
    return authRequest("token?grant_type=password", { email, password });
  }

  async function signUp(email, password) {
    return authRequest("signup", { email, password });
  }

  async function signOut() {
    if (session?.access_token) {
      try {
        await request("/auth/v1/logout", { method: "POST" });
      } finally {
        saveSession(null);
      }
    } else {
      saveSession(null);
    }
  }

  async function getUser() {
    if (!session?.access_token) return null;
    return request("/auth/v1/user");
  }

  async function isMaster() {
    if (!session?.access_token) return false;
    return request("/rest/v1/rpc/eco_is_master", {
      method: "POST",
      body: {}
    });
  }

  function encodedPath(path) {
    return path.split("/").map(encodeURIComponent).join("/");
  }

  function extensionFor(name) {
    const extension = String(name || "").split(".").pop().toLowerCase().replace(/[^a-z0-9]/g, "");
    return extension || "bin";
  }

  function encodeMetadata(value) {
    return btoa(value);
  }

  async function uploadMedia(userId, sessionId, file, name, onProgress) {
    const path = `${userId}/${sessionId}/${crypto.randomUUID()}.${extensionFor(name || file.name)}`;
    const uploadUrl = `${baseUrl}/storage/v1/upload/resumable`;
    const contentType = file.type || "application/octet-stream";
    const createResponse = await authorizedFetch(uploadUrl, {
      method: "POST",
      headers: {
        "Tus-Resumable": "1.0.0",
        "Upload-Length": String(file.size),
        "Upload-Metadata": [
          `bucketName ${encodeMetadata(BUCKET)}`,
          `objectName ${encodeMetadata(path)}`,
          `contentType ${encodeMetadata(contentType)}`
        ].join(","),
        "x-upsert": "false"
      }
    });
    if (createResponse.status !== 201) {
      const data = await readResponse(createResponse);
      throw new Error(errorMessage(data, `Supabase não iniciou o envio TUS (HTTP ${createResponse.status}).`));
    }
    const location = createResponse.headers.get("Location");
    if (!location) throw new Error("Supabase iniciou o envio sem retornar o endereço de continuação.");
    const resumableUrl = new URL(location, uploadUrl).href;
    const chunkSize = 6 * 1024 * 1024;
    let offset = 0;
    while (offset < file.size) {
      const end = Math.min(offset + chunkSize, file.size);
      const response = await authorizedFetch(resumableUrl, {
        method: "PATCH",
        headers: {
          "Tus-Resumable": "1.0.0",
          "Upload-Offset": String(offset),
          "Content-Type": "application/offset+octet-stream"
        },
        body: file.slice(offset, end)
      });
      if (response.status !== 204) {
        const data = await readResponse(response);
        throw new Error(errorMessage(data, `Falha no envio do arquivo (HTTP ${response.status}).`));
      }
      const nextOffset = Number(response.headers.get("Upload-Offset"));
      if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset) {
        throw new Error("O servidor retornou uma posição inválida durante o envio do arquivo.");
      }
      offset = nextOffset;
      onProgress?.(offset, file.size);
    }
    return path;
  }

  function fromDatabase(row) {
    return {
      id: row.id,
      ownerId: row.owner_id,
      code: row.code,
      title: row.title,
      description: row.description || "",
      story: row.story,
      audio: null,
      audioPath: row.audio_path,
      audioName: row.audio_name || "",
      video: null,
      videoPath: row.video_path,
      videoName: row.video_name || "",
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deletedAt: row.deleted_at,
      cloud: true
    };
  }

  async function getOwnSessions() {
    const rows = await request("/rest/v1/eco_sessions?select=*&order=created_at.desc");
    return rows.map(fromDatabase);
  }

  async function getOwnSession(id) {
    const rows = await request(`/rest/v1/eco_sessions?select=*&id=eq.${encodeURIComponent(id)}&limit=1`);
    return rows.length ? fromDatabase(rows[0]) : null;
  }

  async function saveOwnSession(sessionData, mediaChanges = {}) {
    const user = await getUser();
    if (!user?.id) throw new Error("Entre na conta do Mestre para salvar na nuvem.");
    const id = sessionData.id || crypto.randomUUID();
    let audioPath = mediaChanges.existingAudioPath || null;
    let videoPath = mediaChanges.existingVideoPath || null;

    if (mediaChanges.audioFile) {
      audioPath = await uploadMedia(user.id, id, mediaChanges.audioFile, mediaChanges.audioName, mediaChanges.onAudioProgress);
    } else if (mediaChanges.removeAudio) {
      audioPath = null;
    }
    if (mediaChanges.videoFile) {
      videoPath = await uploadMedia(user.id, id, mediaChanges.videoFile, mediaChanges.videoName, mediaChanges.onVideoProgress);
    } else if (mediaChanges.removeVideo) {
      videoPath = null;
    }
    if (!audioPath && !videoPath) throw new Error("Envie pelo menos um arquivo de áudio ou vídeo.");

    const row = {
      id,
      owner_id: user.id,
      code: sessionData.code,
      title: sessionData.title,
      description: sessionData.description || "",
      story: sessionData.story,
      audio_path: audioPath,
      audio_name: audioPath ? (mediaChanges.audioFile ? mediaChanges.audioName : sessionData.audioName || "") : "",
      video_path: videoPath,
      video_name: videoPath ? (mediaChanges.videoFile ? mediaChanges.videoName : sessionData.videoName || "") : "",
      created_at: sessionData.createdAt || new Date().toISOString(),
      updated_at: new Date().toISOString(),
      deleted_at: null
    };
    const saved = await request("/rest/v1/eco_sessions?on_conflict=id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: [row]
    });
    return fromDatabase(saved[0]);
  }

  async function archiveSession(sessionData) {
    const user = await getUser();
    if (!user?.id) throw new Error("Entre na sua conta para sincronizar a biblioteca entre dispositivos.");
    const row = {
      user_id: user.id,
      code: sessionData.code,
      title: sessionData.title,
      description: sessionData.description || "",
      audio_name: sessionData.audioName || "",
      video_name: sessionData.videoName || "",
      favorite: Boolean(sessionData.favorite),
      folder_id: sessionData.folderId || "geral",
      library_order: Number.isFinite(sessionData.libraryOrder) ? sessionData.libraryOrder : 999999,
      unlocked_at: sessionData.unlockedAt || new Date().toISOString()
    };
    const saved = await request("/rest/v1/eco_player_library?on_conflict=user_id,code", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=representation" },
      body: [row]
    });
    return saved[0];
  }

  async function getPlayerLibrary() {
    return request("/rest/v1/eco_player_library?select=*&order=unlocked_at.desc");
  }

  async function getPlayerLibraryItem(code) {
    const rows = await request(`/rest/v1/eco_player_library?select=*&code=eq.${encodeURIComponent(code)}&limit=1`);
    return rows[0] || null;
  }

  async function deletePlayerLibraryItem(code) {
    await request(`/rest/v1/eco_player_library?code=eq.${encodeURIComponent(code)}`, { method: "DELETE" });
  }

  async function getPlayerPreferences() {
    const rows = await request("/rest/v1/eco_player_preferences?select=preferences&limit=1");
    return rows[0]?.preferences || null;
  }

  async function savePlayerPreferences(preferences) {
    const user = await getUser();
    if (!user?.id) throw new Error("Entre na sua conta para sincronizar a biblioteca.");
    await request("/rest/v1/eco_player_preferences?on_conflict=user_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: [{ user_id: user.id, preferences, updated_at: new Date().toISOString() }]
    });
  }

  async function unlockSession(code) {
    const row = await request("/functions/v1/eco-unlock", {
      method: "POST",
      body: { code }
    });
    if (!row) return null;
    const sessionData = fromDatabase(row);
    sessionData.audio = row.audio_url || null;
    sessionData.video = row.video_url || null;
    return sessionData;
  }

  async function deleteOwnSession(id) {
    await request(`/rest/v1/eco_sessions?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: { deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() }
    });
  }

  async function restoreOwnSession(id) {
    await request(`/rest/v1/eco_sessions?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: { deleted_at: null, updated_at: new Date().toISOString() }
    });
  }

  async function restoreLastSession(id) {
    await request("/rest/v1/rpc/eco_restore_last_session", {
      method: "POST",
      body: { p_session_id: id }
    });
  }

  async function migrateSession(sessionData) {
    return saveOwnSession({
      ...sessionData,
      id: /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(sessionData.id) ? sessionData.id : crypto.randomUUID(),
      createdAt: sessionData.createdAt || new Date().toISOString()
    }, {
      audioFile: sessionData.audio instanceof Blob ? sessionData.audio : null,
      audioName: sessionData.audioName || sessionData.audio?.name || "",
      videoFile: sessionData.video instanceof Blob ? sessionData.video : null,
      videoName: sessionData.videoName || sessionData.video?.name || ""
    });
  }

  async function listSessionCodes() {
    const rows = await request("/rest/v1/eco_sessions?select=code");
    return new Set(rows.map((row) => row.code));
  }

  window.EcoCloud = Object.freeze({
    isConfigured,
    hasSession: () => Boolean(session?.access_token),
    signIn,
    signUp,
    signOut,
    getUser,
    isMaster,
    getOwnSessions,
    getOwnSession,
    saveOwnSession,
    deleteOwnSession,
    restoreOwnSession,
    restoreLastSession,
    unlockSession,
    archiveSession,
    getPlayerLibrary,
    getPlayerLibraryItem,
    deletePlayerLibraryItem,
    getPlayerPreferences,
    savePlayerPreferences,
    migrateSession,
    listSessionCodes
  });
})();
