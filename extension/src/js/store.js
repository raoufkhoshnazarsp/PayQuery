/* مظفر — persistent storage (chrome.storage.local with localStorage fallback) */
(function (global) {
  "use strict";

  const STATE_KEY = "qc:state";
  const hasChromeStorage =
    typeof chrome !== "undefined" &&
    chrome.storage &&
    chrome.storage.local &&
    typeof chrome.storage.local.get === "function";

  const DEFAULT_SETTINGS = {
    apiKey: "",
    baseUrl: "",
    model: "",
    temperature: 0.2,
    maxTokens: 4000,
    theme: "dark",
    showLint: true,
    streaming: true,
    contextLimit: 128000,
    customInstructions: "",
    onboarded: false,
    docsUrl: "https://46-34-163-254.sslip.io/mozaffar",
    docsUser: "admin",
    docsPass: "",
    docsAutoSync: true,
    chUrl: "http://click.snappay.tech:8123",
    chDatabase: "minio_db",
    chUser: "raouf_khoshnazar",
    chPass: "",
    chMaxSeconds: 900
  };

  const DEFAULT_STATE = {
    settings: DEFAULT_SETTINGS,
    sessions: [],
    patterns: [],
    docs: { playbook: "", version: "", syncedAt: 0, source: "", error: "" },
    ui: { sidebarOpen: true, lastSessionId: null }
  };

  let state = null;

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function mergeSettings(saved) {
    return Object.assign({}, DEFAULT_SETTINGS, saved || {});
  }

  function normalize(raw) {
    const next = Object.assign({}, clone(DEFAULT_STATE), raw || {});
    next.settings = mergeSettings(raw && raw.settings);

    const sessions = Array.isArray(next.sessions) ? next.sessions : [];
    next.sessions = sessions
      .filter((session) => session && typeof session === "object")
      .map((session) => {
        const now = Date.now();
        const messages = Array.isArray(session.messages) ? session.messages : [];
        return {
          id: session.id || "s_" + now.toString(36) + Math.random().toString(36).slice(2, 6),
          title: typeof session.title === "string" ? session.title : "گفتگو",
          createdAt: session.createdAt || now,
          updatedAt: session.updatedAt || session.createdAt || now,
          summary: typeof session.summary === "string" ? session.summary : "",
          messages: messages
            .filter((message) => message && typeof message === "object")
            .map((message) => ({
              id: message.id || "m_" + Math.random().toString(36).slice(2, 10),
              role: message.role === "assistant" ? "assistant" : "user",
              content: typeof message.content === "string" ? message.content : "",
              createdAt: message.createdAt || now,
              meta: message.meta && typeof message.meta === "object" ? message.meta : {}
            }))
        };
      });

    const patterns = Array.isArray(next.patterns) ? next.patterns : [];
    next.patterns = patterns
      .filter((pattern) => pattern && typeof pattern === "object")
      .map((pattern) => {
        const now = Date.now();
        return {
          id: pattern.id || "p_" + now.toString(36) + Math.random().toString(36).slice(2, 6),
          title: typeof pattern.title === "string" ? pattern.title : "الگوی بدون عنوان",
          tags: Array.isArray(pattern.tags) ? pattern.tags.filter((tag) => typeof tag === "string") : [],
          notes: typeof pattern.notes === "string" ? pattern.notes : "",
          sql: typeof pattern.sql === "string" ? pattern.sql : "",
          params: pattern.params && typeof pattern.params === "object" ? pattern.params : {},
          createdAt: pattern.createdAt || now,
          updatedAt: pattern.updatedAt || pattern.createdAt || now,
          source: pattern.source && typeof pattern.source === "object" ? pattern.source : {},
          uses: Number(pattern.uses) || 0
        };
      });

    next.docs = Object.assign({}, DEFAULT_STATE.docs, next.docs || {});
    if (typeof next.docs.playbook !== "string") next.docs.playbook = "";
    if (!Array.isArray(next.docs.patterns)) delete next.docs.patterns;

    next.ui = Object.assign({}, DEFAULT_STATE.ui, next.ui || {});
    return next;
  }

  function readRaw() {
    if (hasChromeStorage) {
      return new Promise((resolve) => {
        chrome.storage.local.get(STATE_KEY, (result) => {
          resolve((result && result[STATE_KEY]) || null);
        });
      });
    }
    try {
      const raw = global.localStorage.getItem(STATE_KEY);
      return Promise.resolve(raw ? JSON.parse(raw) : null);
    } catch (error) {
      return Promise.resolve(null);
    }
  }

  function writeRaw(value) {
    if (hasChromeStorage) {
      return new Promise((resolve) => {
        chrome.storage.local.set({ [STATE_KEY]: value }, () => resolve(true));
      });
    }
    try {
      global.localStorage.setItem(STATE_KEY, JSON.stringify(value));
    } catch (error) {
      /* Storage full: keep working in memory. */
    }
    return Promise.resolve(true);
  }

  async function init() {
    if (state) return state;
    const raw = await readRaw();
    state = normalize(raw);
    return state;
  }

  function get() {
    return state || normalize(null);
  }

  async function persist() {
    await writeRaw(state);
    return state;
  }

  function uid(prefix) {
    const random =
      global.crypto && global.crypto.randomUUID
        ? global.crypto.randomUUID().slice(0, 8)
        : Math.random().toString(36).slice(2, 10);
    return (prefix || "id") + "_" + Date.now().toString(36) + random;
  }

  async function patchSettings(patch) {
    get().settings = Object.assign({}, get().settings, patch || {});
    await persist();
    return get().settings;
  }

  async function patchUi(patch) {
    get().ui = Object.assign({}, get().ui, patch || {});
    await persist();
    return get().ui;
  }

  function listSessions() {
    return get().sessions.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  function getSession(id) {
    return get().sessions.find((session) => session.id === id) || null;
  }

  async function createSession(title) {
    const now = Date.now();
    const session = {
      id: uid("s"),
      title: title || "گفتگوی جدید",
      createdAt: now,
      updatedAt: now,
      summary: "",
      messages: []
    };
    get().sessions.unshift(session);
    if (get().sessions.length > 200) get().sessions.length = 200;
    get().ui.lastSessionId = session.id;
    await persist();
    return session;
  }

  async function updateSession(id, patch) {
    const session = getSession(id);
    if (!session) return null;
    Object.assign(session, patch || {});
    session.updatedAt = Date.now();
    await persist();
    return session;
  }

  async function deleteSession(id) {
    const list = get().sessions;
    const index = list.findIndex((session) => session.id === id);
    if (index === -1) return false;
    list.splice(index, 1);
    if (get().ui.lastSessionId === id) {
      get().ui.lastSessionId = list[0] ? list[0].id : null;
    }
    await persist();
    return true;
  }

  async function clearSessions() {
    get().sessions = [];
    get().ui.lastSessionId = null;
    await persist();
  }

  function listPatterns() {
    return get()
      .patterns.slice()
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  }

  async function addPattern(pattern) {
    const now = Date.now();
    const record = Object.assign(
      {
        id: uid("p"),
        title: "الگوی بدون عنوان",
        tags: [],
        notes: "",
        sql: "",
        params: {},
        createdAt: now,
        updatedAt: now,
        source: {},
        uses: 0
      },
      pattern || {}
    );
    record.createdAt = record.createdAt || now;
    record.updatedAt = now;
    get().patterns.unshift(record);
    await persist();
    return record;
  }

  async function updatePattern(id, patch) {
    const pattern = get().patterns.find((item) => item.id === id);
    if (!pattern) return null;
    Object.assign(pattern, patch || {});
    pattern.updatedAt = Date.now();
    await persist();
    return pattern;
  }

  async function deletePattern(id) {
    const list = get().patterns;
    const index = list.findIndex((item) => item.id === id);
    if (index === -1) return false;
    list.splice(index, 1);
    await persist();
    return true;
  }

  function getDocs() {
    return get().docs;
  }

  async function setDocs(patch) {
    get().docs = Object.assign({}, get().docs, patch || {});
    await persist();
    return get().docs;
  }

  async function setPatterns(patterns) {
    const list = Array.isArray(patterns) ? patterns : [];
    get().patterns = list
      .filter((pattern) => pattern && typeof pattern === "object")
      .map((pattern, index) => {
        const now = Date.now();
        return {
          id: typeof pattern.id === "string" && pattern.id ? pattern.id : uid("p"),
          title: typeof pattern.title === "string" && pattern.title ? pattern.title : "الگوی بدون عنوان",
          tags: Array.isArray(pattern.tags) ? pattern.tags.filter((tag) => typeof tag === "string") : [],
          notes: typeof pattern.notes === "string" ? pattern.notes : "",
          sql: typeof pattern.sql === "string" ? pattern.sql : "",
          params: pattern.params && typeof pattern.params === "object" ? pattern.params : {},
          createdAt: Number(pattern.createdAt) || now - index,
          updatedAt: Number(pattern.updatedAt) || Number(pattern.createdAt) || now,
          source: pattern.source && typeof pattern.source === "object" ? pattern.source : {},
          uses: Number(pattern.uses) || 0,
          syncState: pattern.syncState || "synced"
        };
      });
    await persist();
    return get().patterns;
  }

  async function replaceAll(nextState) {
    state = normalize(nextState);
    await persist();
    return state;
  }

  const api = {
    init,
    get,
    persist,
    uid,
    patchSettings,
    patchUi,
    listSessions,
    getSession,
    createSession,
    updateSession,
    deleteSession,
    clearSessions,
    listPatterns,
    addPattern,
    updatePattern,
    deletePattern,
    getDocs,
    setDocs,
    setPatterns,
    replaceAll,
    DEFAULT_SETTINGS
  };

  global.QCStore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
