/* AI 비서실 대시보드 (GitHub Pages 정적 페이지) */
(function () {
  'use strict';

  var CFG = window.AI_OFFICE_CONFIG || {};

  var TOKEN_KEY = 'aiOffice.token';
  var EMAIL_KEY = 'aiOffice.email';
  var TARGET_KEY = 'aiOffice.target';
  var MODE_KEY = 'aiOffice.mode';
  var TURNS_KEY = 'aiOffice.turns';
  var TIDY_KEY = 'aiOffice.tidyBefore';
  var INSTR_KEY = 'aiOffice.instructionIds';

  var POLL_COMMANDS_MS = 25000;
  var POLL_ROOM_MS = 28000;

  var LOGIN_LABEL = '나';
  var PICKLE_LABEL = '피클 AI';
  var MUSE_LABEL = '메타 뮤즈';

  var state = {
    token: sessionStorage.getItem(TOKEN_KEY) || '',
    email: sessionStorage.getItem(EMAIL_KEY) || '',
    target: sessionStorage.getItem(TARGET_KEY) || 'muse',
    mode: sessionStorage.getItem(MODE_KEY) || 'single',
    turns: parseInt(sessionStorage.getItem(TURNS_KEY) || '4', 10) || 4,
    tab: 'commands',
    instructions: [],
    feed: [],
    tidyBefore: sessionStorage.getItem(TIDY_KEY) || '',
    timer: null,
    loginReady: false,
    busy: false,
    preview: new URLSearchParams(window.location.search).get('preview') === '1'
  };

  function el(id) {
    return document.getElementById(id);
  }

  /* ---------------------------------------------------------------- 공통 */

  function apiBase() {
    return String(CFG.RELAY_BASE_URL || '').replace(/\/+$/, '');
  }

  function configured() {
    var url = String(CFG.RELAY_BASE_URL || '');
    var cid = String(CFG.GOOGLE_CLIENT_ID || '');
    return url.indexOf('http') === 0 && url.indexOf('YOUR-') === -1 && cid.indexOf('YOUR_') !== 0;
  }

  function recipientLabel(source) {
    return source === 'pickle' ? PICKLE_LABEL : MUSE_LABEL;
  }

  function whoLabel(who) {
    if (who === 'me') return LOGIN_LABEL;
    return who === 'pickle' ? PICKLE_LABEL : MUSE_LABEL;
  }

  function targetSource() {
    return state.target === 'pickle' ? 'pickle' : 'web';
  }

  function formatTime(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    var hours = String(date.getHours());
    var minutes = String(date.getMinutes());
    if (hours.length < 2) hours = '0' + hours;
    if (minutes.length < 2) minutes = '0' + minutes;
    return hours + ':' + minutes;
  }

  function toast(message) {
    var node = el('toast');
    node.textContent = message;
    node.classList.remove('hidden');
    window.clearTimeout(toast._timer);
    toast._timer = window.setTimeout(function () {
      node.classList.add('hidden');
    }, 3200);
  }

  function setStatus(id, text) {
    var node = el(id);
    if (node) node.textContent = text;
  }

  function parseMeeting(message) {
    var match = /^\[자동 회의의 (\d+)\/(\d+)\]\s*([\s\S]*)$/.exec(message || '');
    if (!match) return null;
    var rest = match[3];
    var cut = rest.indexOf('\n\n직전 답변:');
    var topic = cut >= 0 ? rest.slice(0, cut) : rest;
    return {
      turn: parseInt(match[1], 10),
      max: parseInt(match[2], 10),
      topic: topic.trim()
    };
  }

  /* ------------------------------------------------------------ 네트워크 */

  async function request(path, options) {
    var opts = options || {};
    var headers = {};
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    var body;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    var response = await fetch(apiBase() + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: body
    });
    if (response.status === 401) {
      logout('세션이 만료되었습니다. 다시 로그인해 주세요.');
      throw new Error('unauthorized');
    }
    var text = await response.text();
    var data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (error) {
        data = null;
      }
    }
    if (!response.ok) {
      var detail = data && data.detail ? data.detail : '요청에 실패했습니다 (' + response.status + ')';
      if (typeof detail !== 'string') detail = JSON.stringify(detail);
      throw new Error(detail);
    }
    return data || {};
  }

  async function loginWithGoogle(credential) {
    var response = await fetch(apiBase() + '/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: credential })
    });
    var data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    if (!response.ok) {
      var detail = data && data.detail ? data.detail : '로그인에 실패했습니다.';
      if (typeof detail !== 'string') detail = JSON.stringify(detail);
      throw new Error(detail);
    }
    return data;
  }

  /* -------------------------------------------------------------- 로그인 */

  function setLoginError(message) {
    var node = el('login-error');
    node.textContent = message || '';
    node.classList.toggle('hidden', !message);
  }

  function waitForGsi(timeoutMs) {
    return new Promise(function (resolve, reject) {
      var started = Date.now();
      (function poll() {
        if (window.google && window.google.accounts && window.google.accounts.id) {
          resolve();
          return;
        }
        if (Date.now() - started > timeoutMs) {
          reject(new Error('google identity services unavailable'));
          return;
        }
        window.setTimeout(poll, 120);
      })();
    });
  }

  function handleCredential(response) {
    setLoginError('');
    loginWithGoogle(response.credential)
      .then(function (data) {
        state.token = data.session_token;
        state.email = data.email || '';
        sessionStorage.setItem(TOKEN_KEY, state.token);
        sessionStorage.setItem(EMAIL_KEY, state.email);
        showApp();
      })
      .catch(function (error) {
        setLoginError(error.message || '로그인에 실패했습니다.');
      });
  }

  function initLogin() {
    if (state.loginReady) return;
    if (!configured()) {
      el('config-warning').classList.remove('hidden');
      setLoginError('config.js 의 GOOGLE_CLIENT_ID 와 RELAY_BASE_URL 을 채운 뒤 다시 열어 주세요.');
      return;
    }
    state.loginReady = true;
    waitForGsi(15000)
      .then(function () {
        window.google.accounts.id.initialize({
          client_id: CFG.GOOGLE_CLIENT_ID,
          callback: handleCredential,
          auto_select: false,
          cancel_on_tap_outside: true
        });
        var holder = el('google-button');
        holder.innerHTML = '';
        window.google.accounts.id.renderButton(holder, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          text: 'signin_with',
          logo_alignment: 'left',
          locale: 'ko',
          width: 280
        });
      })
      .catch(function () {
        setLoginError('구글 로그인 스크립트를 불러오지 못했습니다. 네트워크를 확인해 주세요.');
      });
  }

  function showLogin() {
    el('app-screen').classList.add('hidden');
    el('login-screen').classList.remove('hidden');
  }

  function showApp() {
    el('login-screen').classList.add('hidden');
    el('app-screen').classList.remove('hidden');
    el('user-email').textContent = state.email || '';
    switchTab(state.tab);
    restartPolling();
  }

  function logout(message) {
    state.token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    stopPolling();
    state.instructions = [];
    state.feed = [];
    if (message) setLoginError(message);
    showLogin();
    initLogin();
  }

  /* ---------------------------------------------------------------- 탭 */

  function switchTab(tab) {
    state.tab = tab === 'room' ? 'room' : 'commands';
    el('tab-commands-btn').classList.toggle('active', state.tab === 'commands');
    el('tab-room-btn').classList.toggle('active', state.tab === 'room');
    el('tab-commands-btn').setAttribute('aria-selected', String(state.tab === 'commands'));
    el('tab-room-btn').setAttribute('aria-selected', String(state.tab === 'room'));
    el('tab-commands').classList.toggle('active', state.tab === 'commands');
    el('tab-room').classList.toggle('active', state.tab === 'room');
    if (state.preview) return;
    if (state.tab === 'commands') {
      refreshCommands().catch(function () {});
    } else {
      refreshRoom().catch(function () {});
    }
    restartPolling();
  }

  function stopPolling() {
    if (state.timer) {
      window.clearInterval(state.timer);
      state.timer = null;
    }
  }

  function restartPolling() {
    stopPolling();
    if (state.preview) return;
    var interval = state.tab === 'commands' ? POLL_COMMANDS_MS : POLL_ROOM_MS;
    state.timer = window.setInterval(function () {
      if (document.hidden || !state.token) return;
      if (state.tab === 'commands') {
        refreshCommands().catch(function () {});
      } else {
        refreshRoom().catch(function () {});
      }
    }, interval);
  }

  /* ---------------------------------------------------- 탭 1: 비서실 지시 */

  function mergeItems(target, incoming) {
    incoming.forEach(function (item) {
      var found = null;
      for (var index = 0; index < target.length; index += 1) {
        if (target[index].id === item.id) {
          found = target[index];
          break;
        }
      }
      if (found) {
        Object.assign(found, item);
      } else {
        target.push(item);
      }
    });
  }

  function loadInstructionIds() {
    try {
      var parsed = JSON.parse(sessionStorage.getItem(INSTR_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      return [];
    }
  }

  function rememberInstruction(id) {
    var ids = loadInstructionIds();
    if (ids.indexOf(id) === -1) ids.push(id);
    if (ids.length > 30) ids = ids.slice(ids.length - 30);
    sessionStorage.setItem(INSTR_KEY, JSON.stringify(ids));
  }

  async function refreshCommands() {
    if (state.preview) return;
    var seen = {};
    var ids = [];
    state.instructions.concat(
      loadInstructionIds().map(function (id) {
        return { id: id };
      })
    ).forEach(function (item) {
      if (item.id && !seen[item.id]) {
        seen[item.id] = true;
        ids.push(item.id);
      }
    });
    if (!ids.length) {
      setStatus('command-status', '25초마다 답변을 확인합니다');
      return;
    }
    var data = await request('/api/muse-chat/replies', { method: 'POST', body: { ids: ids } });
    mergeItems(state.instructions, data.items || []);
    renderInstructions();
    var waiting = state.instructions.filter(function (item) {
      return item.status === 'pending';
    }).length;
    var stamp = formatTime(new Date().toISOString());
    setStatus(
      'command-status',
      waiting ? '답변 대기 ' + waiting + '건 · ' + stamp + ' 확인' : '모든 답변이 도착했습니다 · ' + stamp + ' 확인'
    );
  }

  function statusPill(item) {
    var span = document.createElement('span');
    if (item.status === 'pending') {
      span.className = 'status-pill pending';
      span.textContent = '답변 대기';
    } else if (item.acked) {
      span.className = 'status-pill acked';
      span.textContent = '확인함';
    } else {
      span.className = 'status-pill done';
      span.textContent = '답변 도착';
    }
    return span;
  }

  function maybeAck(item) {
    if (item.status !== 'done' || item.acked || item._acking) return;
    item._acking = true;
    request('/api/muse-chat/ack', { method: 'POST', body: { id: item.id } })
      .then(function () {
        item.acked = true;
        item._acking = false;
        renderInstructions();
      })
      .catch(function () {
        item._acking = false;
      });
  }

  function renderInstructions() {
    var list = el('instruction-list');
    var items = state.instructions.slice().sort(function (a, b) {
      return String(a.created_at) < String(b.created_at) ? -1 : 1;
    });
    list.innerHTML = '';
    el('command-empty').classList.toggle('hidden', items.length > 0);

    items.forEach(function (item) {
      var card = document.createElement('li');
      card.className = 'instruction';

      var head = document.createElement('div');
      head.className = 'instruction-head';
      var who = document.createElement('span');
      who.className = 'who-chip ' + (item.source === 'pickle' ? 'pickle' : 'muse');
      who.textContent = recipientLabel(item.source) + '에게';
      head.appendChild(who);
      head.appendChild(statusPill(item));
      var time = document.createElement('span');
      time.className = 'instruction-time';
      time.textContent = formatTime(item.created_at);
      head.appendChild(time);
      card.appendChild(head);

      var question = document.createElement('p');
      question.className = 'instruction-question';
      question.textContent = item.message;
      card.appendChild(question);

      if (item.status === 'done' && item.reply) {
        var reply = document.createElement('div');
        reply.className = 'instruction-reply ' + (item.source === 'pickle' ? 'pickle' : 'muse');
        var replyLabel = document.createElement('span');
        replyLabel.className = 'reply-label';
        replyLabel.textContent = recipientLabel(item.source) + ' · ' + formatTime(item.replied_at);
        var replyBody = document.createElement('p');
        replyBody.textContent = item.reply;
        reply.appendChild(replyLabel);
        reply.appendChild(replyBody);
        card.appendChild(reply);
        maybeAck(item);
      }

      list.appendChild(card);
    });
  }

  async function sendCommand() {
    if (state.busy) return;
    var input = el('command-input');
    var text = input.value.trim();
    if (!text) {
      toast('보낼 내용을 적어 주세요.');
      return;
    }
    if (state.preview) {
      toast('미리보기 모드입니다 — 실제로 전송되지 않습니다.');
      input.value = '';
      return;
    }
    state.busy = true;
    el('command-send').disabled = true;
    try {
      var data = await request('/api/muse-chat/send', {
        method: 'POST',
        body: { message: text, target: state.target, meeting_turns: 1 }
      });
      input.value = '';
      rememberInstruction(data.item.id);
      mergeItems(state.instructions, [data.item]);
      renderInstructions();
      setStatus('command-status', recipientLabel(data.item.source) + '의 답변을 기다립니다 · 25초마다 확인');
      window.setTimeout(function () {
        refreshCommands().catch(function () {});
      }, 4000);
    } catch (error) {
      toast(error.message || '전송에 실패했습니다.');
    } finally {
      state.busy = false;
      el('command-send').disabled = false;
    }
  }

  /* ------------------------------------------------- 탭 2: 에이전트 채팅방 */

  async function refreshRoom() {
    if (state.preview) return;
    var data = await request('/api/agent-chat/feed?limit=100');
    state.feed = data.items || [];
    renderRoom();
    updateRoomStatus();
  }

  function avatarNode(who) {
    var avatar = document.createElement('div');
    avatar.className = 'avatar ' + who;
    avatar.textContent = who === 'me' ? '나' : who === 'pickle' ? '🥒' : '🎼';
    return avatar;
  }

  function bubbleRow(who, text, meeting) {
    var row = document.createElement('div');
    row.className = 'bubble-row ' + (who === 'me' ? 'right' : 'left');

    var wrap = document.createElement('div');
    wrap.className = 'bubble-wrap';

    var name = document.createElement('div');
    name.className = 'bubble-name';
    name.textContent = whoLabel(who);
    if (meeting && meeting.turn) {
      var badge = document.createElement('span');
      badge.className = 'meeting-badge';
      badge.textContent = '회의 ' + meeting.turn + '/' + meeting.max;
      name.appendChild(badge);
    }

    var body = document.createElement('div');
    body.className = 'bubble ' + who;
    body.textContent = text;

    wrap.appendChild(name);
    wrap.appendChild(body);

    if (who === 'me') {
      row.appendChild(wrap);
      row.appendChild(avatarNode(who));
    } else {
      row.appendChild(avatarNode(who));
      row.appendChild(wrap);
    }
    return row;
  }

  function relayRow(item, meeting) {
    var row = document.createElement('div');
    row.className = 'relay-row';
    var badge = document.createElement('span');
    badge.className = 'relay-badge' + (item.status === 'done' ? ' done' : '');
    var suffix = item.status === 'done' ? '' : ' · ' + recipientLabel(item.source) + '에게 전달 중';
    badge.textContent = '🤝 회의 ' + meeting.turn + '/' + meeting.max + suffix;
    row.appendChild(badge);
    return row;
  }

  function waitingRow(item) {
    var row = document.createElement('div');
    row.className = 'waiting-row';
    row.textContent = recipientLabel(item.source) + ' 답변을 기다리는 중…';
    return row;
  }

  function renderRoom() {
    var container = el('bubbles');
    var items = state.feed.filter(function (item) {
      return !state.tidyBefore || String(item.created_at || '') > state.tidyBefore;
    });
    container.innerHTML = '';

    if (!items.length) {
      var empty = document.createElement('p');
      empty.className = 'empty room-empty';
      empty.textContent = '아직 대화가 없습니다. 아래에서 1회 질문이나 자동 회의를 시작해 보세요.';
      container.appendChild(empty);
      return;
    }

    items.forEach(function (item) {
      var meeting = parseMeeting(item.message);
      var isRelay = meeting && meeting.turn > 1;
      if (isRelay) {
        container.appendChild(relayRow(item, meeting));
      } else {
        container.appendChild(
          bubbleRow('me', meeting ? meeting.topic : item.message, meeting)
        );
      }

      if (item.status === 'done' && item.reply) {
        var who = item.source === 'pickle' ? 'pickle' : 'muse';
        container.appendChild(bubbleRow(who, item.reply, meeting));
      } else if (!isRelay) {
        container.appendChild(waitingRow(item));
      }
    });

    container.scrollTop = container.scrollHeight;
  }

  function updateRoomStatus() {
    var waiting = state.feed.filter(function (item) {
      return item.status === 'pending';
    });
    var stamp = formatTime(new Date().toISOString());
    if (!waiting.length) {
      setStatus('room-status', '28초마다 대화를 동기화합니다 · ' + stamp + ' 확인');
      return;
    }
    var last = waiting[waiting.length - 1];
    setStatus('room-status', '다음 답변을 기다려요 · ' + recipientLabel(last.source) + ' · ' + stamp);
  }

  async function sendRoom() {
    if (state.busy) return;
    var input = el('room-input');
    var text = input.value.trim();
    if (!text) {
      toast('보낼 내용을 적어 주세요.');
      return;
    }
    if (state.preview) {
      toast('미리보기 모드입니다 — 실제로 전송되지 않습니다.');
      input.value = '';
      return;
    }
    var meetingTurns = state.mode === 'meeting' ? state.turns : 1;
    var target = state.mode === 'meeting' ? 'muse' : state.target;
    state.busy = true;
    el('room-send').disabled = true;
    try {
      await request('/api/muse-chat/send', {
        method: 'POST',
        body: { message: text, target: target, meeting_turns: meetingTurns }
      });
      input.value = '';
      await refreshRoom();
      setStatus('room-status', '다음 답변을 기다려요 · ' + stamp2());
    } catch (error) {
      toast(error.message || '전송에 실패했습니다.');
    } finally {
      state.busy = false;
      el('room-send').disabled = false;
    }
  }

  function stamp2() {
    return formatTime(new Date().toISOString());
  }

  function tidyRoom() {
    if (!state.feed.length) return;
    var latest = '';
    state.feed.forEach(function (item) {
      var created = String(item.created_at || '');
      if (created > latest) latest = created;
    });
    if (!latest) return;
    state.tidyBefore = latest;
    sessionStorage.setItem(TIDY_KEY, latest);
    el('undo-btn').disabled = false;
    renderRoom();
    toast('지금까지의 대화를 접었습니다. (화면에서만)');
  }

  function undoTidy() {
    state.tidyBefore = '';
    sessionStorage.removeItem(TIDY_KEY);
    el('undo-btn').disabled = true;
    renderRoom();
    toast('접은 대화를 되돌렸습니다.');
  }

  /* ------------------------------------------------------------ 입력 UI */

  function applyStoredSettings() {
    Array.prototype.forEach.call(document.querySelectorAll('#target-select .seg-btn'), function (button) {
      button.classList.toggle('active', button.dataset.target === state.target);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#mode-select .seg-btn'), function (button) {
      button.classList.toggle('active', button.dataset.mode === state.mode);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#turns-row .pill'), function (button) {
      button.classList.toggle('active', Number(button.dataset.turns) === state.turns);
    });
    updateComposerLabels();
  }

  function updateComposerLabels() {
    var meeting = state.mode === 'meeting';
    el('turns-row').classList.toggle('hidden', !meeting);
    el('room-target').classList.toggle('hidden', meeting);
    el('room-target').textContent = '→ ' + recipientLabel(targetSource());
    el('command-input').placeholder =
      recipientLabel(targetSource()) + '에게 한 번 물어볼 내용을 적어 주세요';
    if (meeting) {
      el('room-input').placeholder = '자동 회의 주제를 적어 주세요 (' + state.turns + '턴)';
      el('room-hint').textContent =
        '🤝 ' + state.turns + '턴 자동 회의 · 뮤즈 → 피클 → 뮤즈 순서로 이어집니다.';
    } else {
      el('room-input').placeholder =
        recipientLabel(targetSource()) + '에게 한 번 물어볼 내용을 적어 주세요';
      el('room-hint').textContent = '💬 1회 질문은 한 번만 답하고 끝납니다.';
    }
  }

  function setTarget(target) {
    state.target = target === 'pickle' ? 'pickle' : 'muse';
    sessionStorage.setItem(TARGET_KEY, state.target);
    applyStoredSettings();
  }

  function setMode(mode) {
    state.mode = mode === 'meeting' ? 'meeting' : 'single';
    sessionStorage.setItem(MODE_KEY, state.mode);
    applyStoredSettings();
  }

  function setTurns(turns) {
    state.turns = [4, 6, 8].indexOf(Number(turns)) >= 0 ? Number(turns) : 4;
    sessionStorage.setItem(TURNS_KEY, String(state.turns));
    applyStoredSettings();
  }

  /* -------------------------------------------------------------- 이벤트 */

  function bindEvents() {
    el('tab-commands-btn').addEventListener('click', function () {
      switchTab('commands');
    });
    el('tab-room-btn').addEventListener('click', function () {
      switchTab('room');
    });

    Array.prototype.forEach.call(document.querySelectorAll('#target-select .seg-btn'), function (button) {
      button.addEventListener('click', function () {
        setTarget(button.dataset.target);
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('#mode-select .seg-btn'), function (button) {
      button.addEventListener('click', function () {
        setMode(button.dataset.mode);
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('#turns-row .pill'), function (button) {
      button.addEventListener('click', function () {
        setTurns(button.dataset.turns);
      });
    });

    el('room-target').addEventListener('click', function () {
      setTarget(state.target === 'pickle' ? 'muse' : 'pickle');
    });

    el('command-send').addEventListener('click', sendCommand);
    el('room-send').addEventListener('click', sendRoom);
    el('tidy-btn').addEventListener('click', tidyRoom);
    el('undo-btn').addEventListener('click', undoTidy);
    el('logout-btn').addEventListener('click', function () {
      logout('');
      toast('로그아웃했습니다.');
    });

    el('command-input').addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        sendCommand();
      }
    });
    el('room-input').addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        sendRoom();
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      if (state.preview || !state.token) return;
      if (state.tab === 'commands') refreshCommands().catch(function () {});
      else refreshRoom().catch(function () {});
    });
  }

  /* -------------------------------------------------------------- 미리보기 */

  function previewItems() {
    var base = Date.now() - 1000 * 60 * 40;
    function stamp(offsetMinutes) {
      return new Date(base + offsetMinutes * 60000).toISOString();
    }
    return [
      {
        id: 'demo1',
        message: '이번 주 인디스페이스 상영 라인업 한 장으로 정리해 줘',
        source: 'pickle',
        status: 'done',
        reply: '이번 주는 <공무도하> 재개봉과 독립영화 신작 3편이 걸려 있어요. 시간표는 극장 공지 기준으로 정리하면 화·목 19:00, 주말 14:00/17:00입니다.',
        created_at: stamp(0),
        replied_at: stamp(2),
        acked: true,
        meeting_id: null,
        topic: null,
        turn_index: 0,
        max_turns: 1,
        turns_left: 0
      },
      {
        id: 'demo2',
        message: '[자동 회의의 1/4] 2027 사업계획 초안 방향',
        source: 'agent-room',
        status: 'done',
        reply: '먼저 올해 관객 데이터를 축으로 세 개의 축(상영·교육·네트워크)을 세우고, 각 축에 예산 규모를 붙이는 초안이 좋겠습니다.',
        created_at: stamp(10),
        replied_at: stamp(13),
        acked: true,
        meeting_id: 'meeting-demo',
        topic: '2027 사업계획 초안 방향',
        turn_index: 1,
        max_turns: 4,
        turns_left: 3
      },
      {
        id: 'demo3',
        message:
          '[자동 회의의 2/4] 2027 사업계획 초안 방향\n\n직전 답변:\n먼저 올해 관객 데이터를 축으로 세 개의 축(상영·교육·네트워크)을 세우고, 각 축에 예산 규모를 붙이는 초안이 좋겠습니다.',
        source: 'pickle',
        status: 'done',
        reply: '세 축은 좋습니다. 다만 교육 쪽은 강사료·교재비를 따로 잡아야 아르코 정산 때 문제가 없습니다. 작년 정산 기준으로 항목을 나눠 두겠습니다.',
        created_at: stamp(14),
        replied_at: stamp(17),
        acked: true,
        meeting_id: 'meeting-demo',
        topic: '2027 사업계획 초안 방향',
        turn_index: 2,
        max_turns: 4,
        turns_left: 2
      },
      {
        id: 'demo4',
        message:
          '[자동 회의의 3/4] 2027 사업계획 초안 방향\n\n직전 답변:\n세 축은 좋습니다. 다만 교육 쪽은 강사료·교재비를 따로 잡아야 아르코 정산 때 문제가 없습니다. 작년 정산 기준으로 항목을 나눠 두겠습니다.',
        source: 'agent-room',
        status: 'pending',
        reply: null,
        created_at: stamp(18),
        replied_at: null,
        acked: false,
        meeting_id: 'meeting-demo',
        topic: '2027 사업계획 초안 방향',
        turn_index: 3,
        max_turns: 4,
        turns_left: 1
      }
    ];
  }

  function startPreview() {
    state.email = 'preview@local';
    el('config-warning').classList.remove('hidden');
    el('config-warning').textContent = '미리보기 모드입니다 — 실제로 전송되지 않고 예시 대화만 보입니다.';
    state.feed = previewItems();
    state.instructions = [state.feed[0], state.feed[1]];
    showApp();
    renderInstructions();
    renderRoom();
    updateRoomStatus();
    setStatus('command-status', '미리보기 · 25초마다 답변을 확인합니다');
  }

  /* ----------------------------------------------------------------- 시작 */

  function boot() {
    bindEvents();
    applyStoredSettings();

    if (state.preview) {
      startPreview();
      return;
    }

    if (!configured()) {
      el('config-warning').classList.remove('hidden');
    }

    if (state.token) {
      request('/api/auth/me')
        .then(function (me) {
          if (me && me.email) {
            state.email = me.email;
            sessionStorage.setItem(EMAIL_KEY, state.email);
          }
          showApp();
        })
        .catch(function () {
          showLogin();
          initLogin();
        });
    } else {
      showLogin();
      initLogin();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
