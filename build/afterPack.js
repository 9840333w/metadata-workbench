/* electron-builder 打包完成后的钩子：在产物目录里做减法。
   dxcompiler.dll 是 Chromium 的 DirectX 着色器编译器（24.6MB），
   本应用只渲染 2D 界面用不到它，删掉不影响运行，纯粹是省磁盘和解压时间。 */
const fs = require("fs");
const path = require("path");

async function afterPack(context) {
  const target = path.join(context.appOutDir, "dxcompiler.dll");
  if (fs.existsSync(target)) {
    fs.unlinkSync(target);
    console.log("[afterPack] 已移除 dxcompiler.dll");
  }
}

module.exports = afterPack;
module.exports.default = afterPack;
