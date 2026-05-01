/**
 * ═══════════════════════════════════════════════════════════════
 * LevelUp Engine — script.js
 * Full offline-first gamified productivity dashboard
 * Storage: IndexedDB with localStorage fallback
 * ═══════════════════════════════════════════════════════════════
 */

'use strict';

/* ─────────────────────────────────────────────────────────────
   CONSTANTS & CONFIGURATION
───────────────────────────────────────────────────────────── */
const CONFIG = {
  XP_PER_LEVEL: 200,
  POMODORO_WORK: 25 * 60,
  POMODORO_BREAK: 5 * 60,
  POMODORO_LONG_BREAK: 15 * 60,

  RANKS: [
    { level: 1,  name: 'E-Rank Hunter',      avatar: '⚡' },
    { level: 3,  name: 'D-Rank Hunter',      avatar: '🗡' },
    { level: 5,  name: 'C-Rank Hunter',      avatar: '🔱' },
    { level: 8,  name: 'B-Rank Hunter',      avatar: '💠' },
    { level: 12, name: 'A-Rank Hunter',      avatar: '🌀' },
    { level: 18, name: 'S-Rank Hunter',      avatar: '⚔' },
    { level: 25, name: 'National Hunter',    avatar: '👑' },
    { level: 35, name: 'Shadow Monarch',     avatar: '🌑' },
  ],

  MOOD_EMOJIS: ['', '😤', '😐', '😊', '😄', '🔥'],
};

/* Non-negotiable quests — always present */
const NON_NEG_QUESTS = [
  { id: 'webdev',    name: 'Web Development', target: 2 * 3600, xp: 50, category: 'non-neg' },
  { id: 'aiml',      name: 'AI / ML Study',   target: 2 * 3600, xp: 50, category: 'non-neg' },
  { id: 'video',     name: 'Video Editing',   target: 2 * 3600, xp: 50, category: 'non-neg' },
];

/* Rotating boss fights — one per day, cycles automatically */
const BOSS_QUESTS = [
  { id: 'boss_startup',   name: 'Startup Strategy', desc: '2 hrs deep work on your startup',  target: 2 * 3600, xp: 70 },
  { id: 'boss_youtube',   name: 'YouTube Creation',  desc: '2 hrs on YouTube content pipeline', target: 2 * 3600, xp: 70 },
  { id: 'boss_instagram', name: 'Instagram Grind',   desc: '2 hrs crafting Instagram content',  target: 2 * 3600, xp: 70 },
];

/* Side quests */
const SIDE_QUESTS = [
  { id: 'exercise',  name: 'Exercise',       target: 1 * 3600, xp: 20, category: 'side' },
  { id: 'learning',  name: 'Light Learning', target: 1 * 3600, xp: 20, category: 'side' },
];

/* ─────────────────────────────────────────────────────────────
   STATE
───────────────────────────────────────────────────────────── */
let STATE = {
  /* Player */
  totalXP:       0,
  level:         1,
  streak:        0,
  bestStreak:    0,
  lastActiveDate: null,   // ISO date string YYYY-MM-DD

  /* Today's quest progress — keyed by quest id */
  questProgress: {},      // { questId: { elapsed: seconds, completed: bool } }

  /* History — array of daily snapshots { date, xpEarned, completed: [ids] } */
  history: [],

  /* Reflections */
  reflections: [],

  /* Content items */
  contentItems: [],

  /* Analytics */
  totalTasksCompleted: 0,
};

/* Runtime-only (not persisted) */
let RUNTIME = {
  activeTimers: {},   // { questId: intervalId }
  pomodoroTimer: null,
  pomodoroPhase: 'work',  // 'work' | 'break' | 'long_break'
  pomodoroRemaining: CONFIG.POMODORO_WORK,
  pomodoroSessions: 0,
  pomodoroRunning: false,
  selectedMood: 0,
  activeContentType: 'youtube',
  todaysBossIdx: 0,
};

/* ─────────────────────────────────────────────────────────────
   INDEXEDDB STORAGE
───────────────────────────────────────────────────────────── */
const DB_NAME    = 'LevelUpEngine';
const DB_VERSION = 1;
let db = null;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = e => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains('state')) {
        d.createObjectStore('state', { keyPath: 'key' });
      }
    };
    req.onsuccess = e => { db = e.target.result; resolve(db); };
    req.onerror   = () => { console.warn('IndexedDB failed, using localStorage'); resolve(null); };
  });
}

function dbSave(key, value) {
  if (db) {
    const tx = db.transaction('state', 'readwrite');
    tx.objectStore('state').put({ key, value });
  } else {
    try { localStorage.setItem('lue_' + key, JSON.stringify(value)); } catch(e){}
  }
}

function dbLoad(key) {
  return new Promise(resolve => {
    if (db) {
      const tx  = db.transaction('state', 'readonly');
      const req = tx.objectStore('state').get(key);
      req.onsuccess = e => resolve(e.target.result ? e.target.result.value : null);
      req.onerror   = () => resolve(null);
    } else {
      try {
        const v = localStorage.getItem('lue_' + key);
        resolve(v ? JSON.parse(v) : null);
      } catch(e) { resolve(null); }
    }
  });
}

async function saveState() {
  dbSave('state', STATE);
}

async function loadState() {
  const saved = await dbLoad('state');
  if (saved) {
    STATE = { ...STATE, ...saved };
  }
}

/* ─────────────────────────────────────────────────────────────
   DATE HELPERS
───────────────────────────────────────────────────────────── */
function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function formatDate(isoStr) {
  const d = new Date(isoStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' });
}

/* Returns the day-of-year index (0-based) to rotate boss fights */
function dayOfYear() {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 0);
  return Math.floor((now - start) / (1000 * 60 * 60 * 24));
}

function getTodaysBoss() {
  const idx = dayOfYear() % BOSS_QUESTS.length;
  return { ...BOSS_QUESTS[idx], category: 'boss', id: BOSS_QUESTS[idx].id + '_' + todayStr() };
}

/* ─────────────────────────────────────────────────────────────
   STREAK LOGIC
───────────────────────────────────────────────────────────── */
function checkAndUpdateStreak() {
  const today = todayStr();
  if (STATE.lastActiveDate === today) return; // Already checked today

  if (STATE.lastActiveDate) {
    const last = new Date(STATE.lastActiveDate + 'T00:00:00');
    const diff = Math.round((new Date(today + 'T00:00:00') - last) / (1000 * 60 * 60 * 24));
    if (diff === 1) {
      // Consecutive day — streak continues (but only increment when all non-negs done)
    } else if (diff > 1) {
      // Missed days — reset streak
      STATE.streak = 0;
    }
  }
  STATE.lastActiveDate = today;
  saveState();
}

function tryIncrementStreak() {
  // Called when all non-negotiables completed
  const today = todayStr();
  if (!STATE.questProgress.__streakGivenToday) {
    STATE.streak += 1;
    if (STATE.streak > STATE.bestStreak) STATE.bestStreak = STATE.streak;
    STATE.questProgress.__streakGivenToday = true;
    saveState();
    showToast('🔥 Streak Extended! Day ' + STATE.streak, 'xp');
  }
}

/* ─────────────────────────────────────────────────────────────
   XP & LEVEL SYSTEM
───────────────────────────────────────────────────────────── */
function awardXP(amount, label) {
  const prevLevel = STATE.level;
  STATE.totalXP += amount;

  // Calculate level from total XP
  STATE.level = Math.floor(STATE.totalXP / CONFIG.XP_PER_LEVEL) + 1;

  saveState();
  renderXPBar();
  renderDashboard();

  showToast(`+${amount} XP — ${label}`, 'xp');

  if (STATE.level > prevLevel) {
    triggerLevelUp(STATE.level);
  }
}

function getCurrentXP() {
  return STATE.totalXP % CONFIG.XP_PER_LEVEL;
}

function getNextLevelXP() {
  return CONFIG.XP_PER_LEVEL;
}

function getRankInfo() {
  const ranks = CONFIG.RANKS;
  let rank = ranks[0];
  for (const r of ranks) {
    if (STATE.level >= r.level) rank = r;
    else break;
  }
  return rank;
}

function triggerLevelUp(newLevel) {
  const rank = getRankInfo();
  document.getElementById('newLevelDisplay').textContent = 'Level ' + newLevel;
  document.getElementById('newRankDisplay').textContent  = rank.name;
  document.getElementById('playerAvatar').textContent    = rank.avatar;
  document.getElementById('levelUpModal').classList.add('active');
}

/* ─────────────────────────────────────────────────────────────
   QUEST PROGRESS
───────────────────────────────────────────────────────────── */
function getQuestProgress(questId) {
  const today = todayStr();
  const key   = questId + '_' + today;
  if (!STATE.questProgress[key]) {
    STATE.questProgress[key] = { elapsed: 0, completed: false };
  }
  return STATE.questProgress[key];
}

function markQuestComplete(questId, xp) {
  const p = getQuestProgress(questId);
  if (p.completed) return;

  p.completed = true;
  STATE.totalTasksCompleted += 1;
  saveState();

  awardXP(xp, questId.replace(/_\d{4}-\d{2}-\d{2}$/, ''));

  // Check if all non-negs are done
  const allNonNegDone = NON_NEG_QUESTS.every(q => getQuestProgress(q.id).completed);
  if (allNonNegDone) tryIncrementStreak();

  renderDashboard();
  renderQuestOverview();
  renderAnalyticsStats();
}

function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/* ─────────────────────────────────────────────────────────────
   RENDER: XP BAR
───────────────────────────────────────────────────────────── */
function renderXPBar() {
  const cur  = getCurrentXP();
  const next = getNextLevelXP();
  const pct  = Math.min((cur / next) * 100, 100);
  const rank = getRankInfo();

  document.getElementById('playerLevel').textContent   = STATE.level;
  document.getElementById('currentXP').textContent     = cur;
  document.getElementById('nextLevelXP').textContent   = next;
  document.getElementById('totalXPEarned').textContent = STATE.totalXP;
  document.getElementById('xpBarFill').style.width     = pct + '%';
  document.getElementById('playerRank').textContent    = rank.name;
  document.getElementById('sidebarPlayerName').textContent = rank.avatar + ' Hunter';
  document.getElementById('sidebarRank').textContent   = rank.name;
  document.getElementById('playerAvatar').textContent  = rank.avatar;
}

/* ─────────────────────────────────────────────────────────────
   RENDER: DASHBOARD
───────────────────────────────────────────────────────────── */
function renderDashboard() {
  // Greeting
  const hour = new Date().getHours();
  let greeting = 'Good Morning, Hunter';
  if (hour >= 12 && hour < 17) greeting = 'Afternoon Grind, Hunter';
  else if (hour >= 17 && hour < 21) greeting = 'Evening Session, Hunter';
  else if (hour >= 21) greeting = 'Late Night Hustle, Hunter';
  document.getElementById('dynamicGreeting').textContent = greeting;

  // Streak
  document.getElementById('streakCount').textContent = STATE.streak;

  // Daily progress (all quests)
  const allQuests = [...NON_NEG_QUESTS, getTodaysBoss(), ...SIDE_QUESTS];
  const completed = allQuests.filter(q => getQuestProgress(q.id).completed).length;
  const pct       = Math.round((completed / allQuests.length) * 100);

  document.getElementById('dailyProgressPct').textContent = pct + '%';
  document.getElementById('dailyProgressRing').style.setProperty('--pct', pct);

  // Boss preview
  const boss = getTodaysBoss();
  const bossProg = getQuestProgress(boss.id);
  document.getElementById('dashBossName').textContent = boss.name;
  document.getElementById('dashBossDesc').textContent = boss.desc || '2 hrs rotating challenge';

  const statusEl = document.getElementById('dashBossStatus');
  if (bossProg.completed) {
    statusEl.innerHTML = '<span class="status-dot complete"></span> Defeated!';
  } else if (RUNTIME.activeTimers[boss.id]) {
    statusEl.innerHTML = '<span class="status-dot active"></span> Active';
  } else {
    statusEl.innerHTML = '<span class="status-dot incomplete"></span> Pending';
  }

  renderQuestOverview();
  renderRecentReflections();
}

/* ─────────────────────────────────────────────────────────────
   RENDER: QUEST OVERVIEW (Dashboard mini-cards)
───────────────────────────────────────────────────────────── */
function renderQuestOverview() {
  const container = document.getElementById('questOverviewGrid');
  const boss = getTodaysBoss();
  const allQuests = [
    ...NON_NEG_QUESTS.map(q => ({...q, typeName: 'Core'})),
    {...boss, typeName: 'Boss', xp: 70},
    ...SIDE_QUESTS.map(q => ({...q, typeName: 'Side'})),
  ];

  container.innerHTML = allQuests.map(q => {
    const p = getQuestProgress(q.id);
    const elapsed = p.elapsed || 0;
    const targetFmt = formatTime(q.target);
    const elapsedFmt = formatTime(elapsed);
    const isRunning = !!RUNTIME.activeTimers[q.id];
    return `
      <div class="overview-card ${p.completed ? 'completed' : ''}">
        <div class="overview-quest-name">${q.name}</div>
        <div class="overview-xp">+${q.xp} XP • ${q.typeName}</div>
        <div class="overview-status">
          <span class="status-dot ${p.completed ? 'complete' : isRunning ? 'active' : 'incomplete'}"></span>
          ${p.completed ? 'Complete ✓' : isRunning ? 'Running...' : elapsedFmt + ' / ' + targetFmt}
        </div>
      </div>`;
  }).join('');
}

/* ─────────────────────────────────────────────────────────────
   RENDER: QUEST BOARD
───────────────────────────────────────────────────────────── */
function renderQuestBoard() {
  renderQuestGroup(NON_NEG_QUESTS, 'nonNegotiableQuests', false);

  const boss = getTodaysBoss();
  renderQuestGroup([boss], 'bossQuest', true);

  renderQuestGroup(SIDE_QUESTS, 'sideQuests', false);

  populateFocusSelect();
}

function renderQuestGroup(quests, containerId, isBoss) {
  const container = document.getElementById(containerId);
  container.innerHTML = '';

  quests.forEach(quest => {
    const p      = getQuestProgress(quest.id);
    const card   = document.createElement('div');
    card.className = `quest-card ${p.completed ? 'completed' : ''} ${isBoss ? 'boss-card' : ''}`;
    card.dataset.questId = quest.id;

    const elapsed = p.elapsed || 0;
    const pctDone = Math.min((elapsed / quest.target) * 100, 100);
    const isRunning = !!RUNTIME.activeTimers[quest.id];

    card.innerHTML = `
      <div class="quest-card-header">
        <div>
          <div class="quest-name">${isBoss ? '⚡ ' : ''}${quest.name}</div>
          <div class="quest-target">Target: ${formatTime(quest.target)}${quest.desc ? ' — ' + quest.desc : ''}</div>
        </div>
        <div class="quest-xp-badge">+${quest.xp} XP</div>
      </div>

      <div class="quest-timer-display ${isRunning ? 'running' : ''}" id="timer_${quest.id}">
        ${formatTime(elapsed)}
      </div>

      <div class="quest-progress-wrap">
        <div class="quest-progress-label">
          <span>Progress</span>
          <span>${Math.round(pctDone)}%</span>
        </div>
        <div class="quest-progress-bar">
          <div class="quest-progress-fill" id="progress_${quest.id}" style="width:${pctDone}%"></div>
        </div>
      </div>

      <div class="quest-actions">
        <button class="btn-timer ${isRunning ? 'running' : ''}" id="timerBtn_${quest.id}"
          data-quest='${JSON.stringify({id: quest.id, xp: quest.xp, target: quest.target})}'
          ${p.completed ? 'disabled' : ''}>
          ${isRunning ? '⏸ Pause' : '▶ Start'}
        </button>
        <button class="btn-complete"
          data-quest='${JSON.stringify({id: quest.id, xp: quest.xp})}'
          ${p.completed ? 'disabled' : ''}>
          ${p.completed ? '✓ Done' : '✦ Complete'}
        </button>
      </div>`;

    container.appendChild(card);
  });

  // Attach timer events
  container.querySelectorAll('.btn-timer').forEach(btn => {
    btn.addEventListener('click', handleTimerToggle);
  });
  container.querySelectorAll('.btn-complete').forEach(btn => {
    btn.addEventListener('click', handleCompleteQuest);
  });
}

function handleTimerToggle(e) {
  const data  = JSON.parse(e.currentTarget.dataset.quest);
  const { id, target } = data;

  if (RUNTIME.activeTimers[id]) {
    // Pause
    clearInterval(RUNTIME.activeTimers[id]);
    delete RUNTIME.activeTimers[id];
    saveState();
    showToast('Timer paused', 'info');
  } else {
    // Start
    const p = getQuestProgress(id);
    if (p.completed) return;

    RUNTIME.activeTimers[id] = setInterval(() => {
      const prog = getQuestProgress(id);
      prog.elapsed = (prog.elapsed || 0) + 1;

      // Update timer display
      const timerEl = document.getElementById('timer_' + id);
      if (timerEl) timerEl.textContent = formatTime(prog.elapsed);

      // Update progress bar
      const pct = Math.min((prog.elapsed / target) * 100, 100);
      const barEl = document.getElementById('progress_' + id);
      if (barEl) {
        barEl.style.width = pct + '%';
        barEl.closest('.quest-card').querySelector('.quest-progress-label span:last-child').textContent = Math.round(pct) + '%';
      }

      // Auto-complete at target
      if (prog.elapsed >= target && !prog.completed) {
        clearInterval(RUNTIME.activeTimers[id]);
        delete RUNTIME.activeTimers[id];
        showToast(`⏱ ${id} target reached! Mark complete to claim XP.`, 'info');
        const completeBtn = document.querySelector(`[data-quest*='"id":"${id}"'].btn-complete`);
        if (completeBtn) completeBtn.classList.add('pulse-attention');
      }

      if (prog.elapsed % 60 === 0) saveState(); // Save every minute
      renderDashboard();
    }, 1000);
    showToast('▶ Timer started', 'info');
  }

  // Re-render the button state
  const btn = e.currentTarget;
  const running = !!RUNTIME.activeTimers[id];
  btn.textContent = running ? '⏸ Pause' : '▶ Start';
  btn.classList.toggle('running', running);

  const timerDisp = document.getElementById('timer_' + id);
  if (timerDisp) timerDisp.classList.toggle('running', running);

  renderQuestOverview();
}

function handleCompleteQuest(e) {
  const data = JSON.parse(e.currentTarget.dataset.quest);
  markQuestComplete(data.id, data.xp);

  // Stop any running timer for this quest
  if (RUNTIME.activeTimers[data.id]) {
    clearInterval(RUNTIME.activeTimers[data.id]);
    delete RUNTIME.activeTimers[data.id];
  }

  // Re-render quest board to refresh card state
  renderQuestBoard();
  renderDashboard();
}

/* ─────────────────────────────────────────────────────────────
   RENDER: REFLECTION
───────────────────────────────────────────────────────────── */
function renderReflectionDate() {
  const now = new Date();
  document.getElementById('reflectionDate').textContent =
    now.toLocaleDateString('en-US', { weekday:'long', year:'numeric', month:'long', day:'numeric' });
}

function renderReflectionHistory() {
  const list = document.getElementById('reflectionHistory');
  const reflections = [...STATE.reflections].reverse(); // Most recent first

  if (!reflections.length) {
    list.innerHTML = '<p class="empty-state">No entries yet. Begin your log.</p>';
    return;
  }

  list.innerHTML = reflections.map(r => `
    <div class="history-card">
      <div class="history-card-header">
        <span class="history-date">${formatDate(r.date)}</span>
        <span class="history-mood">${CONFIG.MOOD_EMOJIS[r.mood] || '—'}</span>
      </div>
      <div class="history-label">Completed</div>
      <div class="history-completed">${escapeHtml(r.completed || '—')}</div>
      <div class="history-label">Learned</div>
      <div class="history-learned">${escapeHtml(r.learned || '—')}</div>
    </div>`).join('');
}

function renderRecentReflections() {
  const container = document.getElementById('recentReflections');
  const recent    = [...STATE.reflections].reverse().slice(0, 3);

  if (!recent.length) {
    container.innerHTML = '<p class="empty-state">No reflections yet. Document your journey.</p>';
    return;
  }

  container.innerHTML = recent.map(r => `
    <div class="reflection-mini-card">
      <span class="reflection-mini-date">${formatDate(r.date)}</span>
      <div class="reflection-mini-text">${escapeHtml(r.completed || r.learned || '—')}</div>
      <span class="reflection-mini-mood">${CONFIG.MOOD_EMOJIS[r.mood] || ''}</span>
    </div>`).join('');
}

function saveReflection() {
  const completed = document.getElementById('reflectComplete').value.trim();
  const learned   = document.getElementById('reflectLearn').value.trim();
  const mood      = RUNTIME.selectedMood;

  if (!completed && !learned) {
    showToast('Please fill in at least one field.', 'info');
    return;
  }

  const entry = {
    id:        Date.now(),
    date:      todayStr(),
    completed,
    learned,
    mood,
  };

  // Replace today's entry if one exists
  const todayIdx = STATE.reflections.findIndex(r => r.date === todayStr());
  if (todayIdx >= 0) {
    STATE.reflections[todayIdx] = entry;
  } else {
    STATE.reflections.push(entry);
  }

  saveState();

  // Reset form
  document.getElementById('reflectComplete').value = '';
  document.getElementById('reflectLearn').value    = '';
  RUNTIME.selectedMood = 0;
  document.querySelectorAll('.mood-btn').forEach(b => b.classList.remove('selected'));

  const feedback = document.getElementById('saveFeedback');
  feedback.textContent = '✦ Reflection saved!';
  setTimeout(() => { feedback.textContent = ''; }, 3000);

  renderReflectionHistory();
  renderRecentReflections();
}

/* ─────────────────────────────────────────────────────────────
   RENDER: CONTENT TRACKER
───────────────────────────────────────────────────────────── */
function renderKanban() {
  const type  = RUNTIME.activeContentType;
  const items = STATE.contentItems.filter(i => i.type === type);
  const stages = ['idea', 'editing', 'posted'];

  stages.forEach(stage => {
    const col   = document.getElementById('col-' + stage);
    const group = items.filter(i => i.stage === stage);

    col.innerHTML = group.length === 0
      ? '<p class="empty-state" style="padding:1rem">Empty</p>'
      : group.map(item => `
          <div class="kanban-item" data-id="${item.id}">
            <div class="kanban-item-title">${escapeHtml(item.title)}</div>
            <div class="kanban-item-type">${item.type} • ${item.stage}</div>
            <div class="kanban-item-actions">
              ${stage !== 'idea'     ? `<button class="kanban-btn" onclick="moveContent(${item.id},'prev')">◀ Back</button>` : ''}
              ${stage !== 'posted'   ? `<button class="kanban-btn" onclick="moveContent(${item.id},'next')">Next ▶</button>` : ''}
              <button class="kanban-btn delete" onclick="deleteContent(${item.id})">✕ Del</button>
            </div>
          </div>`).join('');
  });
}

function addContent() {
  const title = document.getElementById('contentTitle').value.trim();
  if (!title) return;

  const item = {
    id:    Date.now(),
    type:  RUNTIME.activeContentType,
    title,
    stage: 'idea',
  };

  STATE.contentItems.push(item);
  saveState();
  document.getElementById('contentTitle').value = '';
  renderKanban();
  showToast('Content added: ' + title, 'info');
}

function moveContent(id, direction) {
  const stages = ['idea', 'editing', 'posted'];
  const item   = STATE.contentItems.find(i => i.id === id);
  if (!item) return;

  const idx = stages.indexOf(item.stage);
  if (direction === 'next' && idx < stages.length - 1) {
    item.stage = stages[idx + 1];
    if (item.stage === 'posted') showToast('🎉 Content posted!', 'success');
  } else if (direction === 'prev' && idx > 0) {
    item.stage = stages[idx - 1];
  }

  saveState();
  renderKanban();
}

function deleteContent(id) {
  STATE.contentItems = STATE.contentItems.filter(i => i.id !== id);
  saveState();
  renderKanban();
}

/* ─────────────────────────────────────────────────────────────
   RENDER: ANALYTICS
───────────────────────────────────────────────────────────── */
function renderAnalyticsStats() {
  document.getElementById('totalXPStat').textContent          = STATE.totalXP;
  document.getElementById('totalDaysStat').textContent        = STATE.history.length;
  document.getElementById('bestStreakStat').textContent       = STATE.bestStreak;
  document.getElementById('tasksCompletedStat').textContent   = STATE.totalTasksCompleted;
}

function renderWeeklyChart() {
  const barsContainer = document.getElementById('chartBars');
  const xlabels       = document.getElementById('chartXLabels');

  // Build last 7 days
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push(d.toISOString().slice(0, 10));
  }

  const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const allQuests = [...NON_NEG_QUESTS, ...SIDE_QUESTS].length + 1; // +1 boss

  // For each day, count completed quests
  const counts = days.map(dateStr => {
    const snap = STATE.history.find(h => h.date === dateStr);
    if (dateStr === todayStr()) {
      // Today — live count
      const todayBoss = getTodaysBoss();
      const allQ = [...NON_NEG_QUESTS, todayBoss, ...SIDE_QUESTS];
      return allQ.filter(q => getQuestProgress(q.id).completed).length;
    }
    return snap ? (snap.completed || []).length : 0;
  });

  const maxCount = Math.max(...counts, 1);

  barsContainer.innerHTML = counts.map((count, i) => {
    const heightPct = (count / allQuests) * 100;
    const d = new Date(days[i] + 'T00:00:00');
    return `
      <div class="chart-bar-wrap">
        <div class="chart-bar" style="height:${Math.max(heightPct, 2)}%">
          <span class="chart-bar-val">${count}</span>
        </div>
      </div>`;
  }).join('');

  xlabels.innerHTML = days.map(d => {
    const dayObj = new Date(d + 'T00:00:00');
    const name   = dayNames[dayObj.getDay()];
    const isToday = d === todayStr();
    return `<div class="chart-x-label" style="${isToday ? 'color:var(--accent-primary)' : ''}">${name}</div>`;
  }).join('');
}

function renderQuestCompletionStats() {
  const container = document.getElementById('questStatsList');
  const allQuests = [...NON_NEG_QUESTS, ...SIDE_QUESTS];
  const totalDays = Math.max(STATE.history.length, 1);

  container.innerHTML = allQuests.map(q => {
    const daysCompleted = STATE.history.filter(h => (h.completed || []).includes(q.id)).length;
    const pct = Math.round((daysCompleted / totalDays) * 100);
    return `
      <div class="quest-stat-row">
        <div class="quest-stat-name">${q.name}</div>
        <div class="quest-stat-bar-bg">
          <div class="quest-stat-bar-fill" style="width:${pct}%"></div>
        </div>
        <div class="quest-stat-pct">${pct}%</div>
      </div>`;
  }).join('');
}

/* ─────────────────────────────────────────────────────────────
   POMODORO / FOCUS MODE
───────────────────────────────────────────────────────────── */
function updatePomodoroDisplay() {
  const display     = document.getElementById('focusTimerDisplay');
  const phaseEl     = document.getElementById('focusPhase');
  const countEl     = document.getElementById('pomodoroCount');
  const nextEl      = document.getElementById('nextPhaseLabel');
  const ringEl      = document.getElementById('focusRingFill');

  display.textContent = formatTime(RUNTIME.pomodoroRemaining);
  countEl.textContent  = RUNTIME.pomodoroSessions;

  let totalTime;
  if (RUNTIME.pomodoroPhase === 'work') {
    phaseEl.textContent  = 'Work Phase';
    totalTime            = CONFIG.POMODORO_WORK;
    const breakType      = RUNTIME.pomodoroSessions > 0 && RUNTIME.pomodoroSessions % 4 === 3 ? 'Long Break (15 min)' : 'Break (5 min)';
    nextEl.textContent   = breakType;
  } else if (RUNTIME.pomodoroPhase === 'long_break') {
    phaseEl.textContent  = 'Long Break';
    totalTime            = CONFIG.POMODORO_LONG_BREAK;
    nextEl.textContent   = 'Work Phase';
  } else {
    phaseEl.textContent  = 'Short Break';
    totalTime            = CONFIG.POMODORO_BREAK;
    nextEl.textContent   = 'Work Phase';
  }

  // Ring progress
  const circumference = 2 * Math.PI * 88; // ~553
  const remaining     = RUNTIME.pomodoroRemaining / totalTime;
  ringEl.style.strokeDashoffset = circumference * (1 - remaining);

  const startBtn = document.getElementById('focusStartBtn');
  startBtn.textContent = RUNTIME.pomodoroRunning ? '⏸ Pause' : '▶ Start';
}

function startPomodoro() {
  if (RUNTIME.pomodoroRunning) {
    clearInterval(RUNTIME.pomodoroTimer);
    RUNTIME.pomodoroRunning = false;
    updatePomodoroDisplay();
    return;
  }

  RUNTIME.pomodoroRunning = true;
  RUNTIME.pomodoroTimer = setInterval(() => {
    RUNTIME.pomodoroRemaining--;

    if (RUNTIME.pomodoroRemaining <= 0) {
      clearInterval(RUNTIME.pomodoroTimer);
      RUNTIME.pomodoroRunning = false;

      if (RUNTIME.pomodoroPhase === 'work') {
        RUNTIME.pomodoroSessions++;
        const isLongBreak = RUNTIME.pomodoroSessions % 4 === 0;
        RUNTIME.pomodoroPhase     = isLongBreak ? 'long_break' : 'break';
        RUNTIME.pomodoroRemaining = isLongBreak ? CONFIG.POMODORO_LONG_BREAK : CONFIG.POMODORO_BREAK;
        showToast('🍅 Work session done! Take a break.', 'success');
        awardXP(10, 'Pomodoro completed');
      } else {
        RUNTIME.pomodoroPhase     = 'work';
        RUNTIME.pomodoroRemaining = CONFIG.POMODORO_WORK;
        showToast('⚡ Break over! Back to grinding.', 'info');
      }
    }

    updatePomodoroDisplay();
  }, 1000);

  updatePomodoroDisplay();
}

function resetPomodoro() {
  clearInterval(RUNTIME.pomodoroTimer);
  RUNTIME.pomodoroRunning   = false;
  RUNTIME.pomodoroPhase     = 'work';
  RUNTIME.pomodoroRemaining = CONFIG.POMODORO_WORK;
  RUNTIME.pomodoroSessions  = 0;
  updatePomodoroDisplay();
}

function populateFocusSelect() {
  const sel = document.getElementById('focusTaskSelect');
  const boss = getTodaysBoss();
  const all  = [...NON_NEG_QUESTS, boss, ...SIDE_QUESTS];
  sel.innerHTML = '<option value="">— Select a quest —</option>' +
    all.map(q => `<option value="${q.id}">${q.name}</option>`).join('');
}

/* ─────────────────────────────────────────────────────────────
   DAILY SNAPSHOT (called on load to archive yesterday)
───────────────────────────────────────────────────────────── */
function takeDailySnapshot() {
  const today    = todayStr();
  const boss     = getTodaysBoss();
  const allQ     = [...NON_NEG_QUESTS, boss, ...SIDE_QUESTS];
  const completed = allQ.filter(q => getQuestProgress(q.id).completed).map(q => q.id);

  // Update or create today's history entry
  const existingIdx = STATE.history.findIndex(h => h.date === today);
  const snap = { date: today, xpEarned: STATE.totalXP, completed };
  if (existingIdx >= 0) STATE.history[existingIdx] = snap;
  else STATE.history.push(snap);

  saveState();
}

/* ─────────────────────────────────────────────────────────────
   TOAST NOTIFICATIONS
───────────────────────────────────────────────────────────── */
function showToast(msg, type = 'info') {
  const container = document.getElementById('toastContainer');
  const icons = { success: '✅', xp: '⚡', info: '◈' };

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<span>${icons[type] || '◈'}</span>${msg}`;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(110%)';
    toast.style.transition = '0.3s ease';
    setTimeout(() => toast.remove(), 350);
  }, 3500);
}

/* ─────────────────────────────────────────────────────────────
   UTILITY
───────────────────────────────────────────────────────────── */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ─────────────────────────────────────────────────────────────
   NAVIGATION
───────────────────────────────────────────────────────────── */
function navigateTo(sectionId) {
  // Hide all sections
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));

  // Show target
  document.getElementById('section-' + sectionId).classList.add('active');
  document.querySelector(`[data-section="${sectionId}"]`).classList.add('active');

  // Section-specific rendering
  if (sectionId === 'quests')     { renderQuestBoard(); }
  if (sectionId === 'reflection') { renderReflectionDate(); renderReflectionHistory(); }
  if (sectionId === 'content')    { renderKanban(); }
  if (sectionId === 'analytics')  { renderAnalyticsStats(); renderWeeklyChart(); renderQuestCompletionStats(); }
  if (sectionId === 'focus')      { populateFocusSelect(); updatePomodoroDisplay(); }

  // Close sidebar on mobile
  if (window.innerWidth <= 900) {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('hamburger').classList.remove('open');
  }
}

/* ─────────────────────────────────────────────────────────────
   INIT
───────────────────────────────────────────────────────────── */
async function init() {
  await openDB();
  await loadState();

  checkAndUpdateStreak();
  takeDailySnapshot();

  // Navigation
  document.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', e => {
      e.preventDefault();
      navigateTo(link.dataset.section);
    });
  });

  // Hamburger menu
  const hamburger = document.getElementById('hamburger');
  hamburger.addEventListener('click', () => {
    hamburger.classList.toggle('open');
    document.getElementById('sidebar').classList.toggle('open');
  });

  // Reflection save
  document.getElementById('saveReflection').addEventListener('click', saveReflection);

  // Mood buttons
  document.querySelectorAll('.mood-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mood-btn').forEach(b => b.classList.remove('selected'));
      btn.classList.add('selected');
      RUNTIME.selectedMood = parseInt(btn.dataset.mood);
    });
  });

  // Content tracker tabs
  document.querySelectorAll('.content-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.content-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      RUNTIME.activeContentType = tab.dataset.type;
      renderKanban();
    });
  });

  // Add content
  document.getElementById('addContentBtn').addEventListener('click', addContent);
  document.getElementById('contentTitle').addEventListener('keydown', e => {
    if (e.key === 'Enter') addContent();
  });

  // Focus mode controls
  document.getElementById('focusStartBtn').addEventListener('click', startPomodoro);
  document.getElementById('focusResetBtn').addEventListener('click', resetPomodoro);

  // Level up modal close
  document.getElementById('closeLevelUp').addEventListener('click', () => {
    document.getElementById('levelUpModal').classList.remove('active');
  });

  // Initial renders
  renderXPBar();
  renderDashboard();

  // Auto-save every 30 seconds
  setInterval(() => {
    takeDailySnapshot();
    saveState();
  }, 30000);

  console.log('%c⚡ LevelUp Engine initialized', 'color:#00d4ff;font-weight:bold;font-size:14px');
}

// Kick off
document.addEventListener('DOMContentLoaded', init);

// Expose to inline onclick handlers (kanban)
window.moveContent   = moveContent;
window.deleteContent = deleteContent;