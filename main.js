/* 元数据工作台 · Electron 主进程：本地读写文件元数据，不触碰文件正文 */
const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs/promises");
const fsSync = require("fs");
const { spawn } = require("child_process");
/* 依赖按需加载：exiftool-vendored 约 33MB（含 Perl 运行时），jszip、node-id3 也各有几百毫秒。
   放在模块顶层会阻塞 app.whenReady()，冷启动要多等 1.3 秒以上。
   改为第一次真正用到时才 require，启动阶段完全不为它们付费。 */
const _lazy = {};
function lazyRequire(key, loader) {
  if (!_lazy[key]) _lazy[key] = loader();
  return _lazy[key];
}
const getExiftool = () => lazyRequire("exiftool", () => require("exiftool-vendored").exiftool);
const getJSZip = () => lazyRequire("jszip", () => require("jszip"));
const getNodeID3 = () => lazyRequire("nodeId3", () => require("node-id3"));

const OFFICE_EXT = new Set(["docx", "xlsx", "pptx", "docm", "xlsm", "pptm"]);
const MP3_EXT = new Set(["mp3"]);
const SUPPORTED = [
  "jpg", "jpeg", "png", "tif", "tiff", "webp", "heic", "heif", "gif", "bmp",
  "mp4", "mov", "m4v", "m4a", "mp3", "wav", "flac", "ogg",
  "docx", "xlsx", "pptx", "docm", "xlsm", "pptm",
  "pdf", "doc", "xls", "ppt"
];

let win = null;

/* 预热 exiftool：首次调用要拉起 33MB 的 Perl 版 exiftool.exe 常驻进程（实测 230ms+），
   放到后台提前完成，用户第一次打开文件时就只剩 60ms 左右。
   延迟 2 秒启动，避开首屏渲染；冷缓存时它会占用主线程约 1 秒，只影响 IPC 响应。 */
let warmed = false;
function warmupExiftool() {
  if (warmed) return;
  warmed = true;
  setTimeout(() => {
    try {
      getExiftool().version().catch(() => {});
    } catch (e) { /* 预热失败不影响正常使用 */ }
  }, 2000);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 680,
    backgroundColor: "#F4F0E6",
    title: "元数据工作台 · 本地",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  win.loadFile("index.html");
  warmupExiftool();

  win.webContents.once("did-finish-load", async () => {
    const args = process.argv.slice(1).filter((p) => {
      try { return p && fsSync.existsSync(p) && fsSync.statSync(p).isFile(); } catch (e) { return false; }
    });
    if (args.length) {
      try {
        const descs = await readMany(args);
        win.webContents.send("files:injected", descs);
      } catch (e) { console.error("inject failed", e); }
    }
  });
}

app.whenReady().then(createWindow);
app.on("window-all-closed", async () => {
  try { if (_lazy.exiftool) await _lazy.exiftool.end(); } catch (e) {}
  app.quit();
});
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

/* ---------------- 工具 ---------------- */
function extOf(p) {
  const m = String(p).match(/\.([^.\\/]+)$/);
  return m ? m[1].toLowerCase() : "";
}

function kindOf(p) {
  const e = extOf(p);
  if (OFFICE_EXT.has(e)) return "office";
  if (MP3_EXT.has(e)) return "mp3";
  return "exif";
}

function plainValue(v) {
  if (v == null) return v;
  if (Array.isArray(v)) return v.map(plainValue);
  if (typeof v === "object") {
    if (typeof v.toISOString === "function" || (v.constructor && /ExifDateTime/.test(v.constructor.name))) {
      return v.toString();
    }
    if (v instanceof Date) return v.toISOString();
    return "（二进制数据）";
  }
  return v;
}

function plainTags(tags) {
  const out = {};
  Object.keys(tags || {}).forEach((k) => {
    if (/^(errors|warnings|invalidUtf8Bytes|zone|tz|tzSource|zoneSource)$/.test(k)) return;
    const v = plainValue(tags[k]);
    if (v == null || v === "（二进制数据）") return;
    out[k] = v;
  });
  return out;
}

function statInfo(st) {
  return {
    sizeBytes: st.size,
    birthtimeMs: st.birthtimeMs,
    mtimeMs: st.mtimeMs,
    atimeMs: st.atimeMs,
    mode: st.mode
  };
}

function decodeXml(s) {
  return String(s == null ? "" : s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

function encodeXml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function xmlText(xml, localName) {
  if (!xml) return "";
  const re = new RegExp("<(?:[\\w.-]+:)?" + localName + "\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?" + localName + ">", "i");
  const m = xml.match(re);
  return m ? decodeXml(m[1].replace(/<[^>]+>/g, "")) : "";
}

function setXmlText(xml, localName, value) {
  if (!xml) return xml;
  const re = new RegExp("(<(?:[\\w.-]+:)?" + localName + "\\b[^>]*>)([\\s\\S]*?)(</(?:[\\w.-]+:)?" + localName + ">)", "i");
  if (re.test(xml)) return xml.replace(re, (m, open, _old, close) => open + encodeXml(value) + close);
  const close = xml.lastIndexOf("</");
  if (close < 0) return xml;
  return xml.slice(0, close) + "<" + localName + ">" + encodeXml(value) + "</" + localName + ">" + xml.slice(close);
}

function toW3CDate(v) {
  const s = String(v || "").trim();
  if (!s) return "";
  const m = s.match(/^(\d{4})[-:](\d{2})[-:](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return s;
  return m[1] + "-" + m[2] + "-" + m[3] + "T" + (m[4] || "00") + ":" + (m[5] || "00") + ":" + (m[6] || "00") + "Z";
}

function displayW3C(v) {
  const s = String(v || "").trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? m[1] + "-" + m[2] + "-" + m[3] + " " + m[4] + ":" + m[5] : s;
}

/* ---------------- Office 读取 ---------------- */
const CORE_FIELDS = [
  ["title", ["title"]], ["subject", ["subject"]], ["creator", ["creator"]],
  ["keywords", ["keywords"]], ["description", ["description"]],
  ["lastModifiedBy", ["lastModifiedBy"]], ["revision", ["revision"]],
  ["created", ["created"]], ["modified", ["modified"]],
  ["category", ["category"]], ["contentStatus", ["contentStatus"]],
  ["version", ["version"]], ["language", ["language"]]
];
const APP_FIELDS = ["Application", "AppVersion", "Company", "Manager", "Pages", "Words",
  "Characters", "Lines", "Paragraphs", "Slides", "Notes", "TotalTime", "Template", "DocSecurity"];

async function readOffice(filePath) {
  const buf = await fs.readFile(filePath);
  const zip = await getJSZip().loadAsync(buf);
  const coreFile = zip.file("docProps/core.xml");
  const appFile = zip.file("docProps/app.xml");
  const customFile = zip.file("docProps/custom.xml");
  const coreXml = coreFile ? await coreFile.async("string") : "";
  const appXml = appFile ? await appFile.async("string") : "";
  const customXml = customFile ? await customFile.async("string") : "";

  const core = {};
  CORE_FIELDS.forEach(([key, tags]) => {
    for (const t of tags) {
      const v = xmlText(coreXml, t);
      if (v !== "") { core[key] = v; break; }
    }
  });
  if (core.created) core.created = displayW3C(core.created);
  if (core.modified) core.modified = displayW3C(core.modified);

  const app = {};
  APP_FIELDS.forEach((k) => {
    const v = xmlText(appXml, k);
    if (v !== "") app[k] = v;
  });

  const custom = {};
  const propRe = /<property\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/property>/gi;
  let m;
  while ((m = propRe.exec(customXml))) {
    const body = m[2].replace(/<[^>]+>/g, "");
    custom[decodeXml(m[1])] = decodeXml(body);
  }
  return { core, app, custom };
}

async function writeOffice(srcPath, destPath, changes) {
  const buf = await fs.readFile(srcPath);
  const zip = await getJSZip().loadAsync(buf);
  let coreXml = zip.file("docProps/core.xml") ? await zip.file("docProps/core.xml").async("string") : "";
  let appXml = zip.file("docProps/app.xml") ? await zip.file("docProps/app.xml").async("string") : "";
  let customXml = zip.file("docProps/custom.xml") ? await zip.file("docProps/custom.xml").async("string") : "";

  changes.forEach(({ tag, value }) => {
    const idx = tag.indexOf(":");
    const scope = idx > 0 ? tag.slice(0, idx) : "core";
    const key = idx > 0 ? tag.slice(idx + 1) : tag;
    if (scope === "core") {
      const map = { title: "title", subject: "subject", creator: "creator", keywords: "keywords",
        description: "description", lastModifiedBy: "lastModifiedBy", revision: "revision",
        category: "category", contentStatus: "contentStatus", version: "version", language: "language" };
      if (key === "created" || key === "modified") coreXml = setXmlText(coreXml, key, toW3CDate(value));
      else if (map[key]) coreXml = setXmlText(coreXml, map[key], value);
    } else if (scope === "app") {
      appXml = setXmlText(appXml, key, value);
    } else if (scope === "custom") {
      const re = new RegExp('(<property\\b[^>]*\\bname="' + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '"[^>]*>)([\\s\\S]*?)(</property>)', "i");
      customXml = customXml.replace(re, (mm, open, body, close) => {
        const next = body.replace(/(<[^>]+>)([^<]*)(<\/[^>]+>)/, (m2, a, _old, b) => a + encodeXml(value) + b);
        return open + (next === body ? encodeXml(value) : next) + close;
      });
    }
  });

  if (coreXml) zip.file("docProps/core.xml", coreXml);
  if (appXml) zip.file("docProps/app.xml", appXml);
  if (customXml) zip.file("docProps/custom.xml", customXml);
  const out = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  await fs.writeFile(destPath, out);
}

/* ---------------- MP3 读取/写入 ---------------- */
function readMp3(filePath) {
  const NodeID3 = getNodeID3();
  const tags = NodeID3.read(fsSync.readFileSync(filePath)) || {};
  const pick = ["title", "artist", "album", "year", "trackNumber", "genre", "composer",
    "copyright", "publisher", "albumArtist"];
  const out = {};
  pick.forEach((k) => {
    if (tags[k] != null && String(tags[k]).trim() !== "") out[k] = String(tags[k]);
  });
  if (tags.comment) out.comment = typeof tags.comment === "object" ? (tags.comment.text || "") : String(tags.comment);
  return out;
}

function writeMp3(destPath, changes) {
  const NodeID3 = getNodeID3();
  const existing = NodeID3.read(fsSync.readFileSync(destPath)) || {};
  const merged = {};
  ["title", "artist", "album", "year", "trackNumber", "genre", "composer", "copyright",
    "publisher", "albumArtist"].forEach((k) => {
    if (existing[k] != null) merged[k] = existing[k];
  });
  if (existing.comment) merged.comment = existing.comment;
  if (existing.image) merged.image = existing.image;

  changes.forEach(({ tag, value }) => {
    const key = tag.indexOf(":") > 0 ? tag.slice(tag.indexOf(":") + 1) : tag;
    if (key === "comment") {
      if (String(value).trim()) merged.comment = { language: "chi", text: String(value) };
      else delete merged.comment;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(merged, key) && String(value).trim() === "") delete merged[key];
    else merged[key] = String(value);
  });
  NodeID3.write(merged, destPath);
}

/* ---------------- 时间写入 ---------------- */
function parseDateLoose(v) {
  const s = String(v == null ? "" : v).trim();
  if (!s) return null;
  let iso = s.replace(/^(\d{4})[-:](\d{2})[-:](\d{2})/, "$1-$2-$3");
  if (/^\d{4}-\d{2}-\d{2}\s/.test(iso)) iso = iso.replace(" ", "T");
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

function setCreationTime(filePath, date) {
  if (process.platform !== "win32") return Promise.resolve();
  const safe = filePath.replace(/'/g, "''");
  const iso = date.toISOString();
  const script = "$d=[datetime]::Parse('" + iso + "',[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::RoundtripKind);" +
    "[System.IO.File]::SetCreationTime('" + safe + "',$d)";
  return new Promise((resolve) => {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
    p.on("exit", () => resolve());
    p.on("error", () => resolve());
  });
}

async function applyTimes(filePath, times) {
  const atime = times.FileAccessDate ? parseDateLoose(times.FileAccessDate) : null;
  const mtime = times.FileModifyDate ? parseDateLoose(times.FileModifyDate) : null;
  if (atime || mtime) {
    const st = await fs.stat(filePath);
    await fs.utimes(filePath, atime || st.atime, mtime || st.mtime);
  }
  if (times.FileCreateDate) {
    const c = parseDateLoose(times.FileCreateDate);
    if (c) await setCreationTime(filePath, c);
  }
}

/* ---------------- 读取入口 ---------------- */
async function readDescriptor(filePath) {
  const st = await fs.stat(filePath);
  const kind = kindOf(filePath);
  const out = {
    id: "f-" + Math.random().toString(36).slice(2, 9),
    path: filePath,
    name: path.basename(filePath),
    ext: extOf(filePath).toUpperCase(),
    kind,
    stat: statInfo(st)
  };
  if (kind === "office") {
    out.office = await readOffice(filePath);
  } else if (kind === "mp3") {
    out.mp3 = readMp3(filePath);
    const exiftool = getExiftool();
    try { out.tags = plainTags(await exiftool.read(filePath, { groupNames: true })); } catch (e) { out.tags = {}; }
  } else {
    const exiftool = getExiftool();
    out.tags = plainTags(await exiftool.read(filePath, { groupNames: true }));
  }
  return out;
}

async function readMany(paths) {
  const out = [];
  for (const p of paths) {
    try {
      out.push(await readDescriptor(p));
    } catch (e) {
      out.push({ id: "f-" + Math.random().toString(36).slice(2, 9), path: p, name: path.basename(p), ext: extOf(p).toUpperCase(), kind: "error", error: String(e && e.message || e), stat: { sizeBytes: 0 } });
    }
  }
  return out;
}

/* ---------------- 保存入口 ---------------- */
async function saveOne(payload) {
  const { srcPath, mode, changes, copyName } = payload;
  let destPath = srcPath;
  if (mode === "copy") {
    const dir = path.dirname(srcPath);
    const ext = path.extname(srcPath);
    const base = path.basename(srcPath, ext);
    const suggested = path.join(dir, copyName || (base + "_已修改" + ext));
    const picked = await dialog.showSaveDialog(win, {
      title: "另存为副本",
      defaultPath: suggested,
      filters: [{ name: path.extname(srcPath).slice(1).toUpperCase(), extensions: [ext.slice(1)] }]
    });
    if (picked.canceled || !picked.filePath) return { canceled: true };
    destPath = picked.filePath;
    await fs.copyFile(srcPath, destPath);
  }

  const timeKeys = {};
  const contentChanges = [];
  changes.forEach((c) => {
    if (/^File:(FileCreateDate|FileModifyDate|FileAccessDate)$/.test(c.tag)) timeKeys[c.tag.slice(5)] = c.value;
    else if (/^File:/.test(c.tag)) return;
    else contentChanges.push(c);
  });

  const kind = kindOf(srcPath);
  if (kind === "office") {
    await writeOffice(srcPath, destPath, contentChanges);
  } else if (kind === "mp3") {
    writeMp3(destPath, contentChanges);
  } else {
    const tags = {};
    contentChanges.forEach(({ tag, value }) => {
      tags[tag] = String(value).trim() === "" ? null : value;
      const base = tag.split(":").pop();
      if (base === "GPSLatitude" && String(value).trim() !== "") tags["EXIF:GPSLatitudeRef"] = Number(value) < 0 ? "S" : "N";
      if (base === "GPSLongitude" && String(value).trim() !== "") tags["EXIF:GPSLongitudeRef"] = Number(value) < 0 ? "W" : "E";
    });
    if (Object.keys(tags).length) {
      await getExiftool().write(destPath, tags, { writeArgs: ["-overwrite_original"] });
    }
  }
  if (Object.keys(timeKeys).length) await applyTimes(destPath, timeKeys);
  return { canceled: false, file: await readDescriptor(destPath), destPath, copied: mode === "copy" };
}

/* ---------------- IPC ---------------- */
ipcMain.handle("files:open", async () => {
  const res = await dialog.showOpenDialog(win, {
    title: "选择要查看元数据的文件",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "支持的文件", extensions: SUPPORTED }, { name: "全部文件", extensions: ["*"] }]
  });
  if (res.canceled || !res.filePaths.length) return [];
  return readMany(res.filePaths);
});

ipcMain.handle("files:read", async (_e, paths) => {
  if (!Array.isArray(paths) || !paths.length) return [];
  return readMany(paths);
});

ipcMain.handle("files:save", async (_e, payload) => {
  try {
    return await saveOne(payload);
  } catch (e) {
    return { error: String(e && e.message || e) };
  }
});

ipcMain.handle("files:exportJSON", async (_e, payload) => {
  const res = await dialog.showSaveDialog(win, {
    title: "导出元数据 JSON",
    defaultPath: payload.defaultName || "metadata.json",
    filters: [{ name: "JSON", extensions: ["json"] }]
  });
  if (res.canceled || !res.filePath) return { canceled: true };
  await fs.writeFile(res.filePath, payload.text, "utf8");
  return { canceled: false, path: res.filePath };
});

ipcMain.handle("app:reveal", async (_e, p) => {
  const { shell } = require("electron");
  shell.showItemInFolder(p);
});