/* GoGoSpot 控制台前端：状态存在内存，改动 debounce 后整份 PUT 给后端落盘。 */

'use strict';

const $ = (id) => document.getElementById(id);

const el = {
  todayLabel:   $('todayLabel'),
  statDone:     $('statDone'),
  statTotal:    $('statTotal'),
  statPending:  $('statPending'),
  progressBar:  $('progressBar'),
  progressPct:  $('progressPct'),
  taskInput:    $('taskInput'),
  btnAdd:       $('btnAdd'),
  estField:     $('estField'),
  estInput:     $('estInput'),
  estUnitBtn:   $('estUnitBtn'),
  typeField:    $('typeField'),
  typeBtn:      $('typeBtn'),
  typeLabel:    $('typeLabel'),
  typePop:      $('typePop'),
  advField:     $('advField'),
  advInput:     $('advInput'),
  dueField:     $('dueField'),
  dueBtn:       $('dueBtn'),
  dueLabel:     $('dueLabel'),
  duePop:       $('duePop'),
  dueMonth:     $('dueMonth'),
  dueGrid:      $('dueGrid'),
  duePrev:      $('duePrev'),
  dueNext:      $('dueNext'),
  dueHH:        $('dueHH'),
  dueMM:        $('dueMM'),
  dueClear:     $('dueClear'),
  tagInput:     $('tagInput'),
  viewGroup:    $('viewGroup'),
  searchInput:  $('searchInput'),
  btnClearSearch: $('btnClearSearch'),
  tagRow:       $('tagRow'),
  list:         $('list'),
  empty:        $('empty'),
  emptyTitle:   $('emptyTitle'),
  emptySub:     $('emptySub'),
  footerLeft:   $('footerLeft'),
  btnClearDone: $('btnClearDone'),
  saveState:    $('saveState'),
  saveText:     $('saveText'),
  themeSw:      $('themeSw'),
  btnData:      $('btnData'),
  swWidget:     $('swWidget'),
  widgetNote:   $('widgetNote'),
  linkField:    $('linkField'),
  linkInput:    $('linkInput'),
  btnAddLink:   $('btnAddLink'),
  btnPick:      $('btnPick'),
  pickPop:      $('pickPop'),
  linkChips:    $('linkChips'),
  btnStart:     $('btnStart'),
  swTopmost:    $('swTopmost'),
  swAutostart:  $('swAutostart'),
  sheetMask:    $('sheetMask'),
  btnCloseSheet:$('btnCloseSheet'),
  infoPath:     $('infoPath'),
  btnManualBackup: $('btnManualBackup'),
  btnExport:    $('btnExport'),
  btnImport:    $('btnImport'),
  fileInput:    $('fileInput'),
  backupList:   $('backupList'),
  backupCount:  $('backupCount'),
  toastWrap:    $('toastWrap'),
  composer:     $('composer'),
  composerMeta: $('composerMeta'),
  tagsField:    $('tagsField'),
  editMask:     $('editMask'),
  editTitle:    $('editTitle'),
  editFields:   $('editFields'),
  editChips:    $('editChips'),
  btnEditClose: $('btnEditClose'),
  btnEditCancel:$('btnEditCancel'),
  btnEditSave:  $('btnEditSave'),
  versionDesc:  $('versionDesc'),
  btnCheckUpdate: $('btnCheckUpdate'),
  updateMsg:    $('updateMsg'),
  updateMask:   $('updateMask'),
  updateText:   $('updateText'),
  btnUpdateClose: $('btnUpdateClose'),
  btnUpdateCancel: $('btnUpdateCancel'),
  btnUpdateGo:  $('btnUpdateGo'),
};

const state = {
  themeMode: 'system',      // light / system / dark
  systemLight: null,        // 后台读到的 AppsUseLightTheme，跟随系统时以它为准
  tasks: [],
  view: 'all',
  estimate: 60,             // 新建任务默认 1 小时；清空就是不设预估
  workload: null,           // 截止时刻 → 黄色线（毫秒），render 时重算
  baseTasks: [],            // 上次与服务端同步的副本，保存前做三方合并
  dueDate: '',
  dueTime: '23:59',
  query: '',
  tag: null,
  saveTimer: null,
  prevIds: null,
  loaded: false,
  loadError: false,          // 读不出任务文件时，禁止回写，避免原数据被空列表覆盖
  taskType: 'process',       // process 过程任务 / remind 提醒任务
  advance: 0,                // 提醒任务的提前提醒分钟数，红色线就是它
  links: [],                 // 正在编辑任务的关联材料
  repeat: '',                // 重复规则：'' / daily / weekly / biweekly / monthly
};

// 同一时刻只允许一份保存在途，避免较晚完成的旧请求覆盖新数据
const saveGate = { inflight: false, again: false };

/* ---------------------------------------------------------------- 工具 */

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 截止时间统一存成 "YYYY-MM-DDTHH:mm"（本地时间）。
// 老数据只有日期，按当天 23:59 补齐。
function normalizeDue(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + 'T23:59';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)) return s.slice(0, 16);
  return null;
}

function parseDue(due) {
  if (!due) return null;
  const dt = new Date(due);
  return isNaN(dt.getTime()) ? null : dt;
}

// 紧急分级，和悬浮清单 drawing_helpers.inc 同一套负载模型：按截止时刻聚成若干档，
// 三遍走 —— 建 map、升序求前缀和得黄线、倒序把更晚那一档的等级往回带。
// 第三遍是为了让等级沿截止时间单调：后面的活都红了，前面更早到期的不可能还是普通。
function buildWorkload() {
  const byDue = new Map();                 // 截止时刻 → { est: 有效预估和, red: 最长红线 }
  for (const t of state.tasks) {
    if (!t || t.done || !t.due) continue;
    const dt = parseDue(t.due);
    if (!dt) continue;
    let est = (Number(t.estimate) || 0) * 60000;
    if (est <= 0) est = 3600000;                 // 没填预估按 1 小时

    const red = Math.min(est + 30 * 60000, 12 * 3600000);  // 预估之外多给半小时缓冲
    const key = dt.getTime();
    let slot = byDue.get(key);
    if (!slot) { slot = { est: 0, red: 0, hasProcess: false }; byDue.set(key, slot); }
    // 提醒任务的红色线是「提前提醒」，与预估无关，不参与这一档的取大；
    // 它的预估照样计入前缀和，那段时间确实被占着
    if (t.TaskType !== 'remind') {
      slot.hasProcess = true;
      if (red > slot.red) slot.red = red;
    }

    if (est >= 24 * 3600000) est /= 2;           // 长任务认为已含休息
    slot.est += est;
  }

  const buckets = new Map();
  let cum = 0;
  for (const key of [...byDue.keys()].sort((a, b) => a - b)) {
    const slot = byDue.get(key);
    cum += slot.est;
    // 最低提前 16 小时：前一天 16:00 就能看到次日 08:00 到期的任务
    buckets.set(key, {
      line: Math.max(cum * (cum >= 12 * 3600000 ? 2 : 1), 16 * 3600000),
      red: slot.red,
      tier: 0,
      hasProcess: slot.hasProcess,
    });
  }
  state.workload = buckets;
  refreshTiers();
}

// 第三次遍历：从最晚截止的那档往回走，碰到的等级只会越来越高。
// 单独抽出来是因为它便宜（O(n)），每秒刷新进度时也要重跑，不然等级会停在上一帧。
function refreshTiers() {
  if (!state.workload) return;
  const keys = [...state.workload.keys()].sort((a, b) => a - b);
  const now = Date.now();
  let carry = 0;
  for (let i = keys.length - 1; i >= 0; --i) {
    const b = state.workload.get(keys[i]);
    // 只有提醒任务的档不定级：它的紧急度按「开始时刻减提前量」单独算，
    // 拿负载黄线去套它没有意义，还会把黄色传给更早的过程任务。
    // carry 不更新，更早的档照常继承更晚那一档的等级。
    if (!b.hasProcess) { b.tier = 0; continue; }
    const remain = keys[i] - now;
    let tier = 0;
    if (remain <= 0 || remain <= b.red) tier = 2;
    else if (remain <= b.line) tier = 1;
    if (carry > tier) tier = carry;
    b.tier = tier;
    carry = tier;
  }
}

function ensureWorkload() {
  if (!state.workload) buildWorkload();
}

function urgencyOf(t) {
  if (t.done) return 0;

  // 提醒任务只关心何时开始：没有黄色档，红色线就是「提前提醒」分钟数
  if (t.TaskType === 'remind') {
    const st = parseDue(t.Start);
    if (!st) return 0;
    const adv = (Number(t.Advance) || 0) * 60000;
    return (st.getTime() - Date.now() <= adv) ? 2 : 0;
  }

  if (!t.due) return 0;
  const dt = parseDue(t.due);
  if (!dt) return 0;
  ensureWorkload();
  const b = state.workload.get(dt.getTime());
  return b ? b.tier : 0;
}

// 小时数按半小时一档向下取整：3h50m 记作 3.5，3h20m 记作 3，不向上凑整
function halfHour(min) {
  const halves = Math.floor(min / 30);
  return halves % 2 ? (halves - 1) / 2 + '.5' : String(halves / 2);
}

// 提醒任务显示的是开始时刻：什么时候开始，比什么时候结束更值得看
function remindInfo(start) {
  const dt = parseDue(start);
  if (!dt) return null;

  const clock = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  const diff = dt.getTime() - Date.now();
  if (diff <= 0) return { text: `已开始 ${clock}`, cls: 'overdue' };

  // 提醒任务没有黄色档，这里的 cls 只用来标「已开始」，临开始也不染黄
  const min = Math.floor(diff / 60000);
  if (min < 60) return { text: `${min} 分钟后开始`, cls: '' };
  if (min < 720) return { text: `${halfHour(min)} 小时后开始`, cls: '' };
  if (min < 2880) return { text: `明天 ${clock} 开始`, cls: '' };
  return { text: `${Math.floor(min / 1440)} 天后开始`, cls: '' };
}

function dueInfo(due) {
  const dt = parseDue(due);
  if (!dt) return null;

  const diffMs = dt.getTime() - Date.now();
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  const clock = `${hh}:${mm}`;

  if (diffMs < 0) {
    const overMin = Math.floor(-diffMs / 60000);
    if (overMin < 60) return { text: `逾期 ${overMin} 分钟`, cls: 'overdue' };
    if (overMin < 1440) return { text: `逾期 ${halfHour(overMin)} 小时`, cls: 'overdue' };
    return { text: `逾期 ${Math.floor(overMin / 1440)} 天`, cls: 'overdue' };
  }

  const remainMin = Math.floor(diffMs / 60000);
  if (remainMin < 60) return { text: `还剩 ${remainMin} 分钟`, cls: 'soon' };
  if (remainMin < 720) return { text: `还剩 ${halfHour(remainMin)} 小时`, cls: 'soon' };

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(dt); day.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((day - today) / 86400000);

  if (dayDiff === 0) return { text: `今天 ${clock}`, cls: 'today' };
  if (dayDiff === 1) return { text: `明天 ${clock}`, cls: '' };
  if (dayDiff === 2) return { text: `后天 ${clock}`, cls: '' };
  if (dayDiff < 7) return { text: `${dayDiff} 天后 ${clock}`, cls: '' };
  return { text: `${dt.getMonth() + 1}月${dt.getDate()}日 ${clock}`, cls: '' };
}

function parseTags(raw) {
  return String(raw || '')
    .split(/[,，、\s]+/)
    .map((s) => s.trim().replace(/^#/, ''))
    .filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i)
    .slice(0, 6);
}

// 分钟数 → 天 / 小时 / 分。所有时长文案都走这里，避免各处各写一遍取整。
// 存储值精确到秒，构造时四舍五入到分钟；不足一分钟按 1 分，避免出现「0 分」。
class Duration {
  constructor(minutes) {
    const raw = Number(minutes) || 0;
    let total = Math.round(raw);
    if (raw > 0 && total < 1) total = 1;
    if (total < 0) total = 0;
    this.total = total;
    this.days = Math.floor(total / 1440);
    this.hours = Math.floor((total % 1440) / 60);
    this.minutes = total % 60;
  }

  get empty() { return this.total <= 0; }

  // unit 只影响「分」的写法：短文案用「分」，长文案用「分钟」
  text(unit = 'short') {
    if (this.empty) return '';
    const mUnit = unit === 'long' ? '分钟' : '分';
    const out = [];
    if (this.days) out.push(this.days + ' 天');
    if (this.hours) out.push(this.hours + ' 小时');
    if (this.minutes) out.push(this.minutes + ' ' + mUnit);
    return out.join(' ');
  }
}

function fmtDuration(min) {
  return new Duration(min).text();
}

// 提醒任务的提前量：0 表示到点，其余写清提前多久
function advanceLabel(min) {
  const d = new Duration(min);
  return d.empty ? '到点提醒' : `提前 ${d.text('long')}提醒`;
}

function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}

// 提醒任务没有独立的截止：开始 + 持续时间（没填按 1 小时）就是它的截止时刻，
// 其他任务按这个时刻给它预留时间。和悬浮清单、服务端同一套算法。
function dueOfRemind(start, estimate) {
  const dt = parseDue(start);
  if (!dt) return null;
  const est = Number(estimate) > 0 ? Number(estimate) : 60;
  const d = new Date(dt.getTime() + est * 60000);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}` +
         `T${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

function normalize(t) {
  const src = (t && typeof t === 'object' && !Array.isArray(t)) ? t : {};
  const remind = src.TaskType === 'remind';
  const estimate = Number.isFinite(Number(src.estimate)) && Number(src.estimate) > 0
    ? Math.min(Math.round(Number(src.estimate) * 60) / 60, EST_MAX)
    : 0;                        // 0 = 不设预估，只当提醒用；算紧急度时才按 1 小时算
  const start = remind ? (normalizeDue(src.Start) || '') : '';
  const due = remind ? dueOfRemind(start, estimate) : normalizeDue(src.due);
  return {
    id: src.id || uid(),
    title: String(src.title || '').slice(0, 500),
    done: !!src.done,
    estimate,
    due,
    tags: Array.isArray(src.tags) ? src.tags.filter((x) => typeof x === 'string').slice(0, 6) : [],
    links: Array.isArray(src.links)
      ? src.links.map(normalizeLink).filter(Boolean).slice(0, 8)
      : [],
    startedAt: Number.isFinite(Number(src.startedAt)) && Number(src.startedAt) > 0
      ? Number(src.startedAt)
      : 0,
    pinned: !!src.pinned,
    // 任务类型：缺字段按过程任务，和没有这两个标签的老数据一致
    TaskType: remind ? 'remind' : 'process',
    Start: start,
    Advance: remind && Number.isFinite(Number(src.Advance)) && Number(src.Advance) > 0
      ? Math.min(Math.round(Number(src.Advance)), 99999)
      : 0,
    // 无截止时间的重复任务无法生成下一期；导入数据也按同一规则清除重复设置
    repeat: due && REPEATS.some((r) => r.key === src.repeat) ? src.repeat : '',
    // 循环锚点必须原样带回去：控制台不认这个字段的话，任何一次保存都会让服务端重锚
    route_origin_date: typeof src.route_origin_date === 'string' ? src.route_origin_date : '',
    createdAt: src.createdAt || new Date().toISOString(),
    completedAt: src.completedAt || null,
  };
}

// 只有对象才算一条任务：历史数据或人工编辑的文件中可能包含数字；
// 将其作为任务渲染会生成空白行，造成任务缺失的误判
const isTaskObject = (t) => !!t && typeof t === 'object' && !Array.isArray(t);

// id 会直接进 data-* 属性。导入的文件可能带引号、尖括号，仅保留安全字符；
// 空的和重名的重新发一个，避免两条任务共用一个 id。
function sanitizeIds(list) {
  const used = new Set();
  for (const t of list) {
    let id = String(t.id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    if (!id || used.has(id)) id = uid();
    t.id = id;
    used.add(id);
  }
  return list;
}

const cloneTasks = (list) => list.map((t) => JSON.parse(JSON.stringify(t)));

// 单条任务的三方合并：本地没改过的字段取远端，改过的保留本地。
// 控制台只改标题时，不会把悬浮清单刚改的 due / pinned / startedAt 一起回滚。
function mergeTask(base, local, remote) {
  const out = { ...local };
  for (const key of Object.keys(remote)) {
    if (key === 'id') continue;
    if (JSON.stringify(local[key]) === JSON.stringify(base[key])) out[key] = remote[key];
  }
  return out;
}

// base / local / remote 都是 normalize 过的任务数组。
// 远端新增保留，本地新增保留，base 有而本地没有视为删除，两边都有则逐字段合并。
function mergeTasks(base, local, remote) {
  const baseMap = new Map(base.map((t) => [t.id, t]));
  const localMap = new Map(local.map((t) => [t.id, t]));
  const remoteMap = new Map(remote.map((t) => [t.id, t]));
  const out = [];
  for (const l of local) {
    const b = baseMap.get(l.id);
    const r = remoteMap.get(l.id);
    if (!b) { out.push(l); continue; }        // 控制台新增
    if (!r) continue;                          // 远端已删
    out.push(mergeTask(b, l, r));
  }
  for (const r of remote) {
    if (localMap.has(r.id) || baseMap.has(r.id)) continue;
    out.push(r);                               // 远端新增（悬浮清单加的）
  }
  return out;
}

/* ---------------------------------------------------------------- 存储 */

function setSaveState(kind, text) {
  el.saveState.classList.remove('is-saving', 'is-error');
  if (kind === 'saving') el.saveState.classList.add('is-saving');
  if (kind === 'error') el.saveState.classList.add('is-error');
  el.saveText.textContent = text;
}

function scheduleSave() {
  if (state.loadError) {          // 读取失败时禁止回写，避免覆盖原数据
    setSaveState('error', '读取失败，改动暂不保存');
    return;
  }
  setSaveState('saving', '保存中…');
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveNow, 420);
}

function currentPayload() {
  return {
    schema: 1,
    updatedAt: new Date().toISOString(),
    tasks: state.tasks,
  };
}

async function saveNow(retry) {
  clearTimeout(state.saveTimer);
  state.saveTimer = null;

  if (state.loadError) return;
  if (saveGate.inflight) { saveGate.again = true; return; }
  saveGate.inflight = true;
  saveGate.again = false;

  const attempt = retry || 0;
  try {
    // 先取服务端最新版本，做三方合并。控制台可能是几分钟前的快照，
    // 直接整份 PUT 会把悬浮清单这期间新增/推迟/置顶的改动覆盖掉。
    const latestRes = await fetch('/api/tasks', { cache: 'no-store' });
    if (!latestRes.ok) throw new Error('HTTP ' + latestRes.status);
    const latest = await latestRes.json();
    if (!latest || !Array.isArray(latest.tasks)) throw new Error('数据格式不对');
    const remote = latest.tasks.filter(isTaskObject).map(normalize);
    const merged = mergeTasks(state.baseTasks || [], state.tasks, remote);
    const before = JSON.stringify(state.tasks);
    state.tasks = merged;
    if (JSON.stringify(state.tasks) !== before) {
      const keepY = window.scrollY;
      render();
      window.scrollTo(0, keepY);
    }

    const res = await fetch('/api/tasks', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(currentPayload()),
    });
    if (!res.ok) {
      let msg = 'HTTP ' + res.status;
      try { const d = await res.json(); if (d && d.error) msg = d.error; } catch (e) { /* 保持默认 */ }
      throw new Error(msg);
    }
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    state.baseTasks = cloneTasks(state.tasks);
    setSaveState('ok', `已保存 ${hh}:${mm}:${ss}`);
  } catch (e) {
    saveGate.inflight = false;
    if (attempt < 2) {
      setSaveState('saving', '连接中断，正在重试…');
      state.saveTimer = setTimeout(() => saveNow(attempt + 1), 1800);
      return;
    }
    setSaveState('error', '保存失败：' + e.message);
    return;
  }

  saveGate.inflight = false;
  if (saveGate.again) saveNow();
}

async function loadTasks() {
  try {
    const res = await fetch('/api/tasks', { cache: 'no-store' });
    if (!res.ok) {
      let msg = 'HTTP ' + res.status;
      try { const d = await res.json(); if (d && d.error) msg = d.error; } catch (e) { /* 保持默认 */ }
      throw new Error(msg);
    }
    const data = await res.json();
    if (!data || !Array.isArray(data.tasks)) throw new Error('数据格式不对');
    state.tasks = sanitizeIds(data.tasks.filter(isTaskObject).map(normalize));
    state.baseTasks = cloneTasks(state.tasks);
    state.loadError = false;
    setSaveState('ok', '已同步');
  } catch (e) {
    // 保留内存里已有的列表，同时锁住保存：避免损坏文件被空列表覆盖
    state.loadError = true;
    setSaveState('error', '读取失败');
    toast('读取任务失败：' + e.message);
  }
  state.loaded = true;
}

// 控制台在后台时悬浮清单可能改了任务；切回来先静默同步一次。
// 有未保存改动、正在保存或编辑弹窗时不打断，等保存/关弹窗后再说。
let syncingFromServer = false;
async function syncFromServer() {
  if (syncingFromServer) return;
  if (!state.loaded || state.loadError) return;
  if (document.visibilityState === 'hidden') return;
  if (saveGate.inflight || state.saveTimer) return;
  if (editor.id) return;
  syncingFromServer = true;
  try {
    const keepY = window.scrollY;
    await loadTasks();
    if (!state.loadError) {
      render();
      window.scrollTo(0, keepY);
    }
  } finally {
    syncingFromServer = false;
  }
}
window.addEventListener('focus', syncFromServer);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') syncFromServer();
});

/* ---------------------------------------------------------------- 渲染 */

// 和悬浮清单共用一套排序：置顶最前，其次按紧急程度（红 → 黄 → 普通），
// 再按截止时间，无截止时间的垫底；完全相同的保持原来的先后（sort 是稳定的）。
// 紧急度用和圆点、窄条同一个 urgencyOf，列表第一行就是圆点最急的那条。
function byPinUrgencyDue(a, b) {
  // 进行中的任务最前，进度高的在上（不限时按 0 计）；其余按置顶 → 紧急度 → 截止时间。
  // 进行中压过置顶：那是此刻正在做的事，比任何静态优先级都该先看到。
  const ra = a.startedAt ? progressRatio(a) : -1;
  const rb = b.startedAt ? progressRatio(b) : -1;
  const aRun = ra >= 0;
  const bRun = rb >= 0;
  if (aRun !== bRun) return aRun ? -1 : 1;
  if (aRun && ra !== rb) return rb - ra;

  if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
  const ua = urgencyOf(a);
  const ub = urgencyOf(b);
  if (ua !== ub) return ub - ua;
  const da = parseDue(a.due);
  const db = parseDue(b.due);
  const ta = da ? da.getTime() : Infinity;
  const tb = db ? db.getTime() : Infinity;
  if (ta === tb) return 0;
  return ta - tb;
}

function visibleTasks() {
  let arr = state.tasks.slice();
  const today = todayStr();

  if (state.view === 'pending') arr = arr.filter((t) => !t.done);
  else if (state.view === 'done') arr = arr.filter((t) => t.done);
  else if (state.view === 'today') {
    const todayEnd = today + 'T23:59';
    arr = arr.filter((t) => !t.done && t.due && t.due <= todayEnd);
  }

  if (state.tag) arr = arr.filter((t) => t.tags.includes(state.tag));

  const q = state.query.trim().toLowerCase();
  if (q) {
    arr = arr.filter((t) =>
      t.title.toLowerCase().includes(q) ||
      t.tags.join(' ').toLowerCase().includes(q));
  }

  if (state.view === 'done') {
    arr.sort((a, b) => String(b.completedAt || '').localeCompare(String(a.completedAt || '')));
  } else {
    const pending = arr.filter((t) => !t.done).sort(byPinUrgencyDue);
    const done = arr.filter((t) => t.done)
      .sort((a, b) => String(b.completedAt || '').localeCompare(String(a.completedAt || '')));
    arr = pending.concat(done);
  }
  return arr;
}

// 正在进行：预计最晚开始 = 截止 - 预计用时；起始 = min(计时开始时刻, 最晚开始)
// 未填写预估时长的任务无法计算进度比例，界面以固定 60% 紫色填充表示运行状态
function hasEstimate(t) {
  return t.estimate > 0;
}

function progressRatio(t) {
  if (!t.startedAt || !hasEstimate(t)) return 0;
  const estMs = t.estimate * 60000;
  const dueMs = t.due ? new Date(t.due).getTime() : 0;
  const latest = dueMs ? dueMs - estMs : t.startedAt;
  const start = Math.min(t.startedAt, latest);
  return Math.max(0, Math.min(1, (Date.now() - start) / estMs));
}

const RING_C = 2 * Math.PI * 9;      // 半径 9 的周长

// 进行中：常显“停止”按钮；未进行：悬停时显示“正在进行”按钮
function startButton(t) {
  if (t.TaskType === 'remind') return '';   // 提醒任务不关心何时结束，没有计时这回事
  const urg = urgencyOf(t);
  const id = esc(t.id);
  if (t.startedAt) {
    const cls = urg === 2 ? 'is-red' : (urg === 1 ? 'is-yellow' : 'is-purple');
    return `<button class="task-go is-stop ${cls}" data-start="${id}" data-on="0"
                    title="停止进行" aria-label="停止进行">
        <svg viewBox="0 0 24 24" width="11" height="11"><rect x="6" y="6" width="12" height="12" rx="1.6" fill="currentColor"/></svg>
      </button>`;
  }
  const bcls = urg === 2 ? 'is-red' : (urg === 1 ? 'is-yellow' : 'is-purple');
  return `<button class="task-go ${bcls}" data-start="${id}" data-on="1"
                  title="正在进行" aria-label="正在进行">
      <svg viewBox="0 0 24 24" width="12" height="12"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>
    </button>`;
}

// 紧急程度对应的进度条 class，和悬浮清单的红 / 黄 / 紫三档对齐
function urgencyCls(t) {
  const u = urgencyOf(t);
  return u === 2 ? 'is-red' : (u === 1 ? 'is-yellow' : 'is-purple');
}

// 行顶那条直进度条。颜色按“用时占比”分档：<=60% 绿，<=80% 黄，再往上红。
// 未填写预估时长时固定填充 80%，颜色按紧急程度确定。
function progressBar(t) {
  if (!t.startedAt || t.TaskType === 'remind') return '';
  const id = esc(t.id);
  if (!hasEstimate(t)) {
    return `<div class="task-progress ${urgencyCls(t)}" data-bar="${id}">
      <i style="width:80%"></i>
    </div>`;
  }
  const r = progressRatio(t);
  const cls = r <= 0.35 ? 'is-green' : (r <= 0.7 ? 'is-yellow' : 'is-red');
  const pct = Math.round(r * 1000) / 10;
  return `<div class="task-progress ${cls}" data-bar="${id}">
      <i style="width:${pct}%"></i>
    </div>`;
}

// 重复规则：值存进任务里，标签用于展示
const REPEATS = [
  { key: '', label: '' },
  { key: 'daily', label: '每天' },
  { key: 'weekly', label: '每星期' },
  { key: 'biweekly', label: '每两星期' },
  { key: 'monthly', label: '每月' },
];

function repeatLabel(key) {
  const r = REPEATS.find((x) => x.key === key);
  return r ? r.label : '';
}

function taskHTML(t) {
  const remind = t.TaskType === 'remind';
  const di = remind ? remindInfo(t.Start) : dueInfo(t.due);
  const urg = urgencyOf(t);
  const urgCls = urg === 2 ? ' urgent' : (urg === 1 ? ' urgent-y' : '');
  const id = esc(t.id);
  const meta = [];
  if (remind) {
    // 持续时间只为别的任务预留时间；没填就按 1 小时算，但不必写出来
    meta.push(`<span class="m-rep">${esc(advanceLabel(t.Advance))}</span>`);
    if (t.estimate) meta.push(`<span class="m-est">持续 ${esc(fmtDuration(t.estimate))}</span>`);
  } else {
    meta.push(t.estimate
      ? `<span class="m-est">约 ${esc(fmtDuration(t.estimate))}</span>`
      : '<span class="m-est">不限时</span>');
  }
  if (di) meta.push(`<span class="m-due ${di.cls}">${esc(di.text)}</span>`);
  if (t.repeat) meta.push(`<span class="m-rep">${esc(repeatLabel(t.repeat))}</span>`);
  for (const tag of t.tags) meta.push(`<span class="m-tag">${esc(tag)}</span>`);

  const title = `<div class="task-title" data-title="${id}">${esc(t.title)}</div>`;

  // 挂了材料的任务，标题旁边给一个“关联材料”的小图标
  const linkBtn = (t.links && t.links.length)
    ? `<button class="task-start" data-open="${id}" title="从这里开始：${t.links.length} 项材料">
         <svg viewBox="0 0 24 24" width="14" height="14" fill="none">
           <path d="M10.6 13.4a3.3 3.3 0 004.7 0l2.5-2.5a3.3 3.3 0 00-4.7-4.7l-1.2 1.2"
                 stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
           <path d="M13.4 10.6a3.3 3.3 0 00-4.7 0l-2.5 2.5a3.3 3.3 0 004.7 4.7l1.2-1.2"
                 stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
         </svg>
       </button>`
    : '';

  return `
    <li class="task${t.done ? ' done' : ''}${urgCls}${t.startedAt ? ' is-running' : ''}" data-id="${id}">
      ${progressBar(t)}
      <button class="check" data-check="${id}" aria-label="标记完成">
        <svg viewBox="0 0 24 24"><path d="M4.5 12.5l5 5L19.5 7"/></svg>
      </button>
      <div class="task-body">
        <div class="task-head">${title}${linkBtn}</div>
        <div class="task-meta">${meta.join('')}</div>
      </div>
      <button class="task-pin${t.pinned ? ' is-on' : ''}" data-pin="${id}"
              aria-pressed="${t.pinned ? 'true' : 'false'}"
              aria-label="${t.pinned ? '取消置顶' : '置顶'}"
              title="${t.pinned ? '取消置顶' : '置顶'}">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
             stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">
          <path d="M5 4.5h14"/>
          <path d="M12 20V9.5"/>
          <path d="M7.8 13.2 12 9.5l4.2 3.7"/>
        </svg>
      </button>
      ${startButton(t)}
      <button class="task-rename" data-edit="${id}" aria-label="编辑任务" title="编辑任务">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none">
          <path d="M4 20h4L19 9a2.5 2.5 0 00-3.5-3.5L4.5 16.5 4 20z" stroke="currentColor"
                stroke-width="1.7" stroke-linejoin="round"/>
        </svg>
      </button>
      <button class="task-del" data-del="${id}" aria-label="删除">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none">
          <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        </svg>
      </button>
    </li>`;
}

// 重排动画：先记下每一行原来的纵向位置，重排后让它从旧位置滑到新位置。
// 勾选任务时，被勾的那条会滑到列表底部，下面的任务跟着补位。
function captureRows() {
  const m = new Map();
  el.list.querySelectorAll('.task').forEach((n) => {
    const id = n.dataset.id;
    if (id) m.set(id, n.getBoundingClientRect().top);
  });
  return m;
}

function playRowMove(before) {
  if (!before.size) return;
  el.list.querySelectorAll('.task').forEach((n) => {
    const id = n.dataset.id;
    if (!id || !before.has(id)) return;
    const dy = before.get(id) - n.getBoundingClientRect().top;
    if (Math.abs(dy) < 1) return;
    n.style.transition = 'none';
    n.style.transform = `translateY(${dy}px)`;
    void n.offsetHeight;              // 先完成起始布局计算，避免与后续过渡合并为同一帧
    n.style.transition = '';
    n.style.transform = '';
  });
}

function render() {
  buildWorkload();          // 任务列表变了，黄线跟着重算
  const all = state.tasks;
  const total = all.length;
  const done = all.filter((t) => t.done).length;
  const pending = total - done;
  const pct = total ? Math.round((done / total) * 100) : 0;

  el.statDone.textContent = done;
  el.statTotal.textContent = total;
  el.statPending.textContent = pending;
  el.progressBar.style.setProperty('--p', pct + '%');
  el.progressPct.textContent = pct + '%';

  const items = visibleTasks();
  const ids = new Set(items.map((t) => t.id));

  // 行数一多，captureRows 的 getBoundingClientRect 会强制整页重排，
  // 5000 条时该项耗时接近一秒；超过该量级不播放重排动画。
  const beforeRows = items.length > 300 ? new Map() : captureRows();
  el.list.innerHTML = items.map((t) => {
    let html = taskHTML(t);
    if (state.prevIds && !state.prevIds.has(t.id)) {
      html = html.replace('class="task', 'class="task animate');
    }
    return html;
  }).join('');
  playRowMove(beforeRows);

  state.prevIds = ids;

  // 空状态
  if (items.length === 0) {
    el.empty.hidden = false;
    const msg = emptyMessage();
    el.emptyTitle.textContent = msg.title;
    el.emptySub.textContent = msg.sub;
  } else {
    el.empty.hidden = true;
  }

  // 标签行
  const counts = new Map();
  for (const t of all) for (const g of t.tags) counts.set(g, (counts.get(g) || 0) + 1);
  const tags = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  el.tagRow.innerHTML = tags.map(([g]) =>
    `<button class="tag-chip${state.tag === g ? ' is-on' : ''}" data-tag="${esc(g)}">${esc(g)}</button>`
  ).join('');

  // 底栏
  // 不设预估的任务按 1 小时计入总负载，和紧急度用同一套兜底
  const loadMin = all.filter((t) => !t.done).reduce((s, t) => s + (t.estimate || 60), 0);
  const loadText = loadMin ? `（预计 ${fmtDuration(loadMin)}）` : '';
  el.footerLeft.textContent = total === 0
    ? '共 0 项'
    : `共 ${total} 项 · ${pending} 项待办${loadText}${done ? ` · ${done} 项已完成` : ''}`;
  el.btnClearDone.disabled = done === 0;

}

function emptyMessage() {
  if (state.loadError) {
    return { title: '任务文件读取失败', sub: '改动不会写回磁盘。可在设置中从历史备份恢复' };
  }
  if (state.query.trim()) return { title: '无匹配任务', sub: '调整搜索关键词或清空搜索框' };
  if (state.tag) return { title: `标签 ${state.tag} 下暂无任务`, sub: '选择标签以取消筛选' };
  if (state.view === 'done') return { title: '暂无已完成任务', sub: '已完成任务将在此显示' };
  if (state.view === 'today') return { title: '今日无到期任务', sub: '设置任务截止时间后将在此显示' };
  if (state.view === 'pending') return { title: '暂无待办任务', sub: '所有任务均已完成' };
  return { title: '暂无任务', sub: '输入任务标题，按 Enter 添加' };
}

/* ---------------------------------------------------------------- 操作 */

// 预估时长：一个数字加一个单位（日 / 时 / 分），滚轮或点击换单位。
// 换单位只改乘数，数字原样保留：打 2 再点「时」就是 2 时，回填的 1.5 日点一下也还是 1.5。
// 等效分钟数到提交时才算，输入过程中不做任何换算。
const EST_MAX = 99999;               // 分钟，约 69 天
const EST_UNITS = [
  { label: '日', min: 1440 },
  { label: '时', min: 60 },
  { label: '分', min: 1 },
];
let estUnit = 2;                     // 当前单位下标，默认“分”
let estRaw = '';                     // 编辑中的原始数字

// 单位换算保留四位小数，避免往返转换导致精度损失：90 分 = 0.0625 日
const trimNum = (n) => Math.round(n * 10000) / 10000;

function paintEst() {
  const typing = document.activeElement === el.estInput;
  el.estInput.value = typing
    ? estRaw
    : (state.estimate ? fmtDuration(state.estimate) : '');
  el.estUnitBtn.hidden = !typing;    // 单位只在编辑时露出来
  el.estUnitBtn.textContent = EST_UNITS[estUnit].label;
}

function setEstimate(minutes) {
  const n = Number(minutes) || 0;
  // 按秒存储，以保留 0.5 分钟（30 秒）等精度
  state.estimate = Math.min(Math.max(Math.round(n * 60) / 60, 0), EST_MAX);
  paintEst();
}

// 可整除时选用较大单位：2160 分 → 1.5 日，45 分 → 45 分
function beginEstEdit() {
  const v = state.estimate;
  estUnit = v && v % 1440 === 0 ? 0 : (v && v % 60 === 0 ? 1 : 2);
  estRaw = v ? String(trimNum(v / EST_UNITS[estUnit].min)) : '';
  paintEst();
  el.estInput.select();
}

// 换单位不动数字：乘数变了，等于用户重新指定这个数属于哪个单位
function shiftEstUnit(step) {
  estUnit = (estUnit + step + EST_UNITS.length) % EST_UNITS.length;
  paintEst();
}

// 按 Enter 提交后会触发失焦事件并产生第二次提交；将原始值更新为提交结果，
// 确保重复计算一致并保留输入值
function commitEstimate() {
  const n = parseFloat(estRaw);
  setEstimate(Number.isFinite(n) ? n * EST_UNITS[estUnit].min : 0);
  estRaw = state.estimate
    ? String(trimNum(state.estimate / EST_UNITS[estUnit].min))
    : '';
}

/* ---------------------------------------------------------------- 截止时间 */

const p2 = (n) => String(n).padStart(2, '0');

function ymd(d) {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// 与任务列表使用相同日期显示格式：今天 / 明天 / 后天 / N 天后 / 月日
function dueLabelText() {
  if (!state.dueDate) return state.taskType === 'remind' ? '开始时间' : '截止时间';

  const d = parseYmd(state.dueDate);
  const clock = state.dueTime || '23:59';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(d);
  day.setHours(0, 0, 0, 0);
  const diff = Math.round((day - today) / 86400000);

  if (diff === 0) return `今天 ${clock}`;
  if (diff === 1) return `明天 ${clock}`;
  if (diff === 2) return `后天 ${clock}`;
  if (diff > 2 && diff < 7) return `${diff} 天后 ${clock}`;

  const year = d.getFullYear() === today.getFullYear() ? '' : `${d.getFullYear()}年`;
  return `${year}${d.getMonth() + 1}月${d.getDate()}日 ${clock}`;
}

// 类型切换：提醒任务的时间栏说的是「开始」，并且多出「提前提醒」那一格
function syncTypeUI() {
  const remind = state.taskType === 'remind';
  if (el.typeLabel) el.typeLabel.textContent = remind ? '提醒' : '过程';
  if (el.typePop) {
    el.typePop.querySelectorAll('.type-item').forEach((b) => {
      b.classList.toggle('is-on', (b.dataset.type === 'remind') === remind);
    });
  }
  if (el.dueField) el.dueField.title = remind ? '开始时间，可留空' : '截止时间，可留空';
  if (el.advField) el.advField.hidden = !remind;
  if (el.advInput && remind) el.advInput.value = String(state.advance || 0);
  syncDue();
}

// 类型下拉的开合。原生 select 的弹层由系统绘制，深色主题下会露出白底蓝框
function openTypePop(open) {
  if (!el.typePop) return;
  el.typePop.hidden = !open;
  if (el.typeField) el.typeField.classList.toggle('is-open', open);
  if (el.typeBtn) el.typeBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function syncDue() {
  el.dueLabel.textContent = dueLabelText();
  el.dueBtn.classList.toggle('is-empty', !state.dueDate);
}

let dueView = { y: 0, m: 0 };        // 日历当前翻到哪个月

function renderDueGrid() {
  const { y, m } = dueView;
  el.dueMonth.textContent = `${y} 年 ${m + 1} 月`;

  const lead = (new Date(y, m, 1).getDay() + 6) % 7;   // 周一打头
  const todayIso = todayStr();

  let html = '';
  for (let i = 0; i < 42; ++i) {
    const d = new Date(y, m, 1 - lead + i);
    const ds = ymd(d);
    const cls = ['due-day'];
    if (d.getMonth() !== m) cls.push('is-out');
    if (ds === todayIso) cls.push('is-today');
    if (ds === state.dueDate) cls.push('is-on');
    html += `<button type="button" class="${cls.join(' ')}" data-date="${ds}">${d.getDate()}</button>`;
  }
  el.dueGrid.innerHTML = html;
}

function openDuePop(open) {
  el.duePop.hidden = !open;
  el.dueField.classList.toggle('is-open', open);
  el.dueBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (!open) return;

  const base = state.dueDate ? parseYmd(state.dueDate) : new Date();
  dueView = { y: base.getFullYear(), m: base.getMonth() };
  el.dueHH.value = (state.dueTime || '23:59').slice(0, 2);
  el.dueMM.value = (state.dueTime || '23:59').slice(3, 5);
  renderDueGrid();

  // 窄屏时按视口宽度夹住 left，避免面板从右边溢出
  const fr = el.dueField.getBoundingClientRect();
  const pw = el.duePop.offsetWidth || 252;
  const left = Math.max(10, Math.min(fr.left - 4, window.innerWidth - 10 - pw));
  el.duePop.style.left = `${left - fr.left}px`;

  // 垂直方向同理：默认向下展开，下方装不下就翻到按钮上方。
  // 两边都装不下时（窗口特别矮）取空间大的一侧，并限制高度让面板内部滚动，
  // 保证底部的「今天 / 明天 / 清除」永远够得到。
  el.duePop.classList.remove('is-up');
  el.duePop.style.maxHeight = '';
  const ph = el.duePop.offsetHeight || 0;
  const below = window.innerHeight - fr.bottom - 10;
  const above = fr.top - 10;
  if (ph > below) {
    if (above > below) el.duePop.classList.add('is-up');
    const room = Math.max(above, below);
    if (ph > room) el.duePop.style.maxHeight = `${Math.max(160, room)}px`;
  }
}

function pickDueDate(ds) {
  state.dueDate = ds;
  if (!state.dueTime) state.dueTime = '23:59';
  syncDue();
  openDuePop(false);
}

function readClock() {
  let h = parseInt(el.dueHH.value, 10);
  let m = parseInt(el.dueMM.value, 10);
  if (!Number.isFinite(h)) h = 23;
  if (!Number.isFinite(m)) m = 59;
  h = Math.min(23, Math.max(0, h));
  m = Math.min(59, Math.max(0, m));
  el.dueHH.value = p2(h);
  el.dueMM.value = p2(m);
  state.dueTime = `${p2(h)}:${p2(m)}`;
  syncDue();
}

function clearDue() {
  state.dueDate = '';
  state.dueTime = '23:59';
  // 无截止时间的重复任务不会派生下一期，清除截止时间时同时清除重复设置
  if (state.repeat) {
    state.repeat = '';
    paintRepeatChips();
  }
  syncDue();
  openDuePop(false);
}

/* ---- 关联材料：一条任务可以挂多个链接或本地文件 ---- */

// 链接统一成 {url, protocol, call, title}：网址交给浏览器，本地路径在文件夹中显示。
// 老数据只有一串字符串，这里按前缀补出 protocol / call
function normalizeLink(x) {
  const given = (x && typeof x === 'object' && !Array.isArray(x)) ? x : {};
  const url = String(typeof x === 'string' ? x : (given.url || '')).trim();
  if (!url) return null;
  const web = /^https?:\/\//i.test(url);
  const protocol = typeof given.protocol === 'string' && given.protocol
    ? given.protocol
    : (web ? (/^https:/i.test(url) ? 'https' : 'http') : 'file');
  const call = typeof given.call === 'string' && given.call
    ? given.call
    : (protocol === 'file' ? 'explorer' : 'browser');
  const title = typeof given.title === 'string' ? given.title.trim() : '';
  return { url, protocol, call, title };
}

// 将 file:///C:/a/b.docx 转为 C:\a\b.docx，其余原样返回
function fromFileUri(u) {
  const s = String(u || '');
  if (!/^file:/i.test(s)) return s;
  let p = s.replace(/^file:[/]{2,3}/i, '');
  try { p = decodeURIComponent(p); } catch (e) { /* 保持原样 */ }
  return p.replace(/\//g, '\\');
}

// 只显示最后一段，避免长路径超出 chip 宽度
function shortLink(u) {
  let s = String(u).replace(/^file:[/][/][/]/i, '').replace(/\\/g, '/');
  const parts = s.split('/').filter(Boolean);
  let name = parts.length ? parts[parts.length - 1] : s;
  try { name = decodeURIComponent(name); } catch (e) { /* 保持原样 */ }
  return name.length > 26 ? name.slice(0, 24) + '…' : name;
}

// 网页优先显示页面标题，取不到才退回路径；本地文件始终用文件名。
// 标题由服务端抓（前端 fetch 跨域读不到 body），每个地址每次会话只试一次。
const linkTitleTried = new Set();

function linkLabel(l) {
  const raw = (l.title && String(l.title).trim()) || shortLink(l.url);
  return raw.length > 26 ? raw.slice(0, 24) + '…' : raw;
}

function ensureLinkTitles() {
  state.links.forEach((l) => {
    if (l.title || !/^https?:\/\//i.test(l.url) || linkTitleTried.has(l.url)) return;
    linkTitleTried.add(l.url);
    fetch('api/linktitle?url=' + encodeURIComponent(l.url))
      .then((r) => r.json())
      .then((j) => {
        if (!j || !j.ok || !j.title) return;
        l.title = j.title;
        renderLinkChips();
      })
      .catch(() => { /* 抓不到就保持路径名 */ });
  });
}

function paintRepeatChips() {
  const box = $('repeatChips');
  if (!box) return;
  box.querySelectorAll('[data-rep]').forEach((b) => {
    const on = (b.dataset.rep || '') === (state.repeat || '');
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function renderLinkChips() {
  if (el.btnStart) {
    // 按钮里还有个链接图标，只能改文字那一层，直接赋 textContent 会把图标冲掉
    const label = el.btnStart.querySelector('.link-text');
    const text = state.links.length
      ? '从这里开始 · ' + state.links.length
      : '从这里开始';
    if (label) label.textContent = text;
    else el.btnStart.textContent = text;
  }
  const box = el.linkChips;
  if (!box) return;
  box.hidden = state.links.length === 0;
  box.innerHTML = state.links.map((l, i) =>
    `<span class="link-chip" title="${esc(l.url)}">` +
      `<span class="link-chip-name">${esc(linkLabel(l))}</span>` +
      `<button type="button" data-unlink="${i}" aria-label="移除">×</button>` +
    `</span>`).join('');
  ensureLinkTitles();
}

// 仅接受网址与绝对路径；其余视为无效输入，避免被当作 file 链接写入
function looksLikeLink(u) {
  return /^(https?|ftp|file):\/\//i.test(u)
      || /^[a-zA-Z]:[\\/]/.test(u)
      || /^\\\\/.test(u);
}

function addLink(raw) {
  const text = String(raw || '').trim();
  if (!text) return false;                       // 空字符串：什么都不做
  if (!looksLikeLink(text)) {
    toast('无法识别的网址或文件路径');
    return false;
  }
  const l = normalizeLink(text);
  if (!l) return false;
  if (state.links.some((x) => x.url === l.url)) return false;
  if (state.links.length >= 8) { toast('最多添加 8 项'); return false; }
  state.links.push(l);
  renderLinkChips();
  return true;
}

// 拖放数据可能为 file:/// URI 或裸路径，统一转换为链接
function linksFromDrop(dt) {
  const out = [];
  try {
    const uri = dt.getData('text/uri-list');
    if (uri) {
      uri.split(/\r?\n/).forEach((line) => {
        const t = line.trim();
        if (t && !t.startsWith('#')) out.push(fromFileUri(t));
      });
    }
  } catch (e) { /* 有的浏览器不给读 */ }
  if (!out.length) {
    try {
      const plain = dt.getData('text/plain');
      if (plain && /^(https?:|file:|[a-zA-Z]:\\|\\\\)/.test(plain.trim())) {
        out.push(fromFileUri(plain.trim()));
      }
    } catch (e) { /* 同上 */ }
  }
  return out;
}

// 依次交由系统打开，间隔少量时间，避免同时弹出过多窗口
// 切换“正在进行”：按钮用于开始计时，进度环用于停止计时
async function toggleStart(id, on) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;
  try {
    const res = await fetch('/api/start?id=' + encodeURIComponent(id) + '&on=' + (on ? 1 : 0), {
      method: 'POST',
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '保存失败');
    t.startedAt = on ? Date.now() : 0;
    render();
    toast(on ? '开始计时' : '已停止计时');
  } catch (e) {
    toast('保存失败');
  }
}

async function openTaskLinks(id) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t || !t.links || !t.links.length) return;
  let failed = 0;
  for (const l of t.links) {
    try {
      const res = await fetch('/api/open?url=' + encodeURIComponent(l.url)
        + '&call=' + encodeURIComponent(l.call || ''), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json();
      if (!data.ok) failed++;
    } catch (e) {
      failed++;
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  if (failed) toast(failed + ' 项无法打开');
}

function addTask() {
  const title = el.taskInput.value.trim();
  if (!title) {
    el.taskInput.focus();
    return;
  }
  const remind = state.taskType === 'remind';
  const when = state.dueDate ? `${state.dueDate}T${state.dueTime || '23:59'}` : null;
  const t = normalize({
    id: uid(),
    title,
    TaskType: remind ? 'remind' : 'process',
    Start: remind ? when : '',
    Advance: remind ? Math.max(0, Math.min(99999,
      Math.round(Number(el.advInput ? el.advInput.value : 0) || 0))) : 0,
    estimate: state.estimate,                // 0 = 不设预估
    due: remind ? null : when,
    tags: parseTags(el.tagInput.value),
    links: state.links.slice(),
    repeat: state.repeat,
    createdAt: new Date().toISOString(),
  });
  state.tasks.unshift(t);

  el.taskInput.value = '';
  setEstimate(60);
  state.dueDate = '';
  state.dueTime = '23:59';
  syncDue();
  el.tagInput.value = '';
  state.links = [];
  renderLinkChips();
  state.repeat = '';
  paintRepeatChips();
  if (el.linkField) {
    el.linkField.classList.remove('is-open');
    el.btnStart.setAttribute('aria-expanded', 'false');
  }
  el.taskInput.focus();

  render();
  scheduleSave();
}

// 完成任务通过服务端 /api/toggle 修改，避免本地重写完整任务文件。
// 重复任务的下一期仅由服务端派生；本地修改会导致后续任务链中断。
async function toggleDone(id) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;

  if (state.saveTimer) await saveNow();     // 先将待保存改动写入磁盘，避免后续重读覆盖
  if (state.loadError) return;

  try {
    const res = await fetch('/api/toggle?id=' + encodeURIComponent(id), { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
  } catch (e) {
    toast('保存失败：' + e.message);
    return;
  }

  await loadTasks();                        // 派生出来的下一期只有服务端知道
  render();
}

// 置顶仅修改一个字段，并随任务列表一并保存，与标题和标签使用相同保存流程
function togglePin(id) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t) return;
  t.pinned = !t.pinned;
  render();
  scheduleSave();
}

function deleteTask(id) {
  const idx = state.tasks.findIndex((x) => x.id === id);
  if (idx < 0) return;
  const removed = state.tasks[idx];

  const node = el.list.querySelector(`.task[data-id="${CSS.escape(id)}"]`);
  const finish = async () => {
    // 连着删只留一份：后台按一分钟冷却自己判断要不要真备
    try { await fetch('/api/backup?cooldown=1', { method: 'POST' }); } catch (e) { /* 备份失败也照常删 */ }
    state.tasks.splice(idx, 1);
    render();
    scheduleSave();
  };

  if (node) {
    node.classList.add('removing');
    setTimeout(finish, 190);
  } else {
    finish();
  }

  toast('已删除一项任务', '撤销', () => {
    state.tasks.splice(Math.min(idx, state.tasks.length), 0, removed);
    render();
    scheduleSave();
  });
}

async function clearDone() {
  const count = state.tasks.filter((t) => t.done).length;
  if (!count) return;
  const snapshot = state.tasks.slice();
  // 清空是唯一会真删数据的日常操作，先让后台留一份再改
  try { await fetch('/api/backup', { method: 'POST' }); } catch (e) { /* 备份失败也照常清 */ }
  state.tasks = state.tasks.filter((t) => !t.done);
  render();
  scheduleSave();
  toast(`已清除 ${count} 项已完成任务`, '撤销', () => {
    state.tasks = snapshot;
    render();
    scheduleSave();
  });
}

/* ---------------------------------------------------------------- 编辑任务 */

// 编辑窗口不另造控件：打开时把输入区的预估、截止、材料三块整个挪进弹窗，
// 关闭时放回原位，并把控制台自己的草稿换回来。
const editor = { id: null, draft: null };

function openTaskEditor(id) {
  const t = state.tasks.find((x) => x.id === id);
  if (!t || !el.editMask) return;

  editor.id = id;
  editor.draft = {
    dueDate: state.dueDate,
    dueTime: state.dueTime,
    repeat: state.repeat,
    taskType: state.taskType,
    advance: state.advance,
    links: state.links.slice(),
    estimate: state.estimate,
    estRaw,
    estUnit,
    // 输入区里可能已经敲了一半的链接文字，弹窗借用了同一个输入框，得先存下来
    linkText: el.linkInput ? el.linkInput.value : '',
    linkOpen: el.linkField ? el.linkField.classList.contains('is-open') : false,
  };
  if (el.linkInput) el.linkInput.value = '';

  // 任务的值灌进共用控件。提醒任务填的是开始时刻，不是截止
  state.taskType = t.TaskType === 'remind' ? 'remind' : 'process';
  state.advance = Number(t.Advance) || 0;
  const when = state.taskType === 'remind'
    ? (typeof t.Start === 'string' ? t.Start : '')
    : (typeof t.due === 'string' ? t.due : '');
  state.dueDate = when ? when.slice(0, 10) : '';
  state.dueTime = when.length >= 16 ? when.slice(11, 16) : '23:59';
  state.repeat = typeof t.repeat === 'string' ? t.repeat : '';
  state.links = (t.links || []).map(normalizeLink).filter(Boolean);
  state.estimate = Number(t.estimate) > 0 ? Number(t.estimate) : 0;
  estUnit = state.estimate && state.estimate % 1440 === 0 ? 0
          : (state.estimate && state.estimate % 60 === 0 ? 1 : 2);
  estRaw = state.estimate ? String(trimNum(state.estimate / EST_UNITS[estUnit].min)) : '';

  paintEst();
  syncTypeUI();
  renderLinkChips();

  el.editFields.appendChild(el.typeField);
  el.editFields.appendChild(el.advField);
  el.editFields.appendChild(el.estField);
  el.editFields.appendChild(el.dueField);
  el.editFields.appendChild(el.linkField);
  el.editChips.appendChild(el.linkChips);
  paintRepeatChips();

  el.editTitle.value = t.title;
  el.editMask.hidden = false;
  el.editTitle.focus();
  el.editTitle.select();
}

function closeTaskEditor() {
  if (!el.editMask || el.editMask.hidden) return;
  el.editMask.hidden = true;
  editor.id = null;

  // 控件放回输入区，顺序与原布局一致
  // 顺序有讲究：estField 还在弹窗里时不能拿它当参照，先把 estField 挪回来
  el.composerMeta.insertBefore(el.estField, el.tagsField);
  el.composerMeta.insertBefore(el.typeField, el.estField);
  el.composerMeta.insertBefore(el.advField, el.estField);
  el.composerMeta.insertBefore(el.dueField, el.tagsField);
  el.composerMeta.insertBefore(el.linkField, el.tagsField);
  el.composer.appendChild(el.linkChips);

  const d = editor.draft;
  if (d) {
    state.dueDate = d.dueDate;
    state.dueTime = d.dueTime;
    state.repeat = d.repeat || '';
    state.links = d.links;
    state.estimate = d.estimate || 0;
    state.taskType = d.taskType || 'process';
    state.advance = d.advance || 0;
    estRaw = d.estRaw;
    estUnit = d.estUnit;
    // 输入框是弹窗和输入区共用的，不清空的话弹窗里敲的网址会留在「添加任务」那一栏
    if (el.linkInput) el.linkInput.value = d.linkText || '';
    if (el.linkField) {
      el.linkField.classList.toggle('is-open', !!d.linkOpen);
      if (el.btnStart) el.btnStart.setAttribute('aria-expanded', d.linkOpen ? 'true' : 'false');
    }
  }
  editor.draft = null;

  paintEst();
  syncTypeUI();
  renderLinkChips();
  paintRepeatChips();
}

function saveTaskEditor() {
  const t = state.tasks.find((x) => x.id === editor.id);
  if (!t) { closeTaskEditor(); return; }

  commitEstimate();                       // 输入框里的数字先落成 state.estimate
  const title = el.editTitle.value.trim();
  if (!title) {
    toast('标题不能为空');
    el.editTitle.focus();
    return;
  }

  // 弹窗里敲了链接但没按 Enter 就点保存：也收进任务，否则它只留在输入框里。
  // 链接不合法时任务照常保存，但把文字留在输入区，不能静默清掉。
  const pendingLink = el.linkInput ? el.linkInput.value.trim() : '';
  if (pendingLink) {
    if (addLink(pendingLink)) {
      el.linkInput.value = '';
    } else if (editor.draft) {
      editor.draft.linkText = pendingLink;
      editor.draft.linkOpen = true;
    }
  }

  const remind = state.taskType === 'remind';
  const when = state.dueDate ? `${state.dueDate}T${state.dueTime || '23:59'}` : null;
  t.title = title.slice(0, 500);
  t.TaskType = remind ? 'remind' : 'process';
  t.Start = remind ? (when || '') : '';
  t.Advance = remind ? Math.max(0, Math.min(99999, Math.round(Number(el.advInput ? el.advInput.value : 0) || 0))) : 0;
  t.estimate = state.estimate || 0;
  // 提醒任务的截止由开始 + 持续时间推出来，和 normalize 同一套算法
  t.due = remind ? dueOfRemind(t.Start, t.estimate) : when;
  // 没有截止时间就派生不出下一期，重复设置一并清掉，和服务端的清洗规则一致
  t.repeat = (t.due && state.repeat) ? state.repeat : '';
  t.links = state.links.slice();

  closeTaskEditor();
  render();
  scheduleSave();
  toast('已保存');
}

/* ---------------------------------------------------------------- 主题 */

// ---- 主题：三档 ----
// 后端 themeMode：0 日间、1 夜间、2 跟随系统
const THEME_BY_NUM = ['light', 'dark', 'system'];
const THEME_NUM = { light: 0, dark: 1, system: 2 };
const lightMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

// 跟随系统时以后台读到的 AppsUseLightTheme 为准，matchMedia 只在后台暂时取不到值时兜底。
// 两边用同一个注册表值，避免 Windows 的「Windows 模式」和「应用模式」分开设置时一深一浅。
function resolveTheme(mode) {
  if (mode === 'system') {
    const light = state.systemLight === null
      ? !!(lightMq && lightMq.matches)
      : state.systemLight;
    return light ? 'light' : 'dark';
  }
  return mode === 'dark' ? 'dark' : 'light';
}

// sync 为真时把模式同步给后台：主题是全局设置，悬浮清单跟着一起换
function applyThemeMode(mode, sync) {
  const m = THEME_NUM[mode] === undefined ? 'system' : mode;
  state.themeMode = m;
  document.documentElement.setAttribute('data-theme', resolveTheme(m));
  if (el.themeSw) el.themeSw.setAttribute('data-mode', m);
  if (sync) fetch('/api/theme?mode=' + m, { method: 'POST' }).catch(() => {});
}

async function initTheme() {
  try {
    const s = await fetch('/api/settings').then((r) => r.json());
    if (s && typeof s.themeMode === 'number') {
      if (typeof s.systemLight === 'boolean') state.systemLight = s.systemLight;
      applyThemeMode(THEME_BY_NUM[s.themeMode] || 'system');
      return;
    }
  } catch (e) { /* 后台没起来就先跟随系统 */ }
  applyThemeMode('system');
}

// 跟随系统时每 3 秒跟后台对一次；系统主题变了，控制台和悬浮清单一起换。
async function syncSystemTheme() {
  if (state.themeMode !== 'system') return;
  try {
    const s = await fetch('/api/settings', { cache: 'no-store' }).then((r) => r.json());
    if (typeof s.systemLight === 'boolean' && s.systemLight !== state.systemLight) {
      state.systemLight = s.systemLight;
      applyThemeMode('system');
    }
  } catch (e) { /* 后台没起来就保持当前 */ }
}
setInterval(syncSystemTheme, 3000);

// 浏览器自己的深浅信号只当触发器；真正的值仍从后台取
if (lightMq) {
  const onScheme = () => { if (state.themeMode === 'system') syncSystemTheme(); };
  if (lightMq.addEventListener) lightMq.addEventListener('change', onScheme);
  else if (lightMq.addListener) lightMq.addListener(onScheme);
}

/* ---------------------------------------------------------------- Toast */

function toast(msg, actionLabel, onAction) {
  const node = document.createElement('div');
  node.className = 'toast';
  node.innerHTML = `<span>${esc(msg)}</span>`;
  if (actionLabel) {
    const btn = document.createElement('button');
    btn.className = 'toast-action';
    btn.textContent = actionLabel;
    btn.onclick = () => { onAction && onAction(); dismiss(); };
    node.appendChild(btn);
  }
  el.toastWrap.appendChild(node);

  let closed = false;
  function dismiss() {
    if (closed) return;
    closed = true;
    node.classList.add('out');
    setTimeout(() => node.remove(), 220);
  }
  setTimeout(dismiss, actionLabel ? 5200 : 2600);
  return dismiss;
}

/* ---------------------------------------------------------------- 数据面板 */

async function openSheet() {
  el.sheetMask.hidden = false;
  loadWidgetSetting();
  try {
    const res = await fetch('/api/info');
    const info = await res.json();
    el.infoPath.textContent = info.dataFile || '未知';
    if (el.versionDesc && info.version) {
      el.versionDesc.textContent = '当前版本 v' + info.version;
    }
  } catch (e) {
    el.infoPath.textContent = '读取失败';
  }
  refreshBackups();
}

/* ---------------------------------------------------------------- 检查更新 */

// 只查版本号，不下载。镜像清单在 web/mirrors.json，改地址不用重新编译。
let updatePage = '';
let updateAsset = '';
let updateVersion = '';
let updateSha = '';
let updateTimer = null;

function setUpdateMsg(text, kind) {
  if (!el.updateMsg) return;
  el.updateMsg.hidden = !text;
  el.updateMsg.textContent = text;
  el.updateMsg.classList.toggle('is-ok', kind === 'ok');
  el.updateMsg.classList.toggle('is-err', kind === 'err');
}

async function checkUpdate() {
  if (!el.btnCheckUpdate || el.btnCheckUpdate.disabled) return;
  el.btnCheckUpdate.disabled = true;
  el.btnCheckUpdate.textContent = '检查中…';
  setUpdateMsg('', '');
  try {
    const res = await fetch('api/checkupdate');
    const j = await res.json();
    if (!j || !j.ok) {
      setUpdateMsg('检查更新失败', 'err');
      return;
    }
    if (j.newer) {
      updatePage = j.page || 'https://github.com/Duawieh/GoGoSpot/releases';
      updateAsset = j.asset || '';
      updateVersion = j.latest || '';
      updateSha = j.sha || '';
      el.updateText.textContent = updateAsset
        ? `当前 v${j.current}，最新 v${j.latest}。是否更新？`
        : `当前 v${j.current}，最新 v${j.latest}。是否前往下载？`;
      el.btnUpdateGo.textContent = updateAsset ? '更新' : '前往';
      el.btnUpdateGo.disabled = false;
      el.btnUpdateCancel.disabled = false;
      el.btnUpdateGo.hidden = false;
      el.btnUpdateCancel.textContent = '取消';
      el.updateMask.hidden = false;
    } else {
      setUpdateMsg('当前已是最新版', 'ok');
    }
  } catch (e) {
    setUpdateMsg('检查更新失败', 'err');
  } finally {
    el.btnCheckUpdate.disabled = false;
    el.btnCheckUpdate.textContent = '检查更新';
  }
}

// 点「更新」：有安装包地址就下载，没有就打开下载页
async function startUpdate() {
  if (!updateAsset) {
    if (updatePage) {
      fetch('api/open?url=' + encodeURIComponent(updatePage), { method: 'POST' }).catch(() => {});
    }
    closeUpdateDialog();
    return;
  }

  el.btnUpdateGo.disabled = true;
  el.btnUpdateCancel.disabled = true;
  el.btnUpdateGo.textContent = '下载中…';
  el.updateText.textContent = '正在下载新版本…';

  try {
    let url = 'api/update/start?url=' + encodeURIComponent(updateAsset) +
              '&version=' + encodeURIComponent(updateVersion);
    // 镜像给了校验值就带上，服务端下完会比对；没有就只做结构校验
    if (updateSha) url += '&sha=' + encodeURIComponent(updateSha);
    const j = await (await fetch(url, { method: 'POST' })).json();
    if (!j || !j.ok) throw new Error((j && j.error) || 'start failed');
  } catch (e) {
    el.updateText.textContent = '下载启动失败：' + (e.message || '未知原因');
    el.btnUpdateGo.disabled = false;
    el.btnUpdateCancel.disabled = false;
    el.btnUpdateGo.textContent = '重试';
    return;
  }
  pollUpdate();
}

function pollUpdate() {
  if (updateTimer) clearTimeout(updateTimer);
  updateTimer = setTimeout(async () => {
    try {
      const j = await (await fetch('api/update/progress')).json();
      if (!j || !j.ok) { pollUpdate(); return; }

      if (j.phase === 1) {
        const pct = j.total > 0 ? Math.round(j.done * 100 / j.total) : 0;
        el.updateText.textContent = j.total > 0
          ? `正在下载 ${pct}%`
          : `正在下载 ${(j.done / 1048576).toFixed(1)} MB`;
        pollUpdate();
      } else if (j.phase === 2 || j.phase === 3) {
        el.updateText.textContent = '校验并解压…';
        pollUpdate();
      } else if (j.phase === 4) {
        el.updateText.textContent = '准备替换文件…';
        applyUpdate();
      } else if (j.phase === 5) {
        el.updateText.textContent = '更新失败：' + (j.message || '未知原因');
        el.btnUpdateGo.disabled = false;
        el.btnUpdateCancel.disabled = false;
        el.btnUpdateGo.textContent = '重试';
      } else {
        pollUpdate();
      }
    } catch (e) {
      pollUpdate();
    }
  }, 500);
}

async function applyUpdate() {
  try {
    await fetch('api/update/apply', { method: 'POST' });
  } catch (e) {
    // 进程退出会断开连接，这正是预期
  }
  if (updateTimer) { clearTimeout(updateTimer); updateTimer = null; }
  el.updateText.textContent = '更新完成，程序正在重启。没看到窗口的话，手动打开一次即可。';
  el.btnUpdateGo.hidden = true;
  el.btnUpdateCancel.textContent = '关闭';
  el.btnUpdateCancel.disabled = false;
}

function closeUpdateDialog() {
  if (updateTimer) { clearTimeout(updateTimer); updateTimer = null; }
  if (el.updateMask) el.updateMask.hidden = true;
}

/* ---------------------------------------------------------------- 悬浮清单开关 */

function paintSwitch(node, on) {
  node.setAttribute('aria-checked', on ? 'true' : 'false');
}

// 服务端一次返回三项设置，统一刷新，避免各自维护状态
function paintAllSettings(data) {
  paintSwitch(el.swWidget, !!data.widget);
  paintSwitch(el.swTopmost, !!data.topmost);
  paintSwitch(el.swAutostart, !!data.autostart);
  el.widgetNote.hidden = !!data.widget;
}

async function loadWidgetSetting() {
  try {
    const res = await fetch('/api/settings');
    paintAllSettings(await res.json());
  } catch (e) {
    /* 设置读取失败时保留现有状态 */
  }
}

async function toggleSetting(key, node, onMsg, offMsg) {
  const next = node.getAttribute('aria-checked') !== 'true';
  node.setAttribute('aria-checked', next ? 'true' : 'false');   // 先给反馈，失败再回滚
  if (key === 'widget') el.widgetNote.hidden = next;
  node.disabled = true;
  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [key]: next }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || '保存失败');
    paintAllSettings(data);
    toast(next ? onMsg : offMsg);
  } catch (e) {
    node.setAttribute('aria-checked', next ? 'false' : 'true');
    if (key === 'widget') el.widgetNote.hidden = !next;
    toast('设置保存失败');
  } finally {
    node.disabled = false;
  }
}

// 每秒更新进行中任务的进度环，无需重绘任务列表
setInterval(() => {
  refreshTiers();                  // 等级随剩余时间变，别停在上一帧
  document.querySelectorAll('[data-bar]').forEach((node) => {
    const t = state.tasks.find((x) => x.id === node.dataset.bar);
    if (!t || !t.startedAt) return;
    const fill = node.querySelector('i');
    if (!fill) return;
    if (!hasEstimate(t)) {           // 没填预估：固定八成，颜色跟紧急程度走
      fill.style.width = '80%';
      node.className = 'task-progress ' + urgencyCls(t);
      return;
    }
    const r = progressRatio(t);
    fill.style.width = (r * 100).toFixed(1) + '%';
    node.className = 'task-progress ' +
      (r <= 0.35 ? 'is-green' : (r <= 0.7 ? 'is-yellow' : 'is-red'));
  });
}, 1000);

// 设置面板打开时与后台保持同步：托盘菜单可切换悬浮清单，无需刷新页面
setInterval(() => {
  if (el.sheetMask.hidden) return;
  if ([el.swWidget, el.swTopmost, el.swAutostart].some((n) => n && n.disabled)) return;
  loadWidgetSetting();
}, 2000);

function closeSheet() {
  el.sheetMask.hidden = true;
}

async function refreshBackups() {
  el.backupList.innerHTML = '<div class="backup-empty">加载中…</div>';
  try {
    const res = await fetch('/api/backups');
    const data = await res.json();
    const list = data.backups || [];
    el.backupCount.textContent = list.length ? `${list.length} 份` : '';
    if (!list.length) {
      el.backupList.innerHTML = '<div class="backup-empty">暂无备份；每天自动备份两次，清空已完成时也会留一份</div>';
      return;
    }
    el.backupList.innerHTML = list.map((b) => `
      <div class="backup-item">
        <span class="backup-time">${esc(b.time)}</span>
        <span class="backup-size">${fmtSize(b.size)}</span>
        <button class="backup-restore" data-restore="${esc(b.name)}">恢复</button>
        <button class="backup-del" data-delbackup="${esc(b.name)}" title="删除这份备份" aria-label="删除备份">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none">
            <path d="M5.5 7h13M10 7V5.3c0-.7.5-1.3 1.3-1.3h1.4c.8 0 1.3.6 1.3 1.3V7"
                  stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M6.8 7l.7 11.1c.06 1 .9 1.9 1.9 1.9h5.2c1 0 1.84-.9 1.9-1.9L17.2 7"
                  stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
      </div>`).join('');
  } catch (e) {
    el.backupList.innerHTML = '<div class="backup-empty">读取备份列表失败</div>';
  }
}

async function deleteBackup(name) {
  if (!confirm(`删除这份备份吗？\n\n${name}\n\n删除后无法找回。`)) return;
  try {
    const res = await fetch('/api/deletebackup?name=' + encodeURIComponent(name), { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || '删除失败');
    await refreshBackups();
    toast('已删除这份备份');
  } catch (e) {
    toast('删除失败：' + e.message);
  }
}

async function restoreBackup(name) {
  if (!confirm(`确定用这份备份覆盖当前任务列表吗？\n\n${name}\n\n当前数据会先自动备份一份。`)) return;
  try {
    const res = await fetch('/api/restore?name=' + encodeURIComponent(name), { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || '恢复失败');
    await loadTasks();
    render();
    closeSheet();
    toast('已从备份恢复');
  } catch (e) {
    toast('恢复失败：' + e.message);
  }
}

async function manualBackup() {
  try {
    const res = await fetch('/api/backup', { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || '备份失败');
    await refreshBackups();
    toast('已创建备份');
  } catch (e) {
    toast('备份失败：' + e.message);
  }
}

function exportJSON() {
  const a = document.createElement('a');
  a.href = '/api/export';
  a.download = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast('已导出为 JSON 文件');
}

function importJSON(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    let parsed;
    try {
      parsed = JSON.parse(String(reader.result));
    } catch (e) {
      toast('文件不是合法的 JSON');
      return;
    }
    const tasks = Array.isArray(parsed) ? parsed : parsed.tasks;
    if (!Array.isArray(tasks)) {
      toast('文件中没有 tasks 数组');
      return;
    }
    if (!confirm(`导入会覆盖当前 ${state.tasks.length} 项任务，确定继续吗？\n（当前数据会先自动备份）`)) return;

    state.tasks = sanitizeIds(tasks.filter(isTaskObject).map(normalize));
    render();
    await saveNow();
    closeSheet();
    toast(`已导入 ${state.tasks.length} 项任务`);
  };
  reader.readAsText(file, 'utf-8');
}

/* ---------------------------------------------------------------- 事件绑定 */

function bind() {
  // 编辑任务弹窗：点小窗外面或按 Esc 都等于取消
  if (el.editMask) {
    el.editMask.addEventListener('click', (e) => {
      if (e.target === el.editMask) closeTaskEditor();
    });
    el.btnEditClose.addEventListener('click', closeTaskEditor);
    el.btnEditCancel.addEventListener('click', closeTaskEditor);
    el.btnEditSave.addEventListener('click', saveTaskEditor);
    el.editTitle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); saveTaskEditor(); }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !el.editMask.hidden) {
        e.stopPropagation();
        closeTaskEditor();
      }
    }, true);
  }

  // 添加
  el.btnAdd.addEventListener('click', addTask);
  el.taskInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addTask(); }
    if (e.key === 'Escape') { el.taskInput.value = ''; }
  });

  // 预估时长：聚焦后输入数字，滚轮或点击换单位
  el.estInput.addEventListener('focus', beginEstEdit);

  el.estInput.addEventListener('input', () => {
    // 只留数字和一个小数点
    let v = el.estInput.value.replace(/[^\d.]/g, '');
    const dot = v.indexOf('.');
    if (dot >= 0) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, '');
    estRaw = v.slice(0, 7);
    el.estInput.value = estRaw;
  });

  el.estInput.addEventListener('blur', commitEstimate);

  el.estInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitEstimate();
      el.estInput.blur();
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      beginEstEdit();                  // 还原成当前值，不提交改了一半的数字
      el.estInput.blur();
    }
  });

  // 单位：滚轮、点击、上下键都能换。阻止 mousedown 默认失焦行为，以保持输入框焦点
  el.estUnitBtn.addEventListener('mousedown', (e) => e.preventDefault());
  el.estUnitBtn.addEventListener('click', () => shiftEstUnit(1));
  el.estUnitBtn.addEventListener('wheel', (e) => {
    e.preventDefault();
    shiftEstUnit(e.deltaY > 0 ? 1 : -1);
  }, { passive: false });
  el.estUnitBtn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') { e.preventDefault(); shiftEstUnit(-1); }
    if (e.key === 'ArrowDown') { e.preventDefault(); shiftEstUnit(1); }
  });

  // 截止时间面板
  if (el.typeBtn) {
    el.typeBtn.addEventListener('mousedown', (e) => e.preventDefault());   // 别把输入框顶失焦
    el.typeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openTypePop(el.typePop.hidden);
    });
  }
  // 点图标或「过程」两个字也算打开，不必对准按钮
  if (el.typeField) {
    el.typeField.addEventListener('click', (e) => {
      if (el.typePop && el.typePop.contains(e.target)) return;
      openTypePop(el.typePop.hidden);
    });
  }
  if (el.typePop) {
    el.typePop.addEventListener('mousedown', (e) => e.preventDefault());
    el.typePop.addEventListener('click', (e) => {
      const b = e.target.closest('.type-item');
      if (!b) return;
      state.taskType = b.dataset.type === 'remind' ? 'remind' : 'process';
      openTypePop(false);
      syncTypeUI();
    });
  }

  el.dueBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openDuePop(el.duePop.hidden);
  });

  el.duePop.addEventListener('click', (e) => {
    e.stopPropagation();               // 面板里点哪儿都别触发“点外面就关”

    const day = e.target.closest('.due-day');
    if (day) { pickDueDate(day.dataset.date); return; }

    const quick = e.target.closest('[data-quick]');
    if (quick) {
      const d = new Date();
      if (quick.dataset.quick === 'tomorrow') d.setDate(d.getDate() + 1);
      if (quick.dataset.quick === 'monday') d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
      pickDueDate(ymd(d));
      return;
    }

    if (e.target.closest('#dueClear')) clearDue();
  });

  el.duePrev.addEventListener('click', () => {
    if (--dueView.m < 0) { dueView.m = 11; --dueView.y; }
    renderDueGrid();
  });

  el.dueNext.addEventListener('click', () => {
    if (++dueView.m > 11) { dueView.m = 0; ++dueView.y; }
    renderDueGrid();
  });

  [el.dueHH, el.dueMM].forEach((inp) => {
    inp.addEventListener('input', () => {
      inp.value = inp.value.replace(/\D/g, '').slice(0, 2);
    });
    inp.addEventListener('blur', readClock);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); readClock(); inp.blur(); return; }
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const span = inp === el.dueHH ? 24 : 60;
      const cur = parseInt(inp.value, 10) || 0;
      inp.value = p2((cur + (e.key === 'ArrowUp' ? 1 : -1) + span) % span);
      readClock();
    });
  });

  document.addEventListener('click', (e) => {
    if (!el.dueField.contains(e.target)) openDuePop(false);
    // 选择来源的菜单：单击其他区域时收起
    // 整格都算「里面」：点图标或文字也会 toggle，不能在这里又关掉
    if (el.typePop && !el.typePop.hidden && !el.typeField.contains(e.target)) {
      openTypePop(false);
    }

    if (el.pickPop && !el.pickPop.hidden
        && !el.pickPop.contains(e.target) && !el.btnPick.contains(e.target)) {
      el.pickPop.hidden = true;
    }
  });

  // 视图切换
  el.viewGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.view = btn.dataset.view;
    el.viewGroup.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('is-on', b === btn));
    render();
  });

  // 搜索
  el.searchInput.addEventListener('input', () => {
    state.query = el.searchInput.value;
    el.btnClearSearch.hidden = !state.query;
    render();
  });
  el.btnClearSearch.addEventListener('click', () => {
    el.searchInput.value = '';
    state.query = '';
    el.btnClearSearch.hidden = true;
    el.searchInput.focus();
    render();
  });

  // 标签筛选
  el.tagRow.addEventListener('click', (e) => {
    const chip = e.target.closest('.tag-chip');
    if (!chip) return;
    const g = chip.dataset.tag;
    state.tag = state.tag === g ? null : g;
    render();
  });

  // 列表交互
  el.list.addEventListener('click', (e) => {
    const pin = e.target.closest('[data-pin]');
    if (pin) { togglePin(pin.dataset.pin); return; }
    const startBtn = e.target.closest('[data-start]');
    if (startBtn) { toggleStart(startBtn.dataset.start, startBtn.dataset.on === '1'); return; }
    const edit = e.target.closest('[data-edit]');
    if (edit) { openTaskEditor(edit.dataset.edit); return; }
    const open = e.target.closest('[data-open]');
    if (open) { openTaskLinks(open.dataset.open); return; }
    const check = e.target.closest('[data-check]');
    if (check) { toggleDone(check.dataset.check); return; }
    const del = e.target.closest('[data-del]');
    if (del) { deleteTask(del.dataset.del); return; }
  });




  // 底栏
  el.btnClearDone.addEventListener('click', clearDone);

  // 主题
  if (el.themeSw) {
    el.themeSw.querySelectorAll('.theme-sw-stop').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyThemeMode(btn.dataset.mode, true);
        if (btn.dataset.mode === 'system') syncSystemTheme();   // 切回跟随系统时立刻取一次
      });
    });
  }

  // 关联材料：粘贴 / 手填 / 拖文件
  if (el.btnStart) {
    // 默认收起为按钮，点击后展开输入框
    el.btnStart.addEventListener('click', () => {
      const open = el.linkField.classList.toggle('is-open');
      el.btnStart.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) el.linkInput.focus();
    });
  }
  // “+”按钮与 Enter 执行相同操作：提交当前输入并清空输入框。
  if (el.btnAddLink) {
    // 未拦截 mousedown 时，点击 + 会使输入框失焦，内容为空则自动收起
    el.btnAddLink.addEventListener('mousedown', (e) => e.preventDefault());
    el.btnAddLink.addEventListener('click', () => {
      if (addLink(el.linkInput.value)) el.linkInput.value = '';
      el.linkInput.focus();
    });
  }

  // 浏览器拿不到本地绝对路径，只能让本机进程弹原生选择框
  async function pickFromDisk(mode) {
    try {
      const res = await fetch('/api/pick?mode=' + mode, { method: 'POST' });
      const data = await res.json();
      if (!data.ok) { toast('无法打开选择框'); return; }
      const paths = Array.isArray(data.paths) ? data.paths : [];
      if (!paths.length) return;                 // 取消了，什么都不做
      let added = 0;
      paths.forEach((p) => { if (addLink(p)) added++; });
      if (added) toast('已添加 ' + added + ' 项');
    } catch (e) {
      toast('无法打开选择框');
    }
  }

  // 选择按钮：一个按钮 + 两项菜单。Windows 的选择框不能文件和文件夹混选
  if (el.btnPick) {
    el.btnPick.addEventListener('mousedown', (e) => e.preventDefault());   // 别把输入框顶失焦
    el.btnPick.addEventListener('click', (e) => {
      e.stopPropagation();
      if (el.pickPop) el.pickPop.hidden = !el.pickPop.hidden;
    });
  }
  if (el.pickPop) {
    // 未拦截 mousedown 时，单击菜单项会使输入框失焦，菜单随之收起，点击落不到项上
    el.pickPop.addEventListener('mousedown', (e) => e.preventDefault());
    el.pickPop.addEventListener('click', (e) => {
      const item = e.target.closest('.pick-item');
      if (!item) return;
      el.pickPop.hidden = true;
      pickFromDisk(item.dataset.mode);
    });
  }
  {
    const repBox = $('repeatChips');
    if (repBox) {
      repBox.addEventListener('click', (e) => {
        const b = e.target.closest('[data-rep]');
        if (!b) return;
        const key = b.dataset.rep || '';
        // 无截止时间的重复任务不会触发派生，选择重复时同时将截止时间设为今天
        if (key && !state.dueDate) {
          state.dueDate = todayStr();
          state.dueTime = '23:59';
          syncDue();
          toast('重复任务需设置截止时间，已设为今天 23:59');
        }
        state.repeat = key;
        paintRepeatChips();
      });
    }
  }
  if (el.linkInput) {
    el.linkInput.addEventListener('blur', () => {
      // 内容为空时收起，避免占用空间
      if (!el.linkInput.value.trim() && el.linkField) {
        el.linkField.classList.remove('is-open');
        el.btnStart.setAttribute('aria-expanded', 'false');
        if (el.pickPop) el.pickPop.hidden = true;
      }
    });
  }
  if (el.linkInput) {
    el.linkInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      e.stopPropagation();
      if (addLink(el.linkInput.value)) el.linkInput.value = '';
    });
  }
  if (el.linkChips) {
    el.linkChips.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-unlink]');
      if (!btn) return;
      state.links.splice(Number(btn.dataset.unlink), 1);
      renderLinkChips();
    });
  }
  {
    const composer = el.taskInput.closest('.composer');
    if (composer) {
      composer.addEventListener('dragover', (e) => {
        const types = e.dataTransfer ? Array.from(e.dataTransfer.types) : [];
        if (types.includes('Files')) e.preventDefault();
      });
      composer.addEventListener('drop', (e) => {
        const links = linksFromDrop(e.dataTransfer);
        if (!links.length) return;
        e.preventDefault();
        links.forEach(addLink);
      });
    }
  }

  // 数据面板
  el.btnData.addEventListener('click', openSheet);
  el.swWidget.addEventListener('click', () =>
    toggleSetting('widget', el.swWidget, '悬浮清单已打开', '悬浮清单已关闭'));
  el.swTopmost.addEventListener('click', () =>
    toggleSetting('topmost', el.swTopmost, '悬浮清单已置顶', '悬浮清单回到桌面层'));
  el.swAutostart.addEventListener('click', () =>
    toggleSetting('autostart', el.swAutostart, '已加入开机启动', '已取消开机启动'));
  el.btnCloseSheet.addEventListener('click', closeSheet);
  el.sheetMask.addEventListener('click', (e) => {
    if (e.target === el.sheetMask) closeSheet();
  });
  el.btnManualBackup.addEventListener('click', manualBackup);
  el.btnCheckUpdate.addEventListener('click', checkUpdate);
  el.btnUpdateClose.addEventListener('click', closeUpdateDialog);
  el.btnUpdateCancel.addEventListener('click', closeUpdateDialog);
  el.updateMask.addEventListener('click', (e) => {
    if (e.target === el.updateMask) closeUpdateDialog();
  });
  el.btnUpdateGo.addEventListener('click', startUpdate);
  el.btnExport.addEventListener('click', exportJSON);
  el.btnImport.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', () => {
    const f = el.fileInput.files && el.fileInput.files[0];
    if (f) importJSON(f);
    el.fileInput.value = '';
  });
  el.backupList.addEventListener('click', (e) => {
    const del = e.target.closest('[data-delbackup]');
    if (del) { deleteBackup(del.dataset.delbackup); return; }
    const btn = e.target.closest('[data-restore]');
    if (btn) restoreBackup(btn.dataset.restore);
  });

  // 全局快捷键
  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea';

    if (e.key === '/' && !typing) {
      e.preventDefault();
      el.searchInput.focus();
    }
    if (e.key === 'Escape') {
      if (el.typePop && !el.typePop.hidden) { openTypePop(false); return; }
      if (!el.duePop.hidden) { openDuePop(false); return; }
      if (!el.sheetMask.hidden) { closeSheet(); return; }
      if (state.query) {
        el.searchInput.value = '';
        state.query = '';
        el.btnClearSearch.hidden = true;
        render();
      }
    }
    if (e.key.toLowerCase() === 'n' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      el.taskInput.focus();
    }
  });

  // 页面关闭前通过 sendBeacon 提交尚未持久化的更改。
  // 已持久化的更改无需拦截页面关闭，避免浏览器显示离开确认提示。
  window.addEventListener('beforeunload', () => {
    if (!state.saveTimer && !saveGate.again) return;
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    try {
      const blob = new Blob([JSON.stringify(currentPayload())], { type: 'application/json' });
      navigator.sendBeacon('/api/tasks', blob);
    } catch (err) {
      /* sendBeacon 失败后无法在页面关闭时重试；下次加载将从本地数据文件重新读取 */
    }
  });
}

/* ---------------------------------------------------------------- 启动 */

async function init() {
  initTheme();

  const d = new Date();
  const week = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][d.getDay()];
  el.todayLabel.textContent = `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${week}`;

  bind();
  setEstimate(60);
  syncTypeUI();
  paintRepeatChips();      // HTML 里写死的 is-on 也要补上 aria-pressed
  await loadTasks();
  render();
  el.taskInput.focus();
}

init();
