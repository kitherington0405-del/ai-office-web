/* AI 비서실 대시보드 — 비밀값 없음(config.js에서 주소·클라이언트 ID만) */
(function () {
  "use strict";

  var CFG = window.AI_OFFICE_CONFIG || {};
  var KEY_SESSION = "aiOfficeSession";
  var KEY_MODE = "aiOfficeMode";
  var KEY_TURNS = "aiOfficeTurns";
  var KEY_TAB = "aiOfficeTab";
  var POLL_OFFICE_MS = 25000;
  var POLL_ROOM_MS = 28000;
  var LABEL = { pickle: "피클 AI", muse: "메타 뮤즈", claude: "김대리" };
  var AVATAR = { pickle: "🥒", muse: "🎧", claude: "👔" };

  var state = {
    session: null,
    tab: "office",
    mode: "single",
    turns: 4,
    target: "muse",
    answers: [],
    asked: [],
    feed: [],
    seen: Object.create(null),
    clearedBefore: 0,
    timer: null,
    sending: false,
  };

  /* ---------- helpers ---------- */
  function $(sel) { return document.querySelector(sel); }
  function $$(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }
  function speakerOf(source) {
    if (source === "pickle" || source === "claude") return source;
    return "muse";
  }
  function fmtTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }
  function stripHeader(text) {
    if (!text) return "";
    return String(text).replace(/^\[자동 회의 \d+\/\d+\] 주제:[^\n]*\n+/, "").trim();
  }
  function baseUrl() {
    return String(CFG.RELAY_BASE_URL || "").replace(/\/+$/, "");
  }

  /* ---------- API ---------- */
  function ApiError(status, message) {
    this.status = status;
    this.message = message;
  }

  function api(path, options) {
    options = options || {};
    var base = baseUrl();
    if (!base) {
      return Promise.reject(new ApiError(0, "릴레이 주소(config.js의 RELAY_BASE_URL)가 비어 있습니다."));
    }
    var headers = { Accept: "application/json" };
    var init = { method: options.method || "GET", headers: headers, cache: "no-store" };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    if (options.auth !== false && state.session && state.session.token) {
      headers.Authorization = "Bearer " + state.session.token;
    }
    return fetch(base + path, init).then(function (res) {
      return res.text().then(function (raw) {
        var data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch (err) { data = null; }
        if (res.status === 401 && options.auth !== false) {
          handleUnauthorized();
          throw new ApiError(401, "세션이 만료되었습니다. 다시 로그인해 주세요.");
        }
        if (!res.ok) {
          var detail = data && (data.detail || data.error);
          if (Array.isArray(detail)) detail = "요청 형식이 올바르지 않습니다.";
          throw new ApiError(res.status, detail || ("요청 실패 (" + res.status + ")"));
        }
        return data || {};
      });
    });
  }

  /* ---------- session ---------- */
  function loadSession() {
    try {
      var raw = sessionStorage.getItem(KEY_SESSION);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.token) return null;
      if (parsed.expiresAt && new Date(parsed.expiresAt).getTime() <= Date.now()) {
        sessionStorage.removeItem(KEY_SESSION);
        return null;
      }
      return parsed;
    } catch (err) {
      return null;
    }
  }

  function saveSession(data) {
    var session = { token: data.session_token, email: data.email, expiresAt: data.expires_at };
    sessionStorage.setItem(KEY_SESSION, JSON.stringify(session));
    state.session = session;
  }

  function clearSession() {
    state.session = null;
    state.answers = [];
    state.asked = [];
    state.feed = [];
    state.seen = Object.create(null);
    state.clearedBefore = 0;
    sessionStorage.removeItem(KEY_SESSION);
  }

  /* ---------- 로그인 화면 ---------- */
  function showLogin(message) {
    stopPolling();
    $("#app-view").hidden = true;
    $("#login-view").hidden = false;
    $("#who").hidden = true;
    var note = $("#login-note");
    if (message) {
      note.textContent = message;
      note.hidden = false;
    } else {
      note.hidden = true;
    }
  }

  function handleUnauthorized() {
    clearSession();
    showLogin("세션이 만료되었습니다. 다시 로그인해 주세요.");
  }

  function loadGoogleScript() {
    return new Promise(function (resolve, reject) {
      if (window.google && window.google.accounts && window.google.accounts.id) return resolve();
      var existing = document.getElementById("gsi-script");
      if (existing) {
        existing.addEventListener("load", function () { resolve(); });
        existing.addEventListener("error", function () { reject(new Error("script")); });
        return;
      }
      var script = document.createElement("script");
      script.id = "gsi-script";
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error("script")); };
      document.head.appendChild(script);
    });
  }

  function onCredential(response) {
    if (!response || !response.credential) return;
    api("/api/auth/google", { method: "POST", body: { id_token: response.credential }, auth: false })
      .then(function (data) {
        saveSession(data);
        enterApp();
      })
      .catch(function (err) {
        var message = err.status === 403
          ? "이 Google 계정은 허용 목록(ALLOWED_EMAILS)에 없습니다."
          : err.status === 503
            ? "릴레이에 GOOGLE_CLIENT_ID가 설정되지 않았습니다."
            : err.message;
        showLogin(message);
      });
  }

  function initGoogle() {
    var note = $("#login-note");
    if (!CFG.GOOGLE_CLIENT_ID) {
      note.textContent = "config.js 의 GOOGLE_CLIENT_ID 가 비어 있습니다. Google Cloud 콘솔에서 만든 OAuth 클라이언트 ID를 넣어 주세요.";
      note.hidden = false;
      return;
    }
    loadGoogleScript().then(function () {
      window.google.accounts.id.initialize({
        client_id: CFG.GOOGLE_CLIENT_ID,
        callback: onCredential,
        ux_mode: "popup",
        auto_select: false,
      });
      window.google.accounts.id.renderButton($("#gsi-button"), {
        theme: "filled_black",
        size: "large",
        shape: "pill",
        text: "signin_with",
        locale: "ko",
      });
    }).catch(function () {
      note.textContent = "Google 로그인 스크립트를 불러오지 못했습니다. 네트워크를 확인해 주세요.";
      note.hidden = false;
    });
  }

  /* ---------- 앱 진입 ---------- */
  function enterApp() {
    $("#login-view").hidden = true;
    $("#app-view").hidden = false;
    $("#who").hidden = false;
    $("#who-email").textContent = state.session.email || "";
    autoResize();
    var savedTab = sessionStorage.getItem(KEY_TAB);
    setTab(savedTab === "room" ? "room" : "office");
    refresh();
  }

  function logout() {
    clearSession();
    if (window.google && window.google.accounts && window.google.accounts.id) {
      window.google.accounts.id.disableAutoSelect();
    }
    showLogin("");
    $("#gsi-button").innerHTML = "";
    initGoogle();
  }

  /* ---------- 탭 ---------- */
  function setTab(tab) {
    state.tab = tab;
    try { sessionStorage.setItem(KEY_TAB, tab); } catch (err) { /* 무시 */ }
    $$(".tab").forEach(function (btn) {
      var active = btn.getAttribute("data-tab") === tab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    $("#tab-office").hidden = tab !== "office";
    $("#tab-room").hidden = tab !== "room";
    startPolling();
  }

  function refresh() {
    if (!state.session) return;
    if (state.tab === "office") pollOffice();
    else pollRoom();
  }

  function stopPolling() {
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
  }

  function startPolling() {
    stopPolling();
    var interval = state.tab === "office" ? POLL_OFFICE_MS : POLL_ROOM_MS;
    state.timer = setInterval(function () {
      if (document.hidden) return;
      if (state.tab === "office") pollOffice();
      else pollRoom();
    }, interval);
  }

  /* ---------- 비서실 지시 ---------- */
  function pollOffice() {
    api("/api/muse-chat/replies?include_acked=false&limit=50")
      .then(function (data) {
        var items = (data.items || []).slice().sort(function (a, b) {
          return String(a.replied_at || "").localeCompare(String(b.replied_at || ""));
        });
        var newIds = [];
        items.forEach(function (item) {
          if (!state.seen[item.id]) {
            state.seen[item.id] = true;
            state.answers.push(item);
            newIds.push(item.id);
          }
          state.asked = state.asked.filter(function (asked) { return asked.id !== item.id; });
        });
        renderOffice();
        if (newIds.length) ack(newIds);
      })
      .catch(function (err) { if (err.status !== 401) console.warn(err.message); });
  }

  function ack(ids) {
    return api("/api/muse-chat/ack", { method: "POST", body: { ids: ids } })
      .then(function () { /* 표시 완료 */ })
      .catch(function (err) { if (err.status !== 401) console.warn(err.message); });
  }

  function answerCard(item) {
    var who = speakerOf(item.source);
    var card = el("article", "answer-card");
    var head = el("div", "answer-head");
    head.appendChild(el("span", null, AVATAR[who]));
    head.appendChild(el("span", "name", LABEL[who]));
    head.appendChild(el("span", "when", fmtTime(item.replied_at || item.created_at)));
    card.appendChild(head);
    var question = item.turn_index >= 2 ? (item.topic || "") : stripHeader(item.message);
    if (question) card.appendChild(el("p", "answer-q", "Q. " + question.slice(0, 200)));
    card.appendChild(el("p", "answer-body", item.reply || ""));
    return card;
  }

  function pendingCard(item) {
    var who = speakerOf(item.source);
    var card = el("article", "answer-card is-pending");
    var head = el("div", "answer-head");
    head.appendChild(el("span", null, AVATAR[who]));
    head.appendChild(el("span", "name", LABEL[who]));
    head.appendChild(el("span", "when", fmtTime(item.created_at)));
    card.appendChild(head);
    var asked = item.turn_index >= 2 ? (item.topic || "") : stripHeader(item.message);
    card.appendChild(el("p", "answer-q", "Q. " + asked.slice(0, 200)));
    card.appendChild(el("p", "answer-body", "답변을 기다리는 중…"));
    return card;
  }

  function renderOffice() {
    var host = $("#answers");
    host.innerHTML = "";
    var answers = state.answers.slice().sort(function (a, b) {
      return String(b.replied_at || "").localeCompare(String(a.replied_at || ""));
    });
    answers.slice(0, 20).forEach(function (item) { host.appendChild(answerCard(item)); });
    state.asked.slice(0, 5).forEach(function (item) { host.appendChild(pendingCard(item)); });
    if (!host.children.length) {
      host.appendChild(el("p", "empty", "아직 받은 답이 없습니다."));
    }
  }

  /* ---------- 에이전트 채팅방 ---------- */
  function pollRoom() {
    api("/api/agent-chat/feed?limit=100")
      .then(function (data) {
        state.feed = (data.items || []).slice().sort(function (a, b) {
          return String(a.created_at || "").localeCompare(String(b.created_at || ""));
        });
        renderRoom();
      })
      .catch(function (err) { if (err.status !== 401) console.warn(err.message); });
  }

  function visibleFeed() {
    return state.feed.filter(function (item) {
      if (state.clearedBefore <= 0) return true;
      if (item.status === "pending") return true;
      var created = new Date(item.created_at || 0).getTime();
      return !(created <= state.clearedBefore);
    });
  }

  function row(side, speaker, body, timeText) {
    var wrapper = el("div", "row" + (side === "mine" ? " mine" : ""));
    wrapper.appendChild(el("div", "avatar", side === "mine" ? "🙂" : AVATAR[speaker]));
    var msg = el("div", "msg");
    msg.appendChild(el("span", "name-tag", side === "mine" ? "나" : LABEL[speaker]));
    var bubble = el("div", "bubble" + (side === "mine" ? "" : " " + speaker));
    bubble.appendChild(document.createTextNode(body));
    if (timeText) bubble.appendChild(el("span", "bubble-time", timeText));
    msg.appendChild(bubble);
    wrapper.appendChild(msg);
    return wrapper;
  }

  function renderRoom(options) {
    var host = $("#chat");
    var previousCount = host.getAttribute("data-count") ? Number(host.getAttribute("data-count")) : 0;
    host.innerHTML = "";
    var items = visibleFeed();
    if (!items.length) {
      host.appendChild(el("p", "empty", "아직 대화가 없습니다. 아래에서 회의를 시작해 보세요."));
      host.setAttribute("data-count", "0");
      return;
    }
    items.forEach(function (item) {
      var turn = item.turn_index || 1;
      var max = item.max_turns || 1;
      var who = speakerOf(item.source);

      if (turn >= 2 && item.meeting_id) {
        // 2턴 이후 중계문은 말풍선 대신 가운데 한 줄 배지
        host.appendChild(el("div", "relay", "🤝 회의 " + turn + "/" + max + " · " + LABEL[who] + "에게 전달 중"));
      } else {
        host.appendChild(row("mine", who, stripHeader(item.message), fmtTime(item.created_at)));
      }

      if (item.status === "done" && item.reply) {
        host.appendChild(row("them", who, item.reply, fmtTime(item.replied_at)));
      } else {
        var waiting = el("div", "row");
        waiting.appendChild(el("div", "avatar", AVATAR[who]));
        var msg = el("div", "msg");
        msg.appendChild(el("span", "name-tag", LABEL[who]));
        msg.appendChild(el("span", "pending-line", "답변을 기다리는 중…"));
        waiting.appendChild(msg);
        host.appendChild(waiting);
      }
    });
    host.setAttribute("data-count", String(items.length));
    if ((options && options.scroll) || items.length !== previousCount) {
      var last = host.lastElementChild;
      if (last && last.scrollIntoView) last.scrollIntoView({ block: "nearest" });
    }
  }

  /* ---------- 입력창 ---------- */
  function setMode(mode) {
    state.mode = mode === "meeting" ? "meeting" : "single";
    sessionStorage.setItem(KEY_MODE, state.mode);
    $$(".mode").forEach(function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-mode") === state.mode);
    });
    $("#turn-pills").hidden = state.mode !== "meeting";
    var seg = $("#target-seg");
    if (seg) seg.classList.toggle("is-muted", state.mode === "meeting");
    updateComposerNote();
  }

  function setTurns(turns) {
    state.turns = [4, 6, 8].indexOf(turns) >= 0 ? turns : 4;
    sessionStorage.setItem(KEY_TURNS, String(state.turns));
    $$(".pill").forEach(function (btn) {
      btn.classList.toggle("is-active", Number(btn.getAttribute("data-turns")) === state.turns);
    });
    updateComposerNote();
  }

  function setTarget(target) {
    state.target = (target === "pickle" || target === "claude") ? target : "muse";
    $$("#target-seg .seg").forEach(function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-target") === state.target);
    });
    updateComposerNote();
  }

  function updateComposerNote() {
    var note = $("#composer-note");
    if (!note) return;
    if (state.mode === "meeting") {
      note.textContent = "🤝 자동 회의 " + state.turns + "턴 · 메타 뮤즈 → 피클 AI → 김대리 순서로 돌아가며 답합니다.";
    } else {
      note.textContent = "💬 " + LABEL[state.target] + "에게 1회 질문합니다.";
    }
  }

  function autoResize() {
    var input = $("#input");
    input.style.height = "auto";
    input.style.height = Math.max(48, Math.min(input.scrollHeight, 140)) + "px";
  }

  function submit(event) {
    if (event) event.preventDefault();
    if (state.sending) return;
    var input = $("#input");
    var text = input.value.trim();
    if (!text) return;

    var meeting = state.mode === "meeting";
    var payload = {
      message: text,
      meeting_turns: meeting ? state.turns : 1,
      source: meeting ? "agent-room" : (state.target === "muse" ? "agent-room" : state.target),
    };

    state.sending = true;
    $("#send").disabled = true;
    api("/api/muse-chat/send", { method: "POST", body: payload })
      .then(function (data) {
        input.value = "";
        autoResize();
        if (data && data.item) {
          if (meeting) {
            setTab("room");
            pollRoom();
          } else {
            state.asked.unshift({
              id: data.item.id,
              message: data.item.message,
              source: data.item.source,
              created_at: data.item.created_at,
            });
            renderOffice();
            pollOffice();
          }
        }
      })
      .catch(function (err) {
        if (err.status !== 401) window.alert(err.message);
      })
      .then(function () {
        state.sending = false;
        $("#send").disabled = false;
      });
  }

  /* ---------- 이벤트 ---------- */
  function bind() {
    $$(".tab").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setTab(btn.getAttribute("data-tab"));
        refresh();
      });
    });

    $$(".mode").forEach(function (btn) {
      btn.addEventListener("click", function () { setMode(btn.getAttribute("data-mode")); });
    });

    $$(".pill").forEach(function (btn) {
      btn.addEventListener("click", function () { setTurns(Number(btn.getAttribute("data-turns"))); });
    });

    $$("#target-seg .seg").forEach(function (btn) {
      btn.addEventListener("click", function () { setTarget(btn.getAttribute("data-target")); });
    });

    $("#composer").addEventListener("submit", submit);
    $("#input").addEventListener("input", autoResize);
    $("#input").addEventListener("keydown", function (event) {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") submit(event);
    });

    $("#logout").addEventListener("click", logout);

    $("#tidy").addEventListener("click", function () {
      state.clearedBefore = Date.now();
      $("#untidy").disabled = false;
      renderRoom();
    });
    $("#untidy").addEventListener("click", function () {
      state.clearedBefore = 0;
      $("#untidy").disabled = true;
      renderRoom();
    });

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) refresh();
    });
  }

  /* ---------- 시작 ---------- */
  function boot() {
    var savedMode = sessionStorage.getItem(KEY_MODE);
    var savedTurns = Number(sessionStorage.getItem(KEY_TURNS));
    bind();
    setMode(savedMode === "meeting" ? "meeting" : "single");
    setTurns([4, 6, 8].indexOf(savedTurns) >= 0 ? savedTurns : 4);
    setTarget("muse");
    autoResize();

    state.session = loadSession();
    if (state.session) {
      enterApp();
    } else {
      showLogin("");
      initGoogle();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
