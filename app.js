/* 元数据工作台 · Electron 交互层 */

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

const els = {
  fileList: $("#fileList"),
  fileCount: $("#fileCount"),
  docKicker: $("#docKicker"),
  docName: $("#docName"),
  docMeta: $("#docMeta"),
  riskStrip: $("#riskStrip"),
  mainScroll: $("#mainScroll"),
  inspBody: $("#inspBody"),
  inspTabs: $("#inspTabs"),
  changeCount: $("#changeCount"),
  riskCount: $("#riskCount"),
  savePanel: $("#savePanel"),
  saveWarn: $("#saveWarn"),
  statusLeft: $("#statusLeft"),
  statusFiles: $("#statusFiles"),
  search: $("#globalSearch"),
  themeBtn: $("#themeBtn"),
  modalWrap: $("#modalWrap"),
  modalTitle: $("#modalTitle"),
  modalBody: $("#modalBody"),
  modalFoot: $("#modalFoot"),
  toast: $("#toast"),
  dropzone: $("#dropzone"),
  wsName: $("#wsName"),
  undoBtn: $("#undoBtn"),
  revertAllBtn: $("#revertAllBtn")
};

const state = {
  files: [],
  activeId: null,
  selected: new Set(),
  view: "fields",
  filter: "all",
  query: "",
  inspTab: "changes",
  collapsed: new Set(),
  batchActions: new Set(["gps", "author", "source"]),
  theme: "light",
  busy: false
};

const WRITE_LABEL = { inline: "可改写", repack: "需重打包", system: "需系统权限", locked: "只读" };
const RISK_LABEL = { high: "高危", med: "中危", low: "低危" };
const BATCH_ACTIONS = [
  { id: "gps", title: "清除 GPS 与拍摄位置", desc: "纬度 / 经度 / 海拔 / 定位日期 / 视频坐标",
    match: function (fl) { return /^(GPSLatitude|GPSLongitude|GPSAltitude|GPSDateStamp|GPSTimeStamp|GPSCoordinates|Location)$/.test(baseTag(fl.key)); } },
  { id: "author", title: "清空作者与版权信息", desc: "作者 / 创建者 / 版权 / 公司 / 最后修改人",
    match: function (fl) { return /^(Author|Creator|Artist|LastModifiedBy|OwnerName|Copyright|Rights|Company|Manager|Publisher|AlbumArtist|Composer|Band|CopyrightNotice|Credit)$/i.test(baseTag(fl.key)); } },
  { id: "source", title: "移除下载来源标记", desc: "来源 / 引用地址 / 下载链接",
    match: function (fl) { return /^(HostUrl|ReferrerUrl|ZoneId|Source|SourceUrl|DownloadUrl)$/i.test(baseTag(fl.key)); } },
  { id: "notes", title: "清空备注与自定义字段", desc: "描述 / 注释 / 关键词 / 主题 / 自定义属性",
    match: function (fl) { return /^(Description|Comment|Comments|UserComment|Keywords|Subject|Caption-Abstract)$/i.test(baseTag(fl.key)) || /^custom:/.test(fl.key); } },
  { id: "time", title: "重置文件系统时间", desc: "需要指定目标时间与系统权限，暂未开放", match: function () { return false; }, disabled: true }
];

function baseTag(key) {
  return window.RealData ? window.RealData.baseName(key) : key;
}

let history = [];

function setFieldValue(f, fl, val) {
  if (!fl || fl.value === val) return false;
  history.push({ fileId: f.id, key: fl.key, from: fl.value, to: val });
  fl.value = val;
  return true;
}

function undoStep() {
  if (!history.length) { toast("没有可撤销的操作"); return; }
  const h = history.pop();
  const f = state.files.find(function (x) { return x.id === h.fileId; });
  if (!f) return;
  const fl = fieldByKey(f, h.key);
  if (!fl) return;
  fl.value = h.from;
  state.activeId = f.id;
  state.selected = new Set([f.id]);
  renderAll();
  els.mainScroll.scrollTop = 0;
  toast("已撤销一步：" + fl.cn);
}

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function initFiles() {
  state.files = [];
  state.activeId = null;
  state.selected = new Set();
}

function activeFile() {
  return state.files.find(function (f) { return f.id === state.activeId; }) || null;
}

function allFields(f) {
  const out = [];
  (f.groups || []).forEach(function (g) {
    g.fields.forEach(function (fl) {
      fl._gid = g.id;
      fl._gtitle = g.title;
      out.push(fl);
    });
  });
  return out;
}

function fieldByKey(f, key) {
  if (!f) return null;
  for (const g of f.groups) {
    const hit = g.fields.find(function (x) { return x.key === key; });
    if (hit) return hit;
  }
  return null;
}

function isDirty(fl) { return fl.value !== fl.original; }

function dirtyFields(f) {
  const out = [];
  if (!f) return out;
  f.groups.forEach(function (g) {
    g.fields.forEach(function (fl) {
      if (isDirty(fl)) out.push({ group: g, field: fl });
    });
  });
  return out;
}

function isRiskResolved(f, r) {
  if (!r.keys || !r.keys.length) return false;
  return r.keys.every(function (k) {
    const fl = fieldByKey(f, k);
    return !fl || !String(fl.value).trim();
  });
}

function openRisks(f) {
  return (f.risks || []).filter(function (r) { return !isRiskResolved(f, r); });
}

function riskScore(f) {
  const w = { high: 32, med: 14, low: 5 };
  let s = 0;
  openRisks(f).forEach(function (r) { s += w[r.level] || 0; });
  return Math.min(100, s);
}

function riskLevel(score) {
  if (score >= 55) return "high";
  if (score >= 20) return "med";
  if (score > 0) return "low";
  return "clear";
}

function riskFilled(score) {
  return Math.max(0, Math.min(4, Math.ceil(score / 22)));
}

function animateScore(target) {
  const el = $(".risk-score .num", els.riskStrip);
  if (!el) return;
  const prev = Number(els.riskStrip.dataset.score || 0);
  els.riskStrip.dataset.score = target;
  if (prev === target || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
    el.textContent = target;
    return;
  }
  const start = performance.now();
  function tick(now) {
    const p = Math.min(1, (now - start) / 300);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(prev + (target - prev) * eased);
    if (p < 1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  setTimeout(function () { el.textContent = target; }, 340);
}

/* ---------------- 字段格式校验 ---------------- */
const RULE_HINT = {
  url: "以 http:// 或 https:// 开头",
  exposure: "形如 1/250 s",
  aperture: "形如 f/2.8",
  length: "形如 50 mm",
  altitude: "形如 12.4 m",
  iso6709: "形如 +31.2304+121.4737+012.400/",
  track: "形如 03/10"
};

function daysInMonth(y, mo) {
  return new Date(y, mo, 0).getDate();
}

function dateSegs(fl) {
  if (fl.type === "year") return ["y"];
  if (fl.type === "date") return ["y", "mo", "d"];
  const segs = ["y", "mo", "d", "h", "mi"];
  if (fl.fmt !== "iso") segs.push("s");
  return segs;
}

function parseDateValue(v, fl) {
  const s = String(v == null ? "" : v).trim();
  if (!s) return null;
  if (fl.type === "year") {
    const m = s.match(/^(\d{4})$/);
    return m ? { y: +m[1], mo: 1, d: 1, h: 0, mi: 0, s: 0 } : null;
  }
  const m = s.match(/^(\d{4})[-:](\d{2})[-:](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(?:\s*(?:Z|[+-]\d{2}:?\d{2}))?$/);
  if (!m) return null;
  const hasTime = m[4] != null;
  if (fl.type === "date") {
    if (hasTime) return null;
    return { y: +m[1], mo: +m[2], d: +m[3], h: 0, mi: 0, s: 0 };
  }
  if (!hasTime) return null;
  const hasSec = m[6] != null;
  if (fl.fmt !== "iso" && !hasSec) return null;
  return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: hasSec ? +m[6] : 0 };
}

function validateParts(p, fl) {
  const segs = dateSegs(fl);
  const errs = [];
  if (segs.indexOf("y") >= 0 && (p.y < 1900 || p.y > 2100)) errs.push({ seg: "y", msg: "年应在 1900–2100 之间" });
  if (segs.indexOf("mo") >= 0 && (p.mo < 1 || p.mo > 12)) errs.push({ seg: "mo", msg: "月应在 1–12 之间" });
  if (segs.indexOf("d") >= 0) {
    const maxD = daysInMonth(p.y || 2000, p.mo || 1);
    if (p.d < 1 || p.d > maxD) errs.push({ seg: "d", msg: "日应在 1–" + maxD + " 之间" });
  }
  if (segs.indexOf("h") >= 0 && (p.h < 0 || p.h > 23)) errs.push({ seg: "h", msg: "时应在 0–23 之间" });
  if (segs.indexOf("mi") >= 0 && (p.mi < 0 || p.mi > 59)) errs.push({ seg: "mi", msg: "分应在 0–59 之间" });
  if (segs.indexOf("s") >= 0 && (p.s < 0 || p.s > 59)) errs.push({ seg: "s", msg: "秒应在 0–59 之间" });
  return errs;
}

function validateValue(fl, value) {
  const v = String(value == null ? "" : value).trim();
  if (!v) return { ok: true, msg: "" };
  if (fl.type === "datetime" || fl.type === "date" || fl.type === "year") {
    const p = parseDateValue(v, fl);
    if (!p) return { ok: false, msg: "格式应为 " + fmtLabel(fl) };
    const errs = validateParts(p, fl);
    return errs.length ? { ok: false, msg: errs[0].msg } : { ok: true, msg: "" };
  }
  if (fl.type === "number") {
    const clean = v.replace(/,/g, "");
    if (!/^-?\d+(?:\.\d+)?$/.test(clean)) return { ok: false, msg: "必须是数字" };
    if (fl.min != null && Number(clean) < fl.min) return { ok: false, msg: "不能小于 " + fl.min };
    return { ok: true, msg: "" };
  }
  if (fl.type === "coord") {
    if (!/^-?\d+(?:\.\d+)?$/.test(v)) return { ok: false, msg: "必须是数字" };
    const n = Number(v);
    if (n < fl.min || n > fl.max) return { ok: false, msg: "应在 " + fl.min + " ~ " + fl.max + " 之间" };
    return { ok: true, msg: "" };
  }
  if (fl.rule === "url") {
    return /^https?:\/\/[^\s]+$/i.test(v) ? { ok: true, msg: "" } : { ok: false, msg: "应为 http:// 或 https:// 开头的完整地址" };
  }
  if (fl.rule === "exposure") {
    return /^\d+(?:\.\d+)?(?:\/\d+(?:\.\d+)?)?\s?(?:s|秒)$/i.test(v) ? { ok: true, msg: "" } : { ok: false, msg: "快门速度应" + RULE_HINT.exposure };
  }
  if (fl.rule === "aperture") {
    return /^f\/\d+(?:\.\d+)?$/i.test(v) ? { ok: true, msg: "" } : { ok: false, msg: "光圈应" + RULE_HINT.aperture };
  }
  if (fl.rule === "length") {
    return /^\d+(?:\.\d+)?\s?mm$/i.test(v) ? { ok: true, msg: "" } : { ok: false, msg: "焦距应" + RULE_HINT.length };
  }
  if (fl.rule === "altitude") {
    return /^-?\d+(?:\.\d+)?\s?m$/i.test(v) ? { ok: true, msg: "" } : { ok: false, msg: "海拔应" + RULE_HINT.altitude };
  }
  if (fl.rule === "iso6709") {
    return /^[+-]\d{1,3}(?:\.\d+)?[+-]\d{1,3}(?:\.\d+)?(?:[+-]\d+(?:\.\d+)?)?\/$/.test(v)
      ? { ok: true, msg: "" } : { ok: false, msg: "坐标应" + RULE_HINT.iso6709 };
  }
  if (fl.rule === "track") {
    return /^\d+\/\d+$/.test(v) ? { ok: true, msg: "" } : { ok: false, msg: "音轨号应" + RULE_HINT.track };
  }
  return { ok: true, msg: "" };
}

function validateField(fl) {
  return validateValue(fl, fl.value);
}

function invalidFields(f) {
  return allFields(f).filter(function (fl) { return !validateField(fl).ok; });
}

function dirtyInvalidFields(f) {
  return dirtyFields(f)
    .map(function (c) { return c.field; })
    .filter(function (fl) { return !validateField(fl).ok; });
}

function gotoInvalid() {
  const f = activeFile();
  if (!f) return;
  const list = dirtyInvalidFields(f);
  if (!list.length) return;
  const target = list[0];
  editingKey = null;
  closeModal();
  state.view = "fields";
  state.filter = "all";
  state.query = "";
  if (els.search) els.search.value = "";
  $$(".tabs .tab", document).forEach(function (b) { b.classList.toggle("is-active", b.dataset.view === "fields"); });
  f.groups.forEach(function (g) {
    if (g.fields.some(function (x) { return x.key === target.key; })) {
      state.collapsed.delete(f.id + ":" + g.id);
    }
  });
  renderAll();
  const row = els.mainScroll.querySelector('.field[data-key="' + target.key + '"]');
  if (row) {
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.classList.add("is-flash");
    setTimeout(function () { row.classList.remove("is-flash"); }, 1200);
    beginEdit(target.key);
  }
}

function totalWritable(f) {
  return allFields(f).filter(function (x) { return x.write !== "locked"; }).length;
}

/* ---------------- 侧栏 ---------------- */
function renderSidebar() {
  els.fileCount.textContent = state.files.length;
  els.wsName.textContent = "未命名 · " + state.files.length + " 个文件";
  if (!state.files.length) {
    els.fileList.innerHTML = '<div class="insp-empty"><div class="ie-title">队列为空</div><div class="ie-sub">添加文件后开始解析</div></div>';
    return;
  }
  els.fileList.innerHTML = state.files.map(function (f) {
    const score = riskScore(f);
    const lv = riskLevel(score);
    const filled = riskFilled(score);
    const dirty = dirtyFields(f).length;
    const bars = [1, 2, 3, 4].map(function (i) {
      return '<i class="' + (i <= filled ? "on" : "") + '"></i>';
    }).join("");
    return (
      '<div class="file-item' +
        (f.id === state.activeId ? " is-active" : "") +
        (state.selected.has(f.id) ? " is-selected" : "") +
        (dirty ? " is-dirty" : "") +
      '" data-id="' + f.id + '" role="button" tabindex="0">' +
        '<span class="fi-check"><svg class="ico"><use href="#i-check"/></svg></span>' +
        '<span class="fi-main">' +
          '<span class="fi-row1"><span class="fi-ext">' + esc(f.ext) + '</span><span class="fi-name">' + esc(f.name) + '</span></span>' +
          '<span class="fi-row2"><span>' + esc(f.size) + '</span><span class="dirty-dot"></span><span>' + (dirty ? dirty + " 处已改" : allFields(f).length + " 字段") + '</span></span>' +
        '</span>' +
        '<span class="risk-bars lv-' + lv + '" title="风险 ' + score + '">' + bars + '</span>' +
      '</div>'
    );
  }).join("");
}

/* ---------------- 文档头部 ---------------- */
function renderDocHead() {
  const f = activeFile();
  if (!f) {
    els.docKicker.textContent = "NO FILE";
    els.docName.textContent = "未选择文件";
    els.docMeta.innerHTML = "";
    els.riskStrip.innerHTML = "";
    els.undoBtn.disabled = true;
    els.revertAllBtn.disabled = true;
    return;
  }
  const fields = allFields(f);
  const score = riskScore(f);
  const lv = riskLevel(score);
  const risks = openRisks(f);
  const high = risks.filter(function (r) { return r.level === "high"; });
  const writable = totalWritable(f);

  els.docKicker.textContent = f.cat + " · " + f.ext + " · " + f.size;
  els.docName.textContent = f.name;
  const metaParts = [esc(f.dim), fields.length + " 个字段", writable + " 个可写"];
  if (dirtyFields(f).length) metaParts.push(dirtyFields(f).length + " 处已修改");
  const badCount = dirtyInvalidFields(f).length;
  if (badCount) metaParts.push('<span class="meta-invalid">' + badCount + " 处格式不合规</span>");
  els.docMeta.innerHTML = metaParts.map(function (x) { return "<span>" + x + "</span>"; }).join("");

  const title = risks.length
    ? (high.length
        ? '<em>' + high.length + '</em> 项高风险 · 共 ' + risks.length + ' 项'
        : risks.length + ' 项待处理')
    : '<span style="color:var(--ok)">敏感项已全部处理</span>';
  const desc = risks.length
    ? (high.length ? high.map(function (r) { return r.title; }).join("、") : risks.map(function (r) { return r.title; }).join("、"))
    : "没有发现需要立即处理的风险字段。";

  els.riskStrip.innerHTML =
    '<div class="risk-score' + (score === 0 ? " is-clear" : "") + '" title="风险提示分 0–100：高危 32、中危 14、低危 5，按未处理项累加并封顶 100。分数越低越安全，仅作启发式提示。">' +
      '<div class="rs-line"><span class="num">' + score + '</span><span class="den">/100</span></div>' +
      '<div class="rs-cap">风险分 · 越低越安全<button class="rs-help" id="scoreHelp" title="风险提示分说明">?</button></div>' +
    '</div>' +
    '<div class="risk-gauge lv-' + lv + '">' +
      [1, 2, 3, 4, 5].map(function (i) {
        return '<i class="' + (i <= Math.ceil(score / 20) ? "on" : "") + '"></i>';
      }).join("") +
    '</div>' +
    '<div class="risk-copy"><div class="rc-title">' + title + '</div><div class="rc-desc">' + esc(desc) + '</div></div>' +
    '<button class="btn btn-ghost-danger" id="quickClear" title="清除所有可自动处理的敏感字段"' + (risks.some(function (r) { return r.fixable !== false; }) ? "" : " disabled") + '>' +
      '<svg class="ico"><use href="#i-shield"/></svg>一键清除</button>';

  els.undoBtn.disabled = history.length === 0;
  els.undoBtn.title = history.length ? "撤销最近一次修改 · 可撤销 " + history.length + " 步 (Ctrl+Z)" : "暂无可撤销的修改";
  els.revertAllBtn.disabled = dirtyFields(f).length === 0;
  animateScore(score);
}

/* ---------------- 主区域 ---------------- */
function matchQuery(f, q) {
  if (!q) return true;
  const s = q.toLowerCase();
  return (f.cn + " " + f.en + " " + f.key + " " + f.value).toLowerCase().indexOf(s) >= 0;
}

function passFilter(f, filter) {
  if (filter === "dirty") return isDirty(f);
  if (filter === "risk") return !!f.risk;
  if (filter === "editable") return f.write !== "locked";
  return true;
}

function renderMain() {
  const f = activeFile();
  if (!f) {
    els.mainScroll.innerHTML =
      '<div class="empty-state"><div class="es-mark"><svg class="ico"><use href="#i-doc"/></svg></div>' +
      '<h2>还没有文件</h2><p>拖入文件，或点击左侧的加号添加。<br>全部解析与写回都在本机完成，不会联网。</p></div>';
    return;
  }
  if (state.view === "timeline") return renderTimeline(f);
  if (state.view === "structure") return renderStructure(f);
  renderFields(f);
}

function renderFields(f) {
  const q = state.query.trim();
  let shown = 0;
  let html = "";

  f.groups.forEach(function (g, gi) {
    const fields = g.fields.filter(function (fl) {
      return passFilter(fl, state.filter) && matchQuery(fl, q);
    });
    if (!fields.length) return;
    shown += fields.length;
    const ckey = f.id + ":" + g.id;
    const collapsed = !q && state.collapsed.has(ckey);
    const groupRisks = fields.filter(function (x) { return x.risk === "high"; }).length;
    const groupRiskM = fields.filter(function (x) { return x.risk === "med"; }).length;

    html +=
      '<section class="group' + (collapsed ? " is-collapsed" : "") + '" data-group="' + g.id + '">' +
        '<div class="group-head" data-group="' + g.id + '">' +
          '<span class="group-num">' + String(gi + 1).padStart(2, "0") + '</span>' +
          '<span class="group-title">' + esc(g.title) + '</span>' +
          '<span class="group-en">' + esc(g.en) + '</span>' +
          '<span class="group-cat">' + esc(g.cat) + '</span>' +
          '<span class="group-meta">' +
            (groupRisks ? '<span class="gc risk-h">' + groupRisks + ' 高危</span>' : "") +
            (!groupRisks && groupRiskM ? '<span class="gc risk-m">' + groupRiskM + ' 中危</span>' : "") +
            '<span class="gc">' + fields.length + ' 字段</span>' +
            '<span class="group-chev"><svg class="ico"><use href="#i-chevron"/></svg></span>' +
          '</span>' +
        '</div>' +
        '<div class="group-body">' + fields.map(function (fl) { return fieldHTML(fl); }).join("") + '</div>' +
      '</section>';
  });

  if (!html) {
    html = '<div class="no-result"><div class="nr-title">没有匹配的字段</div>' +
      '<div class="nr-sub">尝试清空搜索词，或切换筛选条件</div></div>';
  }

  els.mainScroll.innerHTML = html;
}

function fieldHTML(fl) {
  const dirty = isDirty(fl);
  const editable = fl.write !== "locked";
  const vr = validateField(fl);
  const invalid = editable && !vr.ok;
  const valueText = String(fl.value || "").trim()
    ? '<span class="vtext' + (fl.mono ? " mono" : "") + '">' + esc(fl.value) + '</span>'
    : '<span class="vtext empty">未设置</span>';

  const tags = [];
  tags.push('<span class="tag write-' + fl.write + '">' +
    (fl.write === "locked" ? '<svg class="ico"><use href="#i-lock"/></svg>' : "") +
    WRITE_LABEL[fl.write] + '</span>');
  if (fl.risk) tags.push('<span class="tag risk-' + fl.risk + '">' + RISK_LABEL[fl.risk] + '</span>');
  if (dirty) tags.push('<span class="tag dirty">已修改</span>');
  if (invalid) tags.push('<span class="tag invalid" title="' + esc(vr.msg) + '">格式不合规</span>');

  return (
    '<div class="field' + (dirty ? " is-dirty" : "") + (invalid ? " is-invalid" : "") + '" data-key="' + fl.key + '">' +
      '<div class="f-label">' +
        '<div class="f-cn">' + esc(fl.cn) + '</div>' +
        '<div class="f-en">' + esc(fl.en) + '</div>' +
      '</div>' +
      '<div class="f-value-wrap">' +
        '<div class="f-value' + (editable ? " is-editable" : "") + (dirty ? " is-dirty-value" : "") + '" data-key="' + fl.key + '"' +
          (fl.tip ? ' title="' + esc(fl.tip) + '"' : "") + '>' +
          valueText +
          (editable ? '<button class="f-edit-btn" data-key="' + fl.key + '" title="编辑"><svg class="ico"><use href="#i-pencil"/></svg></button>' : "") +
        '</div>' +
        '<div class="f-tags">' + tags.join("") + '</div>' +
        (invalid ? '<div class="f-invalid-msg">' + esc(vr.msg) + '</div>' : "") +
      '</div>' +
    '</div>'
  );
}

function renderTimeline(f) {
  const rows = f.timeline || [];
  const suspects = rows.filter(function (r) { return r.suspect; }).length;
  const head =
    '<div class="tl-summary' + (suspects ? " is-warn" : "") + '">' +
      '<div class="tls-icon"><svg class="ico"><use href="#i-clock"/></svg></div>' +
      '<div><div class="tls-title">' + (suspects ? "发现 " + suspects + " 处时间偏差 · 仅供参考" : "内部时间与文件系统时间一致") + '</div>' +
      '<div class="tls-sub">' + esc(f.tlNote || "") + '</div></div>' +
    '</div>';

  const explain =
    '<div class="tl-explain">' +
      '<div class="tx-item"><span class="tx-k internal">内部时间</span>' +
        '<p>写在文件格式里的拍摄、创建或最后保存时间。随文件复制而保留，工具可以改写，更接近“文件自述”。</p></div>' +
      '<div class="tx-item"><span class="tx-k fs">文件系统时间</span>' +
        '<p>操作系统给文件记录的创建、修改、访问与 MFT 时间。换机器或复制后会变化，修改通常需要系统权限。</p></div>' +
      '<div class="tx-note"><b>为什么单独对照：</b>两者来源不同。出现明显偏差时，通常提示文件被复制、转存或时间被改过；这只是启发式提示，不是结论。</div>' +
    '</div>';

  const table =
    '<div class="tl-card">' +
      '<div class="tl-head"><span></span><span>时间节点</span><span>来源</span><span>时间</span><span>状态</span></div>' +
      rows.map(function (r) {
        return '<div class="tl-row src-' + r.src + (r.suspect ? " is-suspect" : "") + '">' +
          '<span class="tl-dot"></span>' +
          '<span class="tl-label">' + esc(r.label) + '<span class="tl-en">' + esc(r.en) + '</span></span>' +
          '<span class="tl-src">' + (r.src === "internal" ? "文档内部" : "文件系统") + '</span>' +
          '<span class="tl-date">' + esc(r.value) + '</span>' +
          '<span class="tl-flag ' + (r.suspect ? "warn" : "ok") + '">' + esc(r.flag || "—") + '</span>' +
        '</div>';
      }).join("") +
      '<div class="tl-note">' + esc(f.tlNote || "") + '</div>' +
    '</div>';

  els.mainScroll.innerHTML = head + explain + table;
}

function renderStructure(f) {
  els.mainScroll.innerHTML =
    '<div class="struct-card">' +
      '<div class="struct-head">' +
        '<svg class="ico"><use href="#i-code"/></svg>' +
        '<span>' + esc(f.ext) + ' · ' + esc(f.cat) + '</span>' +
        '<span class="grow"></span><span>只读视图</span>' +
      '</div>' +
      '<div class="struct-body">' +
        (f.structure || []).map(function (l) {
          return '<div class="st-line ' + (l.cls || "") + '" style="padding-left:' + (14 + l.d * 20) + 'px">' +
            '<span class="st-text">' + esc(l.t) + '</span>' +
            (l.note ? '<span class="st-note">' + esc(l.note) + '</span>' : "") +
          '</div>';
        }).join("") +
      '</div>' +
    '</div>';
}

function renderStatus() {
  const f = activeFile();
  const dirty = f ? dirtyFields(f).length : 0;
  const bad = f ? dirtyInvalidFields(f).length : 0;
  els.statusLeft.textContent = bad
    ? "有 " + bad + " 处格式不合规（可保存或返回修改）"
    : (dirty ? "有 " + dirty + " 处未保存修改" : "就绪");
  els.statusLeft.classList.toggle("is-invalid", bad > 0);
  els.statusFiles.textContent = state.files.length + " 个文件 · 当前 " + (f ? allFields(f).length : 0) + " 个字段";
}

function renderAll() {
  renderSidebar();
  renderDocHead();
  renderMain();
  renderInspector();
  renderStatus();
}

function animateView() {
  if (!els.mainScroll.animate) return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  els.mainScroll.animate(
    [{ opacity: .35, transform: "translateY(3px)" }, { opacity: 1, transform: "none" }],
    { duration: 170, easing: "ease-out" }
  );
}

function setActive(id) {
  state.activeId = id;
  renderAll();
  els.mainScroll.scrollTop = 0;
  animateView();
}

/* ---------------- 右侧检查器 ---------------- */
function renderInspector() {
  const batch = state.selected.size >= 2;
  els.inspTabs.style.display = batch ? "none" : "";
  els.savePanel.style.display = batch ? "none" : "";
  const f = activeFile();

  if (batch) {
    if (els.saveWarn) els.saveWarn.hidden = true;
    renderBatch();
    return;
  }
  if (!f) {
    els.changeCount.textContent = "0";
    els.riskCount.textContent = "0";
    els.inspBody.innerHTML = '<div class="insp-empty"><div class="ie-mark"><svg class="ico"><use href="#i-doc"/></svg></div>' +
      '<div class="ie-title">未选择文件</div><div class="ie-sub">从左侧队列选择一个文件</div></div>';
    return;
  }

  const changes = dirtyFields(f);
  const bad = dirtyInvalidFields(f);
  if (els.saveWarn) {
    els.saveWarn.hidden = bad.length === 0;
    els.saveWarn.innerHTML = bad.length
      ? '<svg class="ico"><use href="#i-alert"/></svg><span>' + bad.length + ' 个字段格式不合规，保存前请确认</span><button class="sw-link" id="saveWarnFix">返回修改</button>'
      : "";
  }
  const risks = openRisks(f);
  els.changeCount.textContent = changes.length;
  els.riskCount.textContent = risks.length;
  els.changeCount.classList.toggle("has", changes.length > 0);
  els.riskCount.classList.toggle("has", risks.length > 0);
  $$(".insp-tab", els.inspTabs).forEach(function (b) {
    b.classList.toggle("is-active", b.dataset.itab === state.inspTab);
  });

  if (state.inspTab === "changes") renderChanges(f, changes);
  else renderRisks(f);
}

function renderChanges(f, changes) {
  if (!changes.length) {
    els.inspBody.innerHTML = '<div class="insp-empty"><div class="ie-mark"><svg class="ico"><use href="#i-undo"/></svg></div>' +
      '<div class="ie-title">尚未修改任何字段</div><div class="ie-sub">点击字段值即可编辑。<br>所有改动会先汇总在这里，保存前不会写入文件。</div></div>';
    return;
  }
  els.inspBody.innerHTML = changes.map(function (c) {
    const fl = c.field;
    const vr = validateField(fl);
    const bad = !vr.ok;
    return '<div class="change-item' + (bad ? " ci-invalid" : "") + '" data-key="' + fl.key + '">' +
      '<div class="ci-top"><span class="ci-name">' + esc(fl.cn) + '</span>' +
        (bad ? '<span class="ci-badge">格式不合规</span>' : "") +
        '<button class="ci-undo" data-undo="' + fl.key + '" title="撤销此项"><svg class="ico"><use href="#i-undo"/></svg></button>' +
      '</div>' +
      '<div class="ci-old">' + (String(fl.original).trim() ? esc(fl.original) : "（空）") + '</div>' +
      '<div class="ci-new">' + (String(fl.value).trim() ? esc(fl.value) : "（已清空）") + '</div>' +
      (bad ? '<div class="ci-err">' + esc(vr.msg) + '</div>' : "") +
    '</div>';
  }).join("");
}

function renderRisks(f) {
  if (!f.risks || !f.risks.length) {
    els.inspBody.innerHTML = '<div class="insp-empty"><div class="ie-mark"><svg class="ico"><use href="#i-shield"/></svg></div>' +
      '<div class="ie-title">未发现风险字段</div><div class="ie-sub">该文件的元数据中没有明显的身份、位置或来源信息。</div></div>';
    return;
  }
  els.inspBody.innerHTML = f.risks.map(function (r) {
    const resolved = isRiskResolved(f, r);
    const fixable = r.fixable !== false;
    let action = "";
    if (resolved) {
      action = '<span class="ri-state done">✓ 已处理</span>';
    } else if (fixable) {
      action = '<button class="ri-act" data-risk="' + r.id + '">清除相关字段</button>';
    } else {
      action = '<span class="ri-state">需专业工具，仅提示</span>';
    }
    return '<div class="risk-item' + (resolved ? " is-resolved" : "") + '" data-risk-row="' + r.id + '">' +
      '<div class="ri-top"><span class="ri-dot ' + r.level + '"></span>' +
        '<span class="ri-title">' + esc(r.title) + '</span>' +
        '<span class="ri-lv ' + r.level + '">' + RISK_LABEL[r.level] + '</span></div>' +
      '<div class="ri-desc">' + esc(r.desc) + '</div>' +
      '<div class="ri-actions">' + action + '</div>' +
    '</div>';
  }).join("") +
  '<div class="risk-disclaimer">风险分为启发式提示：不同格式能读到的字段差异很大，结果仅供参考，不等于取证结论。分数越低越安全。</div>';
}

function batchHits(action) {
  let n = 0;
  state.files.forEach(function (f) {
    if (!state.selected.has(f.id)) return;
    allFields(f).forEach(function (fl) {
      if (fl.write !== "locked" && String(fl.value).trim() && action.match(fl)) n++;
    });
  });
  return n;
}

function renderBatch() {
  const files = state.files.filter(function (f) { return state.selected.has(f.id); });
  const highs = files.reduce(function (n, f) {
    return n + openRisks(f).filter(function (r) { return r.level === "high"; }).length;
  }, 0);

  const items = BATCH_ACTIONS.map(function (a) {
    const hits = a.disabled ? 0 : batchHits(a);
    const on = !a.disabled && hits > 0 && state.batchActions.has(a.id);
    return '<div class="batch-item' + (on ? " is-on" : "") + (a.disabled || (!hits && !a.disabled) ? " is-disabled" : "") + '" data-action="' + a.id + '">' +
      '<span class="batch-check"><svg class="ico"><use href="#i-check"/></svg></span>' +
      '<span><span class="bi-title">' + esc(a.title) +
        (!a.disabled ? '<span class="bi-hits">' + hits + ' 处</span>' : "") + '</span>' +
        '<span class="bi-desc">' + esc(a.desc) + '</span></span>' +
    '</div>';
  }).join("");

  els.inspBody.innerHTML =
    '<div class="batch-head">' +
      '<div class="bh-kicker">BATCH / ' + files.length + ' FILES</div>' +
      '<div class="bh-title">批量清洗</div>' +
      '<div class="bh-sub">已选 ' + files.length + ' 个文件 · ' + highs + ' 项高风险</div>' +
    '</div>' +
    '<div class="batch-list">' + items + '</div>' +
    '<div class="batch-foot">' +
      '<button class="btn btn-primary block" id="batchApply">应用到所选文件</button>' +
      '<button class="btn block" id="batchSaveBtn">保存所选文件</button>' +
    '</div>' +
    '<p class="batch-note">批量改动同样只作用于元数据块，不重新编码文件内容。厂商私有段等只读字段会自动跳过；文件系统时间需要系统权限。</p>';
}

function batchSaveAll() {
  const files = state.files.filter(function (f) {
    return state.selected.has(f.id) && dirtyFields(f).length > 0;
  });
  if (!files.length) { toast("没有需要保存的修改"); return; }
  let changes = 0, bad = 0;
  files.forEach(function (f) {
    const list = dirtyFields(f);
    changes += list.length;
    bad += dirtyInvalidFields(f).length;
  });
  const body = "<p>将直接覆盖 <b>" + files.length + "</b> 个文件，共写入 <b>" + changes + "</b> 个字段。</p>" +
    '<div class="notice warn"><svg class="ico"><use href="#i-alert"/></svg><div>覆盖前请确认这些文件没有被其它程序占用。' +
    (bad ? "其中 <b>" + bad + "</b> 个字段格式不合规，会按当前值原样写入。" : "") + "</div></div>";
  openConfirm("保存所选文件", body, "确认写入", async function () {
    closeModal();
    if (state.busy) return;
    state.busy = true;
    toast("正在写入 " + files.length + " 个文件…");
    let done = 0;
    const errors = [];
    for (const f of files) {
      try {
        const res = await window.api.save({
          srcPath: f.path,
          mode: "overwrite",
          changes: dirtyFields(f).map(function (c) { return { tag: c.field.key, value: c.field.value }; })
        });
        if (!res || res.canceled) continue;
        if (res.error) { errors.push(f.name + "：" + res.error); continue; }
        const nf = RealData.fromDescriptor(res.file);
        nf.id = f.id;
        const i = state.files.findIndex(function (x) { return x.id === f.id; });
        if (i >= 0) state.files[i] = nf;
        done++;
      } catch (e) {
        errors.push(f.name + "：" + (e && e.message ? e.message : e));
      }
    }
    state.busy = false;
    history = [];
    state.selected = new Set(files.map(function (f) { return f.id; }));
    state.activeId = files[0].id;
    renderAll();
    toast("已写入 " + done + " 个文件" + (errors.length ? " · " + errors.length + " 个失败" : ""));
    if (errors.length) {
      openModal("部分文件写入失败", '<div class="notice warn"><svg class="ico"><use href="#i-alert"/></svg><div>' +
        errors.map(esc).join("<br>") + "</div></div>", '<button class="btn btn-primary" data-modal-cancel>知道了</button>');
    }
  });
}

/* ---------------- 字段编辑 ---------------- */
let editingKey = null;

function fmtLabel(fl) {
  if (fl.type === "year") return "YYYY（四位年份）";
  if (fl.type === "date") return fl.fmt === "gps" ? "YYYY:MM:DD" : "YYYY-MM-DD";
  if (fl.fmt === "exif") return "YYYY:MM:DD HH:MM:SS";
  if (fl.fmt === "offset") return "YYYY-MM-DD HH:MM:SS ±HHmm";
  if (fl.fmt === "iso") return "YYYY-MM-DD HH:MM";
  return "YYYY-MM-DD HH:MM:SS";
}

function toEditorValue(fl) {
  const v = String(fl.value || "");
  if (fl.type === "year") {
    const m = v.match(/\d{4}/);
    return m ? m[0] : "";
  }
  const m = v.match(/^(\d{4})[-:](\d{2})[-:](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return "";
  const base = m[1] + "-" + m[2] + "-" + m[3];
  if (fl.type === "date") return base;
  return base + "T" + (m[4] || "00") + ":" + (m[5] || "00") + ":" + (m[6] || "00");
}

function fromEditorValue(fl, raw) {
  if (!raw) return "";
  if (fl.type === "year") return String(raw).slice(0, 4);
  const parts = String(raw).split("T");
  const d = parts[0].split("-");
  const t = (parts[1] || "00:00:00").split(":");
  const y = d[0], mo = d[1], da = d[2];
  const hh = t[0] || "00", mi = t[1] || "00", ss = t[2] || "00";
  if (fl.type === "date") return fl.fmt === "gps" ? y + ":" + mo + ":" + da : y + "-" + mo + "-" + da;
  if (fl.fmt === "exif") return y + ":" + mo + ":" + da + " " + hh + ":" + mi + ":" + ss;
  if (fl.fmt === "offset") {
    const m = String(fl.original || "").match(/([+-]\d{4})$/);
    return y + "-" + mo + "-" + da + " " + hh + ":" + mi + ":" + ss + " " + (m ? m[1] : "+0000");
  }
  if (fl.fmt === "iso") return y + "-" + mo + "-" + da + " " + hh + ":" + mi;
  return y + "-" + mo + "-" + da + " " + hh + ":" + mi + ":" + ss;
}

function buildActions() {
  const el = document.createElement("div");
  el.className = "f-editor-actions";
  el.innerHTML =
    '<button class="mini-btn danger" data-clear type="button">清空</button><span class="grow"></span>' +
    '<button class="mini-btn" data-cancel type="button">取消</button>' +
    '<button class="mini-btn primary" data-ok type="button">确定</button>';
  return el;
}

function beginEdit(key) {
  if (editingKey) return;
  const f = activeFile();
  const fl = fieldByKey(f, key);
  if (!f || !fl || fl.write === "locked") return;
  const row = $('.field[data-key="' + key + '"]', els.mainScroll);
  if (!row) return;
  const wrap = $(".f-value", row);
  if (!wrap) return;

  editingKey = key;
  wrap.innerHTML = "";
  wrap.classList.add("is-editing");
  const editor = document.createElement("div");
  editor.className = "f-editor";
  wrap.appendChild(editor);

  let done = false;
  function finish(save, value) {
    if (done) return;
    done = true;
    editingKey = null;
    if (save) {
      const changed = setFieldValue(f, fl, value);
      renderAll();
      if (changed) {
        const vr = validateValue(fl, value);
        toast(vr.ok ? "已记录修改：" + fl.cn : "格式不合规，已标记：" + fl.cn);
      }
    } else {
      renderAll();
    }
  }

  if (fl.type === "datetime" || fl.type === "date" || fl.type === "year") {
    const segs = dateSegs(fl);
    const inputs = {};
    const row = document.createElement("div");
    row.className = "dt-row";

    const src = String(fl.value || "").match(/(\d{4})[-:](\d{2})[-:](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    const init = {
      y: src ? src[1] : "",
      mo: src ? src[2] : "",
      d: src ? src[3] : "",
      h: src && src[4] ? src[4] : "00",
      mi: src && src[5] ? src[5] : "00",
      s: src && src[6] ? src[6] : "00"
    };

    segs.forEach(function (name, i) {
      if (i > 0) {
        const sep = document.createElement("span");
        sep.className = "dt-sep" + (name === "h" ? " dt-gap" : "");
        sep.textContent = name === "h" ? "" : (name === "mi" || name === "s" ? ":" : "-");
        row.appendChild(sep);
      }
      const inp = document.createElement("input");
      inp.className = "dt-seg " + name;
      inp.type = "text";
      inp.inputMode = "numeric";
      inp.maxLength = name === "y" ? 4 : 2;
      inp.dataset.len = String(inp.maxLength);
      inp.dataset.seg = name;
      inp.value = init[name] || "";
      inp.setAttribute("aria-label", { y: "年", mo: "月", d: "日", h: "时", mi: "分", s: "秒" }[name]);
      inp.autocomplete = "off";
      inputs[name] = inp;
      row.appendChild(inp);
    });

    const pick = document.createElement("button");
    pick.type = "button";
    pick.className = "dt-pick";
    pick.title = "从日历选择日期时间";
    pick.setAttribute("aria-label", "从日历选择日期时间");
    pick.innerHTML = '<svg class="ico"><use href="#i-calendar"/></svg>';
    const pickWrap = document.createElement("span");
    pickWrap.className = "dt-pick-wrap";
    pickWrap.appendChild(pick);
    row.appendChild(pickWrap);

    const hint = document.createElement("div");
    hint.className = "f-hint";
    hint.innerHTML = "写入格式：<code>" + fmtLabel(fl) + "</code>" +
      (fl.write === "repack" ? " · 保存时重新打包容器" : "") +
      (fl.write === "system" ? " · 写入需要系统权限" : "");

    const preview = document.createElement("div");
    preview.className = "f-preview";
    const error = document.createElement("div");
    error.className = "f-hint is-error";
    error.hidden = true;
    const actions = buildActions();
    editor.append(row, hint, preview, error, actions);

    const dateOnly = fl.type === "date" || fl.type === "year";
    const native = document.createElement("input");
    native.type = dateOnly ? "date" : "datetime-local";
    native.className = "dt-native";
    native.setAttribute("aria-label", "用日历选择日期时间");
    if (!dateOnly) native.step = "1";
    editor.insertBefore(native, hint);

    const okBtn = actions.querySelector("[data-ok]");

    function vals() {
      const o = {};
      segs.forEach(function (n) { o[n] = inputs[n].value.trim(); });
      return o;
    }
    function complete(v) {
      return segs.every(function (n) { return /^\d+$/.test(v[n]) && v[n].length > 0; });
    }
    function compose(v) {
      const p = {};
      segs.forEach(function (n) { p[n] = v[n].padStart(n === "y" ? 4 : 2, "0"); });
      let raw;
      if (fl.type === "year") raw = p.y;
      else if (fl.type === "date") raw = p.y + "-" + p.mo + "-" + p.d;
      else raw = p.y + "-" + p.mo + "-" + p.d + "T" + p.h + ":" + p.mi + ":" + (p.s || "00");
      return fromEditorValue(fl, raw);
    }
    function partsFrom(v) {
      return {
        y: Number(v.y || 0), mo: Number(v.mo || 0), d: Number(v.d || 0),
        h: Number(v.h || 0), mi: Number(v.mi || 0), s: Number(v.s || 0)
      };
    }
    function nativeValue(v) {
      if (!/^\d{4}$/.test(v.y || "")) return "";
      const mo = /^\d{2}$/.test(v.mo || "") ? v.mo : "01";
      const d = /^\d{2}$/.test(v.d || "") ? v.d : "01";
      return dateOnly
        ? v.y + "-" + mo + "-" + d
        : v.y + "-" + mo + "-" + d + "T" + (v.h || "00") + ":" + (v.mi || "00") + ":" + (v.s || "00");
    }
    function refresh() {
      const v = vals();
      const isComplete = complete(v);
      const errs = isComplete ? validateParts(partsFrom(v), fl) : [];
      const bad = !isComplete || errs.length > 0;

      Object.keys(inputs).forEach(function (n) {
        inputs[n].classList.toggle("is-error", errs.some(function (x) { return x.seg === n; }));
      });

      preview.innerHTML = isComplete
        ? "将写入：<b>" + esc(compose(v)) + "</b>"
        : '<span style="color:var(--faint)">填写完整后显示写入结果</span>';
      error.hidden = !bad;
      if (bad) {
        error.textContent = !isComplete
          ? "请填写完整的日期时间"
          : errs[0].msg + "。可修改后重试，或点“仍然保存”按原样写入。";
      }
      okBtn.disabled = !isComplete;
      okBtn.textContent = bad ? "仍然保存" : "确定";
      okBtn.classList.toggle("is-warn", bad && isComplete);
      native.value = nativeValue(v);
    }

    segs.forEach(function (name) {
      const inp = inputs[name];
      inp.addEventListener("input", function () {
        inp.value = inp.value.replace(/\D/g, "").slice(0, Number(inp.dataset.len));
        refresh();
        if (inp.value.length === Number(inp.dataset.len)) {
          const idx = segs.indexOf(name);
          if (idx >= 0 && segs[idx + 1]) inputs[segs[idx + 1]].focus();
        }
      });
      inp.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          e.preventDefault();
          if (!okBtn.disabled) finish(true, compose(vals()));
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        } else if (e.key === "Backspace" && !inp.value) {
          const idx = segs.indexOf(name);
          if (idx > 0) inputs[segs[idx - 1]].focus();
        }
      });
    });
    refresh();

    function closeNative(refocus) {
      row.style.display = "";
      if (refocus) inputs[segs[0]].focus();
      native.classList.remove("is-open");
    }

    pick.addEventListener("click", function () {
      native.value = nativeValue(vals());
      native.classList.add("is-open");
      native.focus();
      row.style.display = "none";
      void native.offsetWidth;
      try {
        if (native.showPicker) native.showPicker();
      } catch (err) {
        /* 不支持 showPicker 时，用户可直接操作已显示的日期控件 */
      }
    });

    native.addEventListener("change", function () {
      const m = native.value && native.value.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/);
      if (!m) { closeNative(true); return; }
      inputs.y.value = m[1];
      if (inputs.mo) inputs.mo.value = m[2];
      if (inputs.d) inputs.d.value = m[3];
      if (inputs.h) inputs.h.value = m[4] || "00";
      if (inputs.mi) inputs.mi.value = m[5] || "00";
      if (inputs.s) inputs.s.value = m[6] || "00";
      closeNative(true);
      refresh();
    });

    native.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeNative(true);
      }
    });

    actions.addEventListener("click", function (e) {
      if (e.target.closest("[data-clear]")) { finish(true, ""); return; }
      if (e.target.closest("[data-cancel]")) { finish(false); return; }
      if (e.target.closest("[data-ok]") && !okBtn.disabled) finish(true, compose(vals()));
    });

    editor.addEventListener("focusout", function (e) {
      if (editor.contains(e.relatedTarget)) return;
      const v = vals();
      if (!complete(v)) { finish(false); toast("日期未填写完整，已取消修改"); return; }
      if (validateParts(partsFrom(v), fl).length) {
        finish(false);
        toast("格式不合规，已取消修改，请重新编辑");
        return;
      }
      finish(true, compose(v));
    });

    inputs[segs[0]].focus();
    inputs[segs[0]].select();
    return;
  }

  if (fl.type === "number") {
    const input = document.createElement("input");
    input.className = "f-input";
    input.type = "number";
    input.step = "1";
    if (fl.min != null) input.min = String(fl.min);
    const m0 = String(fl.value || "").replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
    input.value = m0 ? m0[0] : "";

    const hint = document.createElement("div");
    hint.className = "f-hint";
    hint.textContent = "数字输入" + (fl.min != null ? " · 最小值 " + fl.min : "");
    const preview = document.createElement("div");
    preview.className = "f-preview";
    const error = document.createElement("div");
    error.className = "f-hint is-error";
    error.hidden = true;
    const actions = buildActions();
    editor.append(input, hint, preview, error, actions);

    const okBtn = actions.querySelector("[data-ok]");
    function refresh() {
      const raw = input.value;
      const n = Number(raw);
      const bad = raw !== "" && (!/^-?\d+(?:\.\d+)?$/.test(raw) || (fl.min != null && n < fl.min));
      input.classList.toggle("is-error", bad);
      error.hidden = !bad;
      if (bad) error.textContent = "请输入不小于 " + (fl.min != null ? fl.min : 0) + " 的数字。可修改后重试，或点“仍然保存”按原样写入。";
      preview.innerHTML = raw ? "将写入：<b>" + esc(String(n)) + "</b>" : "将清空该字段";
      okBtn.textContent = bad ? "仍然保存" : "确定";
      okBtn.classList.toggle("is-warn", bad);
    }
    input.addEventListener("input", refresh);
    refresh();

    actions.addEventListener("click", function (e) {
      if (e.target.closest("[data-clear]")) { finish(true, ""); return; }
      if (e.target.closest("[data-cancel]")) { finish(false); return; }
      if (e.target.closest("[data-ok]") && !okBtn.disabled) finish(true, input.value === "" ? "" : String(Number(input.value)));
    });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !okBtn.disabled) { e.preventDefault(); finish(true, input.value === "" ? "" : String(Number(input.value))); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    editor.addEventListener("focusout", function (e) {
      if (editor.contains(e.relatedTarget)) return;
      const raw = input.value;
      const n = Number(raw);
      const bad = raw !== "" && (!/^-?\d+(?:\.\d+)?$/.test(raw) || (fl.min != null && n < fl.min));
      if (bad) { finish(false); toast("格式不合规，已取消修改，请重新编辑"); return; }
      finish(true, raw === "" ? "" : String(n));
    });
    input.focus();
    input.select();
    return;
  }

  if (fl.type === "coord") {
    const input = document.createElement("input");
    input.className = "f-input";
    input.type = "number";
    input.step = "0.000001";
    input.min = String(fl.min);
    input.max = String(fl.max);
    const m = String(fl.value).match(/-?\d+(?:\.\d+)?/);
    input.value = m ? m[0] : "";

    const hint = document.createElement("div");
    hint.className = "f-hint";
    hint.textContent = "范围 " + fl.min + " ~ " + fl.max + " · 十进制度（WGS-84）";

    const preview = document.createElement("div");
    preview.className = "f-preview";
    const error = document.createElement("div");
    error.className = "f-hint is-error";
    error.hidden = true;
    const actions = buildActions();
    editor.append(input, hint, preview, error, actions);

    const okBtn = actions.querySelector("[data-ok]");
    function refresh() {
      const raw = input.value;
      const n = Number(raw);
      const bad = raw !== "" && (isNaN(n) || n < fl.min || n > fl.max);
      input.classList.toggle("is-error", bad);
      error.hidden = !bad;
      if (bad) error.textContent = "数值超出允许范围。可修改后重试，或点“仍然保存”按原样写入。";
      preview.innerHTML = raw ? "将写入：<b>" + esc(n.toFixed(6)) + "</b>" : "将清空该字段";
      okBtn.textContent = bad ? "仍然保存" : "确定";
      okBtn.classList.toggle("is-warn", bad);
    }
    input.addEventListener("input", refresh);
    refresh();

    actions.addEventListener("click", function (e) {
      if (e.target.closest("[data-clear]")) { finish(true, ""); return; }
      if (e.target.closest("[data-cancel]")) { finish(false); return; }
      if (e.target.closest("[data-ok]") && !okBtn.disabled) {
        finish(true, input.value === "" ? "" : Number(input.value).toFixed(6));
      }
    });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !okBtn.disabled) { e.preventDefault(); finish(true, input.value === "" ? "" : Number(input.value).toFixed(6)); }
      else if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    editor.addEventListener("focusout", function (e) {
      if (editor.contains(e.relatedTarget)) return;
      const raw = input.value;
      const n = Number(raw);
      if (raw !== "" && (isNaN(n) || n < fl.min || n > fl.max)) {
        finish(false);
        toast("数值超出允许范围，已取消修改，请重新编辑");
        return;
      }
      finish(true, raw === "" ? "" : n.toFixed(6));
    });
    input.focus();
    input.select();
    return;
  }

  if (fl.type === "enum") {
    const sel = document.createElement("select");
    sel.className = "f-input";
    const opts = (fl.options || []).slice();
    if (fl.value && opts.indexOf(fl.value) < 0) opts.unshift(fl.value);
    opts.forEach(function (o) {
      const op = document.createElement("option");
      op.value = o;
      op.textContent = o;
      if (o === fl.value) op.selected = true;
      sel.appendChild(op);
    });
    const hint = document.createElement("div");
    hint.className = "f-hint";
    hint.textContent = "从固定取值中选择，避免写入非法值";
    editor.append(sel, hint);
    sel.addEventListener("change", function () {
      if (!done) finish(true, sel.value);
    });
    sel.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    sel.addEventListener("blur", function () {
      if (!done) finish(false);
    });
    sel.focus();
    return;
  }

  const input = document.createElement("input");
  input.className = "f-input";
  input.type = "text";
  input.value = fl.value;
  input.spellcheck = false;
  editor.appendChild(input);

  let hintText = fl.rule ? "格式：" + RULE_HINT[fl.rule] : "";
  if (fl.write === "repack") hintText += (hintText ? " · " : "") + "保存时重新打包容器";
  if (hintText) {
    const hint = document.createElement("div");
    hint.className = "f-hint";
    hint.textContent = hintText;
    editor.appendChild(hint);
  }

  const error = document.createElement("div");
  error.className = "f-hint is-error";
  error.hidden = true;
  editor.appendChild(error);

  function refresh() {
    const vr = validateValue(fl, input.value);
    input.classList.toggle("is-error", !vr.ok);
    error.hidden = vr.ok;
    if (!vr.ok) error.textContent = vr.msg + "。可继续修改，或直接保存原样。";
  }
  input.addEventListener("input", refresh);
  refresh();

  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); finish(true, input.value); }
    else if (e.key === "Escape") { e.preventDefault(); finish(false); }
  });
  input.addEventListener("blur", function () { finish(true, input.value); });
  input.focus();
  input.select();
}

function clearRisk(f, id) {
  const r = (f.risks || []).find(function (x) { return x.id === id; });
  if (!r || r.fixable === false) return;
  let n = 0;
  r.keys.forEach(function (k) {
    const fl = fieldByKey(f, k);
    if (fl && fl.write !== "locked" && String(fl.value).trim()) {
      if (setFieldValue(f, fl, "")) n++;
    }
  });
  renderAll();
  if (n) toast("已清除 " + n + " 个字段：" + r.title);
}

function quickClear() {
  const f = activeFile();
  if (!f) return;
  const risks = openRisks(f).filter(function (r) { return r.fixable !== false; });
  let count = 0;
  const names = [];
  risks.forEach(function (r) {
    r.keys.forEach(function (k) {
      const fl = fieldByKey(f, k);
      if (fl && fl.write !== "locked" && String(fl.value).trim()) {
        count++;
        if (names.indexOf(fl.cn) < 0) names.push(fl.cn);
      }
    });
  });
  if (!count) { toast("没有可自动处理的字段"); return; }
  openConfirm(
    "清除敏感字段",
    "<p>将从 <b>" + esc(f.name) + "</b> 清空 <b>" + count + "</b> 个字段，涉及 " + risks.length + " 项风险提示：</p>" +
      '<div class="confirm-tags">' + names.map(function (n) { return "<span>" + esc(n) + "</span>"; }).join("") + "</div>" +
      '<div class="notice"><svg class="ico"><use href="#i-shield"/></svg>' +
        "<div>只清空元数据字段，不重新编码文件内容。之后可通过“撤销一步”逐项恢复。</div></div>",
    "确认清除",
    doQuickClear
  );
}

function doQuickClear() {
  const f = activeFile();
  if (!f) return;
  let cleared = 0;
  openRisks(f).forEach(function (r) {
    if (r.fixable === false) return;
    r.keys.forEach(function (k) {
      const fl = fieldByKey(f, k);
      if (fl && fl.write !== "locked" && String(fl.value).trim()) {
        if (setFieldValue(f, fl, "")) cleared++;
      }
    });
  });
  renderAll();
  toast(cleared ? "已清除 " + cleared + " 个敏感字段" : "没有可自动处理的字段");
}

function revertAll() {
  const f = activeFile();
  if (!f) return;
  const n = dirtyFields(f).length;
  if (!n) { toast("当前没有需要还原的修改"); return; }
  openConfirm(
    "还原全部修改",
    "<p>将丢弃当前文件的 <b>" + n + "</b> 处未保存修改。</p>" +
      '<div class="notice warn"><svg class="ico"><use href="#i-alert"/></svg>' +
        "<div>该操作会同时清空当前文件的撤销记录，无法再用“撤销一步”逐项恢复。</div></div>",
    "还原全部",
    function () {
      f.groups.forEach(function (g) {
        g.fields.forEach(function (fl) { fl.value = fl.original; });
      });
      history = history.filter(function (h) { return h.fileId !== f.id; });
      renderAll();
      toast("已还原全部修改");
    }
  );
}

/* ---------------- 弹窗 ---------------- */
let pendingSaveMode = "overwrite";
let pendingConfirm = null;

function openModal(title, body, foot) {
  els.modalTitle.textContent = title;
  els.modalBody.innerHTML = body;
  els.modalFoot.innerHTML = foot;
  els.modalWrap.hidden = false;
}

function openConfirm(title, body, label, onOk) {
  pendingConfirm = onOk;
  openModal(
    title,
    body,
    '<button class="btn" data-modal-cancel>取消</button>' +
      '<button class="btn btn-danger-solid" id="confirmGeneric">' + esc(label) + "</button>"
  );
}

function closeModal() {
  els.modalWrap.hidden = true;
}

function openScoreHelp() {
  const body =
    '<div class="score-explain">' +
      "<p>分数范围 <b>0–100</b>，<b>越低越安全</b>。0 表示当前能读到的字段里没有命中风险规则。</p>" +
      '<div class="score-formula">' +
        '<div class="high"><span>高危项</span><b>32</b></div>' +
        '<div class="med"><span>中危项</span><b>14</b></div>' +
        '<div class="low"><span>低危项</span><b>5</b></div>' +
      "</div>" +
      '<p class="muted">按未处理的风险项累加，封顶 100。清除或改写相关字段后，分数会实时下降。</p>' +
      '<div class="notice warn"><svg class="ico"><use href="#i-alert"/></svg>' +
        "<div>这是启发式提示，不是取证结论。不同格式能读到的字段差异很大，同一文件在不同工具里也可能显示不同字段。</div></div>" +
    "</div>";
  openModal("风险提示分说明", body, '<button class="btn btn-primary" data-modal-cancel>知道了</button>');
}

function openSaveModal(mode) {
  const f = activeFile();
  if (!f) return;
  const changes = dirtyFields(f);
  if (!changes.length) { toast("没有需要保存的修改"); return; }

  pendingSaveMode = mode || "overwrite";
  const dot = f.name.lastIndexOf(".");
  const base = dot > 0 ? f.name.slice(0, dot) : f.name;
  const ext = dot > 0 ? f.name.slice(dot) : "";
  const bad = changes
    .map(function (c) { return c.field; })
    .filter(function (fl) { return !validateField(fl).ok; });

  const badBlock = bad.length
    ? '<div class="save-invalid">' +
        '<div class="si-head"><svg class="ico"><use href="#i-alert"/></svg>' +
          '<span>' + bad.length + ' 个字段格式不合规</span></div>' +
        '<div class="si-list">' +
          bad.slice(0, 5).map(function (fl) {
            return '<div class="si-row"><b>' + esc(fl.cn) + '</b><span>' + esc(fl.value) + '</span>' +
              '<em>' + esc(validateField(fl).msg) + '</em></div>';
          }).join("") +
          (bad.length > 5 ? '<div class="si-more">还有 ' + (bad.length - 5) + ' 个…</div>' : "") +
        '</div>' +
        '<div class="si-hint">可以返回修改，也可以仍然保存 —— 不合规的值会原样写入，并在界面上持续标红。</div>' +
      '</div>'
    : "";

  const body = badBlock +
    '<div class="opt-list">' +
      '<div class="opt' + (pendingSaveMode === "overwrite" ? " is-on" : "") + '" data-opt="overwrite">' +
        '<span class="opt-radio"></span>' +
        '<span><span class="opt-title">覆盖原文件</span>' +
        '<span class="opt-desc">原位替换元数据块，图像 / 音视频数据保持不变。</span></span>' +
      '</div>' +
      '<div class="opt' + (pendingSaveMode === "copy" ? " is-on" : "") + '" data-opt="copy">' +
        '<span class="opt-radio"></span>' +
        '<span><span class="opt-title">另存为副本</span>' +
        '<span class="opt-desc">保留原文件不动，把修改后的元数据写入一份新副本。</span></span>' +
      '</div>' +
      '<div class="opt' + (pendingSaveMode === "json" ? " is-on" : "") + '" data-opt="json">' +
        '<span class="opt-radio"></span>' +
        '<span><span class="opt-title">仅导出元数据 JSON</span>' +
        '<span class="opt-desc">不写入任何文件，导出当前字段与风险摘要，便于归档或比对。</span></span>' +
      '</div>' +
    '</div>' +
    '<div class="form-row" id="copyRow"' + (pendingSaveMode === "copy" ? "" : " hidden") + '>' +
      '<label>副本文件名（保存时可修改）</label>' +
      '<input id="copyName" value="' + esc(base) + '_已修改' + esc(ext) + '">' +
    '</div>' +
    '<div class="notice"><svg class="ico"><use href="#i-shield"/></svg>' +
      '<div>确认后会写入磁盘：覆盖模式原位替换元数据块；另存模式会先复制一份，再写入副本。</div>' +
    '</div>' +
    '<div class="notice warn"><svg class="ico"><use href="#i-alert"/></svg>' +
      '<div>厂商私有段、数字签名与部分技术字段为只读；文件系统时间通过系统接口写入，需要相应权限。</div>' +
    '</div>';

  const foot =
    '<button class="btn"' + (bad.length ? ' data-goto-invalid' : ' data-modal-cancel') + '>' +
      (bad.length ? "返回修改" : "取消") + '</button>' +
    '<button class="btn btn-primary' + (bad.length ? " is-warn" : "") + '" id="confirmSave">' +
      (bad.length ? "仍然保存" : "确认保存") + '</button>';

  openModal("保存修改 · " + changes.length + " 个字段", body, foot);
}

function openBatchModal() {
  const files = state.files.filter(function (f) { return state.selected.has(f.id); });
  const acts = BATCH_ACTIONS.filter(function (a) {
    return !a.disabled && state.batchActions.has(a.id) && batchHits(a) > 0;
  });
  if (!acts.length) { toast("没有可应用的清理项"); return; }

  let hits = 0;
  files.forEach(function (f) {
    allFields(f).forEach(function (fl) {
      if (fl.write !== "locked" && String(fl.value).trim() && acts.some(function (a) { return a.match(fl); })) hits++;
    });
  });

  const body =
    '<div class="batch-summary">' +
      '<div class="bs-cell"><div class="bs-num">' + files.length + '</div><div class="bs-lbl">个文件</div></div>' +
      '<div class="bs-cell is-danger"><div class="bs-num">' + hits + '</div><div class="bs-lbl">个字段将被清空</div></div>' +
      '<div class="bs-cell"><div class="bs-num">' + acts.length + '</div><div class="bs-lbl">项清理规则</div></div>' +
    '</div>' +
    '<div class="opt-list">' + acts.map(function (a) {
      return '<div class="opt is-on" style="cursor:default"><span class="opt-radio"></span>' +
        '<span><span class="opt-title">' + esc(a.title) + '</span>' +
        '<span class="opt-desc">' + esc(a.desc) + '</span></span></div>';
    }).join("") + '</div>' +
    '<div class="notice"><svg class="ico"><use href="#i-shield"/></svg>' +
      '<div>只清空标签字段，不重新编码文件内容；只读字段会自动跳过。</div></div>';

  const foot =
    '<button class="btn" data-modal-cancel>取消</button>' +
    '<button class="btn btn-primary" id="confirmBatch">确认应用</button>';

  openModal("批量清洗 · " + files.length + " 个文件", body, foot);
}

async function confirmSave() {
  const f = activeFile();
  if (!f) return;
  const changes = dirtyFields(f);

  if (pendingSaveMode === "json") {
    const payload = {
      fileName: f.name,
      format: f.ext,
      path: f.path || null,
      exportedAt: new Date().toISOString(),
      fields: allFields(f).map(function (x) {
        return { group: x._gtitle, key: x.key, name: x.cn, value: x.value, write: x.write, risk: x.risk || null };
      })
    };
    const text = JSON.stringify(payload, null, 2);
    closeModal();
    const r = await window.api.exportJSON({ text: text, defaultName: f.name.replace(/\.[^.]+$/, "") + "_metadata.json" });
    toast(r && r.canceled ? "已取消导出" : "已导出元数据 JSON");
    return;
  }

  if (state.busy) return;
  state.busy = true;
  const btn = $("#confirmSave");
  if (btn) { btn.disabled = true; btn.textContent = "正在写入…"; }
  try {
    const res = await window.api.save({
      srcPath: f.path,
      mode: pendingSaveMode,
      copyName: (($("#copyName") || {}).value || "").trim(),
      changes: changes.map(function (c) { return { tag: c.field.key, value: c.field.value }; })
    });
    if (!res || res.canceled) { closeModal(); toast("已取消保存"); return; }
    if (res.error) {
      closeModal();
      openModal("保存失败", "<p>" + esc(res.error) + "</p>" +
        '<div class="notice warn"><svg class="ico"><use href="#i-alert"/></svg><div>文件没有被写入。可检查文件是否被占用，或换一个副本另存。</div></div>',
        '<button class="btn btn-primary" data-modal-cancel>知道了</button>');
      return;
    }
    const nf = RealData.fromDescriptor(res.file);
    if (pendingSaveMode === "copy") {
      state.files.unshift(nf);
      state.activeId = nf.id;
      state.selected = new Set([nf.id]);
    } else {
      nf.id = f.id;
      const i = state.files.findIndex(function (x) { return x.id === f.id; });
      if (i >= 0) state.files[i] = nf;
      state.activeId = nf.id;
      state.selected = new Set([nf.id]);
    }
    history = [];
    closeModal();
    renderAll();
    els.mainScroll.scrollTop = 0;
    toast("已写入 " + changes.length + " 个字段" + (pendingSaveMode === "copy" ? " · 已另存副本" : " · 已覆盖原文件"));
  } catch (e) {
    closeModal();
    toast("保存失败：" + (e && e.message ? e.message : e));
  } finally {
    state.busy = false;
  }
}

function confirmBatch() {
  const files = state.files.filter(function (f) { return state.selected.has(f.id); });
  const acts = BATCH_ACTIONS.filter(function (a) {
    return !a.disabled && state.batchActions.has(a.id) && batchHits(a) > 0;
  });
  let n = 0;
  files.forEach(function (f) {
    allFields(f).forEach(function (fl) {
      if (fl.write !== "locked" && String(fl.value).trim() && acts.some(function (a) { return a.match(fl); })) {
        if (setFieldValue(f, fl, "")) n++;
      }
    });
  });
  closeModal();
  renderAll();
  toast("已处理 " + files.length + " 个文件 · 清除 " + n + " 个字段");
}

/* ---------------- 通知 ---------------- */
let toastTimer = null;
function toast(msg) {
  els.toast.innerHTML = '<svg class="ico"><use href="#i-check"/></svg><span>' + esc(msg) + "</span>";
  els.toast.classList.add("is-show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { els.toast.classList.remove("is-show"); }, 2800);
}

/* ---------------- 主题 ---------------- */
function applyTheme(t) {
  state.theme = t;
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem("meta-theme", t); } catch (e) {}
}

function initTheme() {
  let t = null;
  try { t = localStorage.getItem("meta-theme"); } catch (e) {}
  if (!t) t = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  applyTheme(t);
}

/* ---------------- 导入文件 ---------------- */
async function openRealFiles() {
  if (state.busy) return;
  state.busy = true;
  try {
    const descs = await window.api.openFiles();
    ingestDescriptors(descs);
  } catch (e) {
    toast("打开失败：" + (e && e.message ? e.message : e));
  } finally {
    state.busy = false;
  }
}

function ingestDescriptors(descs) {
  if (!Array.isArray(descs) || !descs.length) return;
  const files = [];
  const errors = [];
  descs.forEach(function (d) {
    if (!d) return;
    if (d.kind === "error") { errors.push(d); return; }
    try { files.push(RealData.fromDescriptor(d)); } catch (e) { errors.push({ name: d.name, error: String(e.message || e) }); }
  });
  if (!files.length) {
    toast(errors.length ? "无法读取：" + errors[0].name + " · " + errors[0].error : "没有可读取的文件");
    return;
  }
  files.forEach(function (nf) {
    const i = state.files.findIndex(function (x) { return x.path === nf.path; });
    if (i >= 0) state.files.splice(i, 1);
  });
  state.files = files.concat(state.files);
  state.activeId = files[0].id;
  state.selected = new Set([files[0].id]);
  renderAll();
  els.mainScroll.scrollTop = 0;
  toast("已读取 " + files.length + " 个文件" + (errors.length ? " · " + errors.length + " 个失败" : ""));
  if (errors.length) console.warn("读取失败", errors);
}

async function readDropped(files) {
  const paths = Array.from(files || []).map(function (f) { return window.api.pathForFile(f); }).filter(Boolean);
  if (!paths.length) { toast("未能取得文件路径，请改用左侧加号选择文件"); return; }
  const descs = await window.api.readPaths(paths);
  ingestDescriptors(descs);
}

/* ---------------- 事件绑定 ---------------- */
function bindEvents() {
  $("#sideAddBtn").addEventListener("click", function () { openRealFiles(); });
  els.dropzone.addEventListener("click", function () { openRealFiles(); });

  els.themeBtn.addEventListener("click", function () {
    const root = document.documentElement;
    root.classList.add("theme-switching");
    applyTheme(state.theme === "dark" ? "light" : "dark");
    setTimeout(function () { root.classList.remove("theme-switching"); }, 220);
  });

  els.search.addEventListener("input", function () {
    state.query = els.search.value;
    renderMain();
  });

  $("#viewTabs").addEventListener("click", function (e) {
    const b = e.target.closest(".tab");
    if (!b) return;
    state.view = b.dataset.view;
    $$(".tab", $("#viewTabs")).forEach(function (x) { x.classList.toggle("is-active", x === b); });
    renderMain();
    els.mainScroll.scrollTop = 0;
    animateView();
  });

  $("#filters").addEventListener("click", function (e) {
    const b = e.target.closest(".filter");
    if (!b) return;
    state.filter = b.dataset.filter;
    $$(".filter", $("#filters")).forEach(function (x) { x.classList.toggle("is-active", x === b); });
    renderMain();
  });

  els.riskStrip.addEventListener("click", function (e) {
    if (e.target.closest("#scoreHelp")) { openScoreHelp(); return; }
    if (e.target.closest("#quickClear")) quickClear();
  });

  $("#revertAllBtn").addEventListener("click", function () { revertAll(); });
  els.undoBtn.addEventListener("click", undoStep);

  $("#saveBtn").addEventListener("click", function () { openSaveModal("overwrite"); });
  $("#saveAsBtn").addEventListener("click", function () { openSaveModal("copy"); });
  $("#saveWarn").addEventListener("click", function (e) {
    if (e.target.closest("#saveWarnFix")) gotoInvalid();
  });

  els.fileList.addEventListener("click", function (e) {
    const item = e.target.closest(".file-item");
    if (!item) return;
    const id = item.dataset.id;
    if (e.target.closest(".fi-check")) {
      if (state.selected.has(id)) state.selected.delete(id);
      else state.selected.add(id);
      state.activeId = id;
      renderAll();
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      state.selected.add(id);
    } else {
      state.selected = new Set([id]);
    }
    setActive(id);
  });

  $("#selectAllBtn").addEventListener("click", function () {
    state.selected = new Set(state.files.map(function (f) { return f.id; }));
    renderAll();
    if (state.files.length > 1) toast("已全选 " + state.files.length + " 个文件，可在右侧批量清洗");
  });
  $("#clearSelBtn").addEventListener("click", function () {
    state.selected = new Set();
    renderAll();
  });
  $("#removeBtn").addEventListener("click", function () {
    let ids = Array.from(state.selected);
    if (!ids.length && state.activeId) ids = [state.activeId];
    if (!ids.length) return;
    const targets = state.files.filter(function (f) { return ids.indexOf(f.id) >= 0; });
    openConfirm(
      "移除文件",
      "<p>将从当前工作区移除 <b>" + targets.length + "</b> 个文件：</p>" +
        '<div class="confirm-tags">' + targets.map(function (f) { return "<span>" + esc(f.name) + "</span>"; }).join("") + "</div>" +
        '<div class="notice"><svg class="ico"><use href="#i-folder"/></svg>' +
          "<div>只移出列表，不会删除磁盘上的原文件，也不会写入任何内容。</div></div>",
      "移除",
      function () {
        state.files = state.files.filter(function (f) { return ids.indexOf(f.id) < 0; });
        history = history.filter(function (h) { return ids.indexOf(h.fileId) < 0; });
        state.selected = new Set();
        state.activeId = state.files.length ? state.files[0].id : null;
        if (state.activeId) state.selected.add(state.activeId);
        renderAll();
        toast("已移除 " + targets.length + " 个文件");
      }
    );
  });

  els.inspTabs.addEventListener("click", function (e) {
    const b = e.target.closest(".insp-tab");
    if (!b) return;
    state.inspTab = b.dataset.itab;
    renderInspector();
  });

  els.inspBody.addEventListener("click", function (e) {
    const undo = e.target.closest("[data-undo]");
    if (undo) {
      const f = activeFile();
      const fl = fieldByKey(f, undo.dataset.undo);
      if (fl) { fl.value = fl.original; renderAll(); toast("已撤销该字段的修改"); }
      return;
    }
    const riskBtn = e.target.closest("[data-risk]");
    if (riskBtn) {
      clearRisk(activeFile(), riskBtn.dataset.risk);
      return;
    }
    const item = e.target.closest(".batch-item");
    if (item) {
      const a = BATCH_ACTIONS.find(function (x) { return x.id === item.dataset.action; });
      if (!a || a.disabled) return;
      if (state.batchActions.has(a.id)) state.batchActions.delete(a.id);
      else state.batchActions.add(a.id);
      renderInspector();
      return;
    }
    if (e.target.closest("#batchApply")) openBatchModal();
    else if (e.target.closest("#batchSaveBtn")) batchSaveAll();
  });

  els.mainScroll.addEventListener("click", function (e) {
    const gh = e.target.closest(".group-head");
    if (gh) {
      const f = activeFile();
      if (!f) return;
      const key = f.id + ":" + gh.dataset.group;
      if (state.collapsed.has(key)) state.collapsed.delete(key);
      else state.collapsed.add(key);
      renderMain();
      return;
    }
    const val = e.target.closest(".f-value.is-editable");
    if (val && !e.target.closest("input")) {
      beginEdit(val.dataset.key);
    }
  });

  $("#modalClose").addEventListener("click", closeModal);
  els.modalWrap.addEventListener("click", function (e) {
    if (e.target === els.modalWrap) closeModal();
  });
  els.modalFoot.addEventListener("click", function (e) {
    if (e.target.closest("[data-modal-cancel]")) { pendingConfirm = null; closeModal(); return; }
    if (e.target.closest("[data-goto-invalid]")) { pendingConfirm = null; gotoInvalid(); return; }
    if (e.target.closest("#confirmGeneric")) {
      const fn = pendingConfirm;
      pendingConfirm = null;
      closeModal();
      if (fn) fn();
      return;
    }
    if (e.target.closest("#confirmSave")) confirmSave();
    if (e.target.closest("#confirmBatch")) confirmBatch();
  });
  els.modalBody.addEventListener("click", function (e) {
    const opt = e.target.closest("[data-opt]");
    if (!opt) return;
    pendingSaveMode = opt.dataset.opt;
    $$(".opt", els.modalBody).forEach(function (x) { x.classList.toggle("is-on", x === opt); });
    const row = $("#copyRow");
    if (row) row.hidden = pendingSaveMode !== "copy";
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if (!els.modalWrap.hidden) { closeModal(); return; }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (!els.modalWrap.hidden) return;
      openSaveModal("overwrite");
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" &&
        !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      e.preventDefault();
      if (els.modalWrap.hidden) undoStep();
    }
    if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
      e.preventDefault();
      els.search.focus();
    }
  });

  ["dragenter", "dragover"].forEach(function (evt) {
    window.addEventListener(evt, function (e) {
      e.preventDefault();
      els.dropzone.classList.add("is-over");
    });
  });
  window.addEventListener("dragleave", function (e) {
    if (e.clientX <= 0 || e.clientY <= 0) els.dropzone.classList.remove("is-over");
  });
  window.addEventListener("drop", function (e) {
    e.preventDefault();
    els.dropzone.classList.remove("is-over");
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) readDropped(e.dataTransfer.files);
  });
}

/* ---------------- 启动 ---------------- */
if (!window.api || !window.api.isElectron) {
  document.body.innerHTML = '<div style="min-height:100vh;display:grid;place-items:center;background:#1F3A32;color:#F4F0E6;font-family:system-ui,sans-serif;text-align:center;line-height:2;padding:40px">' +
    '<div><div style="font-size:18px;font-weight:600;letter-spacing:.08em">元数据工作台</div>' +
    '<div style="margin-top:10px;color:#C8D6C9">此界面需要在桌面软件中运行，不能直接用浏览器打开。</div>' +
    '<div style="margin-top:6px;color:#9FB5A5">请双击 dist 目录下的“元数据工作台 1.0.0.exe”。</div></div></div>';
} else {
  initTheme();
  initFiles();
  bindEvents();
  renderAll();
  window.api.onInjected(function (descs) { ingestDescriptors(descs); });
}