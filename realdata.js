/* 真实元数据 → 界面模型。运行在渲染进程，不访问文件系统。 */
(function () {
  "use strict";

  const GROUP_DEFS = [
    { id: "fsTime", title: "文件系统时间", en: "FILE SYSTEM TIME", cat: "系统", test: (g, tag) => g === "File" && /^File(Create|Modify|Access)Date$/.test(tag) },
    { id: "basic", title: "基础信息", en: "BASIC", cat: "系统", test: (g) => g === "File" },
    { id: "exif", title: "拍摄信息", en: "EXIF", cat: "显性", test: (g) => g === "EXIF" },
    { id: "gps", title: "位置信息", en: "GPS", cat: "显性", test: (g) => g === "GPS" },
    { id: "xmpDc", title: "文档属性", en: "XMP · DC", cat: "显性", test: (g) => g === "XMP-dc" },
    { id: "xmpXmp", title: "文档历史", en: "XMP · XMP", cat: "隐性", test: (g) => g === "XMP-xmp" },
    { id: "xmpPdf", title: "PDF 信息", en: "XMP · PDF", cat: "显性", test: (g) => g === "XMP-pdf" },
    { id: "xmpPs", title: "版权信息", en: "XMP · PHOTOSHOP", cat: "显性", test: (g) => g === "XMP-photoshop" },
    { id: "xmpIptc", title: "IPTC 扩展", en: "XMP · IPTC CORE", cat: "显性", test: (g) => g === "XMP-iptcCore" },
    { id: "xmp", title: "其他 XMP", en: "XMP", cat: "隐性", test: (g) => g.indexOf("XMP") === 0 },
    { id: "iptc", title: "IPTC 新闻元数据", en: "IPTC", cat: "显性", test: (g) => g === "IPTC" },
    { id: "qt", title: "音视频信息", en: "QUICKTIME", cat: "显性", test: (g) => g === "QuickTime" },
    { id: "pdf", title: "PDF 文档", en: "PDF", cat: "显性", test: (g) => g === "PDF" },
    { id: "png", title: "PNG 文本块", en: "PNG TEXT", cat: "显性", test: (g) => g === "PNG" },
    { id: "format", title: "格式信息", en: "FORMAT", cat: "隐性", test: (g) => /^(JFIF|MPEG|RIFF|ID3|FLAC|Ogg|WAV|GIF|BMP)$/.test(g) },
    { id: "derived", title: "派生信息", en: "COMPOSITE", cat: "隐性", test: (g) => g === "Composite", locked: true }
  ];

  const EXCLUDE_GROUPS = /^(ExifTool|MakerNotes|System|ZIP)$/;
  const EXCLUDE_TAGS = /^(Directory|FileName|FilePermissions|ExifToolVersion|SourceFile|Thumbnail|Preview|Picture|ImageData)$/;

  const LABELS = {
    FileSize: "文件大小", FileType: "文件类型", FileTypeExtension: "扩展名", MIMEType: "MIME 类型",
    ImageWidth: "宽度", ImageHeight: "高度", ImageSize: "图像尺寸", Megapixels: "像素数",
    EncodingProcess: "编码方式", BitsPerSample: "位深", ColorComponents: "颜色分量", YCbCrSubSampling: "色度采样",
    Make: "相机厂商", Model: "机型", LensModel: "镜头型号", LensMake: "镜头厂商", LensID: "镜头标识",
    SerialNumber: "相机序列号", InternalSerialNumber: "内部序列号", BodySerialNumber: "机身序列号",
    LensSerialNumber: "镜头序列号", CameraOwnerName: "相机所有者",
    DateTimeOriginal: "原始拍摄时间", CreateDate: "内部创建时间", ModifyDate: "内部修改时间",
    Artist: "作者", Copyright: "版权", ImageDescription: "图片描述", Software: "软件",
    UserComment: "用户注释", ExposureTime: "快门速度", FNumber: "光圈值", ISO: "感光度",
    FocalLength: "焦距", FocalLengthIn35mmFormat: "等效焦距", ExposureProgram: "曝光程序",
    ExposureMode: "曝光模式", WhiteBalance: "白平衡", MeteringMode: "测光模式", Flash: "闪光灯",
    Orientation: "方向", XResolution: "水平分辨率", YResolution: "垂直分辨率", ResolutionUnit: "分辨率单位",
    GPSLatitude: "纬度", GPSLongitude: "经度", GPSAltitude: "海拔", GPSDateStamp: "定位日期",
    GPSTimeStamp: "定位时间", GPSLatitudeRef: "纬度方向", GPSLongitudeRef: "经度方向",
    GPSAltitudeRef: "海拔基准", GPSCoordinates: "拍摄坐标", Location: "位置",
    Title: "标题", Subject: "主题", Description: "描述", Creator: "创建者", Keywords: "关键词",
    Rights: "使用权利", Label: "标签", Rating: "评分", City: "城市", Country: "国家",
    Province: "省份", CreatorTool: "创建工具", DocumentID: "文档标识", InstanceID: "实例标识",
    MetadataDate: "元数据修改时间", Author: "作者", Producer: "生成工具", About: "关于",
    Nickname: "昵称", OwnerName: "所有者", UsageTerms: "使用条款", WebStatement: "权利声明",
    Marked: "版权标记", Credit: "来源方", Source: "来源", CopyrightNotice: "版权声明",
    ObjectName: "对象名称", "Caption-Abstract": "说明文字", "By-line": "作者署名",
    "Province-State": "省/州", Comment: "注释", Comments: "注释",
    LastModifiedBy: "最后修改人", Revision: "修订次数", Company: "公司", Manager: "经理",
    Pages: "页数", Words: "字数", Characters: "字符数", Lines: "行数", Paragraphs: "段落数",
    Slides: "幻灯片数", Notes: "备注页数", TotalTime: "总编辑时间", Template: "模板",
    DocSecurity: "文档安全", Application: "应用程序", AppVersion: "应用版本",
    Duration: "时长", AudioBitrate: "音频码率", VideoFrameRate: "帧率", SampleRate: "采样率",
    ChannelMode: "声道模式", CompressorID: "压缩格式", MajorBrand: "品牌",
    Encoder: "编码器", Composer: "作曲", Album: "专辑", AlbumArtist: "专辑艺人",
    Genre: "流派", Track: "音轨号", Year: "年份", Publisher: "发行方", Band: "乐队",
    Language: "语言", Category: "类别", ContentStatus: "内容状态", Version: "版本",
    PDFVersion: "PDF 版本", PageCount: "页数", Linearized: "线性化", MediaBox: "页面尺寸",
    CreationTime: "创建时间", Disclaimer: "免责声明", Warning: "警告"
  };

  const DATE_TAG = /^(DateTimeOriginal|CreateDate|ModifyDate|CreationDate|DateCreated|CreationTime|MetadataDate|GPSDateStamp|TrackCreateDate|TrackModifyDate|MediaCreateDate|MediaModifyDate|FileCreateDate|FileModifyDate|FileAccessDate|Year|TDRC|Label)$/;
  const COORD_TAG = /^(GPSLatitude|GPSLongitude)$/;

  const EXIF_WRITABLE = /^(Make|Model|LensModel|LensMake|LensID|LensSerialNumber|SerialNumber|InternalSerialNumber|BodySerialNumber|CameraOwnerName|DateTimeOriginal|CreateDate|ModifyDate|Artist|Copyright|ImageDescription|Software|UserComment|ExposureTime|FNumber|ISO|FocalLength|FocalLengthIn35mmFormat|ExposureProgram|ExposureMode|WhiteBalance|MeteringMode|Flash|Orientation|XResolution|YResolution|ResolutionUnit|GPSLatitude|GPSLongitude|GPSAltitude|GPSDateStamp|GPSTimeStamp|GPSLatitudeRef|GPSLongitudeRef|GPSAltitudeRef)$/;
  const XMP_WRITABLE = /^(Title|Subject|Description|Creator|Keywords|Rights|CreateDate|ModifyDate|Label|Rating|City|Country|Province|CreatorTool|DocumentID|InstanceID|MetadataDate|Author|Producer|About|Nickname|OwnerName|UsageTerms|WebStatement|Marked|Credit|Source|CopyrightNotice|ObjectName|Caption-Abstract|By-line|Province-State)$/;
  const IPTC_WRITABLE = /^(ObjectName|Caption-Abstract|Keywords|By-line|CopyrightNotice|Credit|Source|City|Country|Province-State)$/;
  const QT_WRITABLE = /^(Title|Artist|Album|Comment|Composer|Genre|Encoder|CreateDate|ModifyDate|Make|Model|Software|GPSCoordinates|Location|CreationDate|ContentCreateDate)$/;
  const PDF_WRITABLE = /^(Title|Author|Subject|Keywords|Creator|Producer|CreateDate|ModifyDate|Trapped)$/;
  const PNG_WRITABLE = /^(Title|Author|Description|Copyright|CreationTime|Software|Disclaimer|Source|Warning|Comment)$/;

  function baseName(key) {
    const i = key.indexOf(":");
    return i >= 0 ? key.slice(i + 1) : key;
  }

  function formatSize(bytes) {
    if (!bytes && bytes !== 0) return "未知大小";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / 1024 / 1024).toFixed(1) + " MB";
  }

  function groupFor(key) {
    const g = key.indexOf(":") > 0 ? key.slice(0, key.indexOf(":")) : "";
    for (const d of GROUP_DEFS) if (d.test(g, baseName(key))) return d;
    return null;
  }

  function writeMode(key, ext) {
    const g = key.indexOf(":") > 0 ? key.slice(0, key.indexOf(":")) : "";
    const tag = baseName(key);
    if (g === "File") return /^File(Create|Modify|Access)Date$/.test(tag) ? "system" : "locked";
    if (g === "Composite" || /^(JFIF|MPEG|ZIP|ExifTool|MakerNotes)$/.test(g)) return "locked";
    if (g === "EXIF") return EXIF_WRITABLE.test(tag) ? "inline" : "locked";
    if (g.indexOf("XMP") === 0) return XMP_WRITABLE.test(tag) ? "inline" : "locked";
    if (g === "IPTC") return IPTC_WRITABLE.test(tag) ? "inline" : "locked";
    if (g === "QuickTime") return QT_WRITABLE.test(tag) ? "repack" : "locked";
    if (g === "PDF") return PDF_WRITABLE.test(tag) ? "repack" : "locked";
    if (g === "PNG") return PNG_WRITABLE.test(tag) ? "inline" : "locked";
    if (g === "GPS") return /^(GPSLatitude|GPSLongitude|GPSAltitude|GPSDateStamp)$/.test(tag) ? "inline" : "locked";
    return "locked";
  }

  function riskOf(key) {
    const tag = baseName(key);
    const g = key.indexOf(":") > 0 ? key.slice(0, key.indexOf(":")) : "";
    if (g === "GPS" || /^(GPSCoordinates|Location)$/.test(tag)) return "high";
    if (/^(Author|Creator|Artist|LastModifiedBy|OwnerName|Copyright|Rights|Company|Manager|Publisher|AlbumArtist|Composer|Band)$/i.test(tag)) return "med";
    if (/^(SerialNumber|InternalSerialNumber|BodySerialNumber|LensSerialNumber|CameraOwnerName)$/i.test(tag)) return "med";
    if (/^(Software|Encoder|CreatorTool|Application|Make|Model|LensModel|LensID)$/i.test(tag)) return "low";
    return null;
  }

  function dateFmt(tag, group, value) {
    if (tag === "GPSDateStamp") return "gps";
    if (tag === "Year" || tag === "TDRC" || /^\d{4}$/.test(String(value))) return "year";
    if (/^\d{4}[:-]\d{2}[:-]\d{2}$/.test(String(value))) return "gps";
    if (/^File(Create|Modify|Access)Date$/.test(tag)) return "full";
    if (/^\d{4}:\d{2}:\d{2}[ T]/.test(String(value))) return "exif";
    return "full";
  }

  function inferType(key, value) {
    const tag = baseName(key);
    const g = key.indexOf(":") > 0 ? key.slice(0, key.indexOf(":")) : "";
    const s = String(value);
    if (DATE_TAG.test(tag) || ((/^(CreateDate|ModifyDate|DateTimeOriginal)$/.test(tag)))) {
      if (/^0000/.test(s)) return "text";
      if (/^\d{4}$/.test(s)) return "year";
      if (tag === "Year" || tag === "TDRC") return "year";
      if (/^\d{4}[:-]\d{2}[:-]\d{2}$/.test(s)) return "date";
      return "datetime";
    }
    if (COORD_TAG.test(tag)) return "coord";
    if (typeof value === "number" || /^-?\d+(\.\d+)?$/.test(s) && /^(ISO|FNumber|ImageWidth|ImageHeight|Pages|Words|Characters|Lines|Paragraphs|Slides|Notes|Revision|Rating|Duration|SampleRate|VideoFrameRate|Megapixels)$/.test(tag)) return "number";
    return "text";
  }

  function makeField(key, value, group) {
    const tag = baseName(key);
    let type = inferType(key, value);
    const fmt = type === "datetime" || type === "date" || type === "year" ? dateFmt(tag, group.id, value) : null;
    let min = null, max = null;
    if (type === "coord") {
      if (/Latitude/.test(tag)) { min = -90; max = 90; }
      if (/Longitude/.test(tag)) { min = -180; max = 180; }
    }
    if (type === "number" && /^(ISO|Pages|Words|Characters|Lines|Paragraphs|Slides|Notes|Revision|Rating)$/.test(tag)) min = 0;
    return {
      key,
      cn: LABELS[tag] || tag,
      en: key,
      value: String(value),
      original: String(value),
      write: group.locked ? "locked" : writeMode(key, ""),
      risk: riskOf(key),
      type,
      fmt,
      min,
      max,
      mono: type === "datetime" || type === "date" || type === "year" || type === "number" || type === "coord",
      tip: ""
    };
  }

  function buildFromTags(desc) {
    const groups = [];
    const map = {};
    const tags = desc.tags || {};
    Object.keys(tags).forEach((key) => {
      const g = key.indexOf(":") > 0 ? key.slice(0, key.indexOf(":")) : "";
      if (EXCLUDE_GROUPS.test(g)) return;
      if (EXCLUDE_TAGS.test(baseName(key))) return;
      if (/^File:(Directory|FileName)$/.test(key)) return;
      if (/^0000/.test(String(tags[key]))) return;
      const def = groupFor(key);
      if (!def) return;
      if (!map[def.id]) {
        map[def.id] = { id: def.id, title: def.title, en: def.en, cat: def.cat, fields: [], locked: !!def.locked };
        groups.push(map[def.id]);
      }
      try {
        map[def.id].fields.push(makeField(key, tags[key], map[def.id]));
      } catch (e) {}
    });
    const order = {};
    GROUP_DEFS.forEach((d, i) => { order[d.id] = i; });
    groups.sort((a, b) => (order[a.id] != null ? order[a.id] : 99) - (order[b.id] != null ? order[b.id] : 99));
    groups.forEach((g) => { g.fields = g.fields.slice(0, 120); });
    return groups;
  }

  const CORE_DEFS = [
    ["title", "标题", "text"], ["subject", "主题", "text"], ["creator", "作者", "text"],
    ["keywords", "关键词", "text"], ["description", "描述", "text"],
    ["lastModifiedBy", "最后修改人", "text"], ["revision", "修订次数", "number"],
    ["created", "创建时间", "datetime"], ["modified", "最后修改时间", "datetime"],
    ["category", "类别", "text"], ["contentStatus", "内容状态", "text"],
    ["version", "版本", "text"], ["language", "语言", "text"]
  ];
  const APP_DEFS = [
    ["Application", "应用程序"], ["AppVersion", "应用版本"], ["Company", "公司"],
    ["Manager", "经理"], ["Pages", "页数"], ["Words", "字数"], ["Characters", "字符数"],
    ["Lines", "行数"], ["Paragraphs", "段落数"], ["Slides", "幻灯片数"], ["Notes", "备注页数"],
    ["TotalTime", "总编辑时间"], ["Template", "模板"], ["DocSecurity", "文档安全"]
  ];

  function buildOffice(desc) {
    const core = (desc.office && desc.office.core) || {};
    const app = (desc.office && desc.office.app) || {};
    const custom = (desc.office && desc.office.custom) || {};
    const groups = [];

    const gCore = { id: "officeCore", title: "文档属性", en: "docProps/core.xml", cat: "显性", fields: [] };
    CORE_DEFS.forEach(([key, cn, type]) => {
      if (core[key] == null || core[key] === "") return;
      const isNum = type === "number";
      const isDate = type === "datetime";
      gCore.fields.push({
        key: "core:" + key, cn, en: "core:" + key, value: String(core[key]), original: String(core[key]),
        write: "repack", risk: /^(creator|lastModifiedBy)$/.test(key) ? "med" : null,
        type: isNum ? "number" : (isDate ? "datetime" : "text"),
        fmt: isDate ? "iso" : null, min: isNum ? 0 : null, max: null,
        mono: isNum || isDate, tip: ""
      });
    });
    if (gCore.fields.length) groups.push(gCore);

    const gApp = { id: "officeApp", title: "扩展属性", en: "docProps/app.xml", cat: "隐性", fields: [] };
    APP_DEFS.forEach(([key, cn]) => {
      if (app[key] == null || app[key] === "") return;
      const isNum = /^(Pages|Words|Characters|Lines|Paragraphs|Slides|Notes|TotalTime|DocSecurity)$/.test(key);
      gApp.fields.push({
        key: "app:" + key, cn, en: "app:" + key, value: String(app[key]), original: String(app[key]),
        write: "repack", risk: /^(Company|Manager)$/.test(key) ? "med" : null,
        type: isNum ? "number" : "text", fmt: null, min: isNum ? 0 : null, max: null,
        mono: isNum, tip: ""
      });
    });
    if (gApp.fields.length) groups.push(gApp);

    const names = Object.keys(custom);
    if (names.length) {
      const gCustom = { id: "officeCustom", title: "自定义属性", en: "docProps/custom.xml", cat: "隐性", fields: [] };
      names.forEach((name) => {
        gCustom.fields.push({
          key: "custom:" + name, cn: name, en: "custom:" + name, value: String(custom[name]), original: String(custom[name]),
          write: "repack", risk: null, type: "text", fmt: null, min: null, max: null, mono: false, tip: ""
        });
      });
      groups.push(gCustom);
    }
    return groups;
  }

  const ID3_DEFS = [
    ["title", "标题"], ["artist", "艺术家"], ["album", "专辑"], ["year", "年份"],
    ["trackNumber", "音轨号"], ["genre", "流派"], ["comment", "注释"], ["composer", "作曲"],
    ["copyright", "版权"], ["publisher", "发行方"], ["albumArtist", "专辑艺人"]
  ];

  function buildMp3(desc) {
    const groups = buildFromTags(desc).filter((g) => g.id !== "format");
    const id3 = desc.mp3 || {};
    const g = { id: "id3", title: "ID3 标签", en: "ID3v2", cat: "显性", fields: [] };
    ID3_DEFS.forEach(([key, cn]) => {
      if (id3[key] == null || id3[key] === "") return;
      const isYear = key === "year";
      g.fields.push({
        key: "id3:" + key, cn, en: "ID3:" + key, value: String(id3[key]), original: String(id3[key]),
        write: "inline",
        risk: /^(artist|copyright|publisher|albumArtist|composer)$/.test(key) ? "med" : null,
        type: isYear ? "year" : "text", fmt: isYear ? "year" : null,
        min: null, max: null, mono: isYear, tip: ""
      });
    });
    if (g.fields.length) groups.unshift(g);
    return groups;
  }

  function dimOf(desc, groups) {
    const all = {};
    groups.forEach((g) => g.fields.forEach((f) => { all[f.key] = f.value; }));
    const w = all["File:ImageWidth"] || all["EXIF:ImageWidth"] || all["PNG:ImageWidth"];
    const h = all["File:ImageHeight"] || all["EXIF:ImageHeight"] || all["PNG:ImageHeight"];
    if (w && h) return w + " × " + h;
    const d = all["Composite:Duration"] || all["QuickTime:Duration"];
    if (d) return Math.round(Number(d)) + " s";
    return desc.kind === "office" ? "Office 文档" : (desc.kind === "mp3" ? "音频" : "—");
  }

  function buildRisks(desc, groups) {
    const risks = [];
    const fields = [];
    groups.forEach((g) => g.fields.forEach((f) => fields.push(f)));
    const pick = (re) => fields.filter((f) => re.test(baseName(f.key)) && String(f.value).trim()).map((f) => f.key);

    const gps = pick(/^(GPSLatitude|GPSLongitude|GPSAltitude|GPSDateStamp|GPSCoordinates|Location)$/i);
    if (gps.length) risks.push({ id: "gps", level: "high", title: "拍摄 / 地理位置", desc: "文件中包含坐标或位置信息，可能暴露拍摄地点、住址或常去场所。", keys: gps, fixable: true });

    const author = pick(/^(Author|Creator|Artist|LastModifiedBy|OwnerName|AlbumArtist|Composer|Band)$/i);
    const org = pick(/^(Company|Manager)$/i);
    if (author.length || org.length) risks.push({ id: "author", level: "med", title: "作者与组织信息", desc: "包含个人姓名、账号或公司信息，对外发送前建议确认是否需要。", keys: author.concat(org), fixable: true });

    const serial = pick(/^(SerialNumber|InternalSerialNumber|BodySerialNumber|LensSerialNumber|CameraOwnerName)$/i);
    if (serial.length) risks.push({ id: "serial", level: "med", title: "设备序列号", desc: "可关联到具体设备与所有者，容易在多份文件之间建立关联。", keys: serial, fixable: true });

    const personal = fields.filter((f) => /^(Description|Comment|UserComment|Keywords|Subject|Caption-Abstract)$/i.test(baseName(f.key)) && /(@|https?:\/\/|1[3-9]\d{9})/i.test(String(f.value))).map((f) => f.key);
    if (personal.length) risks.push({ id: "personal", level: "med", title: "备注中的联系方式 / 链接", desc: "说明或注释字段里出现了邮箱、电话或网址，可能带出额外身份信息。", keys: personal, fixable: true });

    const device = pick(/^(Make|Model|LensModel|Software|Encoder|CreatorTool|Application)$/i);
    if (device.length) risks.push({ id: "device", level: "low", title: "设备与软件指纹", desc: "机型、镜头或软件版本可用于推断设备和编辑链路，通常风险较低。", keys: device, fixable: true });

    const timeRisk = timeMismatch(desc, groups);
    if (timeRisk) risks.push(timeRisk);

    return risks;
  }

  function timeMismatch(desc, groups) {
    const all = {};
    groups.forEach((g) => g.fields.forEach((f) => { all[f.key] = f.value; }));
    const internal = all["EXIF:DateTimeOriginal"] || all["EXIF:CreateDate"] || all["QuickTime:CreateDate"] || all["XMP:CreateDate"] || all["core:created"] || "";
    const fsCreate = all["File:FileCreateDate"] || all["File:FileModifyDate"] || "";
    if (!internal || !fsCreate) return null;
    const a = Date.parse(internal.replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3").replace(" ", "T"));
    const b = Date.parse(fsCreate);
    if (isNaN(a) || isNaN(b)) return null;
    const diffH = Math.abs(a - b) / 3600000;
    if (diffH < 2) return null;
    return {
      id: "time", level: "med", title: "内部时间与文件系统时间不一致",
      desc: "两者相差约 " + Math.round(diffH) + " 小时，常见于跨时区保存、复制或转存；这只是启发式提示，不能据此下结论。",
      keys: [], fixable: false
    };
  }

  function buildTimeline(desc, groups) {
    const all = {};
    groups.forEach((g) => g.fields.forEach((f) => { all[f.key] = f; }));
    const rows = [];
    const findInternal = ["EXIF:DateTimeOriginal", "EXIF:CreateDate", "QuickTime:CreateDate", "QuickTime:CreationDate", "XMP:CreateDate", "XMP-dc:Date", "core:created", "PDF:CreateDate"];
    const findInternalMod = ["EXIF:ModifyDate", "QuickTime:ModifyDate", "XMP:ModifyDate", "core:modified", "PDF:ModifyDate"];
    const used = new Set();
    function addInternal(keys, label, en) {
      for (const k of keys) {
        if (all[k] && String(all[k].value).trim() && !used.has(k)) {
          used.add(k);
          rows.push({ label, en: baseName(k), src: "internal", value: String(all[k].value), flag: "—", suspect: false });
          return true;
        }
      }
      return false;
    }
    addInternal(findInternal, "内部创建 / 拍摄时间", "DateTimeOriginal");
    addInternal(findInternalMod, "内部修改时间", "ModifyDate");

    const fsDefs = [["File:FileCreateDate", "文件创建时间", "CreationTime"], ["File:FileModifyDate", "文件修改时间", "LastWriteTime"], ["File:FileAccessDate", "最后访问时间", "LastAccessTime"]];
    fsDefs.forEach(([k, label, en]) => {
      if (!all[k]) return;
      rows.push({ label, en, src: "fs", value: String(all[k].value), flag: "—", suspect: false });
    });

    const internalCreate = rows.find((r) => r.src === "internal" && /创建|拍摄/.test(r.label));
    const fsCreate = rows.find((r) => r.en === "CreationTime");
    const internalMod = rows.find((r) => r.src === "internal" && /修改/.test(r.label));
    const fsMod = rows.find((r) => r.en === "LastWriteTime");
    function flagPair(ir, fr) {
      if (!ir || !fr) return;
      const a = parseLoose(ir.value);
      const b = parseLoose(fr.value);
      if (a == null || b == null) return;
      const diff = (b - a) / 3600000;
      if (Math.abs(diff) >= 2) {
        ir.flag = "偏差 " + Math.abs(Math.round(diff)) + "h";
        fr.flag = Math.abs(Math.round(diff)) + "h 偏差";
        ir.suspect = true;
        fr.suspect = true;
      } else {
        ir.flag = "一致";
        fr.flag = "一致";
      }
    }
    flagPair(internalCreate, fsCreate);
    flagPair(internalMod, fsMod);

    let note = "";
    const suspect = rows.some((r) => r.suspect);
    if (suspect) {
      note = "内部时间与文件系统时间存在明显偏差，常见于跨时区保存、复制迁移或时间被修改。该判断只是启发式提示，不构成取证结论。";
    } else if (rows.length) {
      note = "已读取到的时间节点彼此接近。不同格式能提供的时间字段不同，空值不代表文件没有问题。";
    } else {
      note = "该文件没有可读的内部时间字段，只能显示文件系统时间。";
    }
    return { timeline: rows, tlNote: note };
  }

  function parseLoose(v) {
    const s = String(v || "").trim();
    if (!s) return null;
    const iso = s.replace(/^(\d{4})[-:](\d{2})[-:](\d{2})/, "$1-$2-$3").replace(" ", "T");
    const t = Date.parse(iso);
    return isNaN(t) ? null : t;
  }

  function buildStructure(desc, groups) {
    const lines = [];
    lines.push({ d: 0, t: desc.ext + " · " + desc.name, cls: "root", note: formatSize(desc.stat && desc.stat.sizeBytes) });
    groups.forEach((g) => {
      lines.push({ d: 1, t: g.title + " (" + g.fields.length + ")", cls: "group", note: g.en });
      g.fields.slice(0, 8).forEach((f) => {
        lines.push({ d: 2, t: baseName(f.key) + " = " + (String(f.value).length > 48 ? String(f.value).slice(0, 48) + "…" : f.value), cls: "", note: "" });
      });
      if (g.fields.length > 8) lines.push({ d: 2, t: "… 还有 " + (g.fields.length - 8) + " 个字段", cls: "dim", note: "" });
    });
    return lines;
  }

  function catOf(desc) {
    if (desc.kind === "office") return "文档";
    if (desc.kind === "mp3") return "音频";
    const ext = (desc.ext || "").toUpperCase();
    if (/^(JPG|JPEG|PNG|TIF|TIFF|WEBP|HEIC|HEIF|GIF|BMP)$/.test(ext)) return "图片";
    if (/^(MP4|MOV|M4V|M4A|WAV|FLAC|OGG)$/.test(ext)) return "音视频";
    if (/^(PDF|DOC|XLS|PPT)$/.test(ext)) return "文档";
    return "文件";
  }

  function fromDescriptor(desc) {
    const groups = desc.kind === "office" ? buildOffice(desc)
      : desc.kind === "mp3" ? buildMp3(desc)
      : buildFromTags(desc);
    const tl = buildTimeline(desc, groups);
    return {
      id: desc.id,
      path: desc.path,
      name: desc.name,
      ext: desc.ext,
      size: formatSize(desc.stat && desc.stat.sizeBytes),
      cat: catOf(desc),
      dim: dimOf(desc, groups),
      kind: desc.kind,
      stat: desc.stat,
      groups,
      risks: buildRisks(desc, groups),
      timeline: tl.timeline,
      tlNote: tl.tlNote,
      structure: buildStructure(desc, groups)
    };
  }

  window.RealData = {
    fromDescriptor,
    baseName,
    formatSize
  };
})();