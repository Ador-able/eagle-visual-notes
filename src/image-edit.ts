import { request } from "http";
import { promises as fs } from "fs";
import path from "path";
import os from "os";

export type ImageEdit = { degrees: number; mirrored: boolean; crop?: { x: number; y: number; width: number; height: number } };

// 动画标记位于像素数据之前，只读取容器块头。
export async function inspectImage(file: string, ext: string) {
  const handle = await fs.open(file, "r");
  try {
    const { size, mtimeMs: mtime } = await handle.stat();
    let animated = false;
    if (ext === "png" || ext === "webp") {
      const png = ext === "png";
      const header = Buffer.alloc(8);
      let offset = png ? 8 : 12;
      while (offset + 8 <= size) {
        if ((await handle.read(header, 0, 8, offset)).bytesRead !== 8) break;
        const type = header.toString("ascii", png ? 4 : 0, png ? 8 : 4);
        if (type === "acTL" || type === "ANIM") { animated = true; break; }
        if (["IDAT", "VP8 ", "VP8L"].includes(type)) break;
        const length = png ? header.readUInt32BE(0) : header.readUInt32LE(4);
        offset += 8 + length + (!png ? length % 2 : 4);
      }
    }
    return { mtime, animated };
  } finally { await handle.close(); }
}

// 翻转以当前画面的轴为准，保存时先镜像原图，再旋转。
export function transform(edit: ImageEdit, op: "flip" | "rotate", reverse: boolean): ImageEdit {
  if (op === "rotate") return { ...edit, degrees: (edit.degrees + (reverse ? 90 : 270)) % 360 };
  const halfTurn = (edit.degrees % 180 !== 0) !== reverse;
  return { ...edit, mirrored: !edit.mirrored, degrees: (edit.degrees + (halfTurn ? 180 : 0)) % 360 };
}

export function readRotationMode(): Promise<"preview" | "write"> {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port: 41595, path: "/api/application/info" }, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", part => { body += part; });
      res.on("error", reject);
      res.on("end", () => {
        try {
          const mode = JSON.parse(body).data?.preferences?.habits?.imageRotateMode;
          if (mode !== "preview" && mode !== "write") throw new Error("无法读取 Eagle 的旋转图片模式。");
          resolve(mode);
        } catch (error) { reject(error); }
      });
    });
    req.setTimeout(4000, () => req.destroy(new Error("读取 Eagle 旋转图片模式超时。")));
    req.on("error", reject);
    req.end();
  });
}

async function encodeImage(source: string, ext: string, edit: ImageEdit) {
  const bytes = await fs.readFile(source);
  const wasm = !edit.crop && /^jpe?g$/i.test(ext) ? undefined :
    await fs.readFile(path.join(eagle.plugin.path, "magick.wasm"));
  // Windows 宿主通过 eagleplugin: 加载页面，使用 Blob 启动本地 Worker。
  const script = await fs.readFile(path.join(eagle.plugin.path, "image-worker.js"), "utf8");
  const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  try {
    const worker = new Worker(url);
    try {
      return await new Promise<Uint8Array>((resolve, reject) => {
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.bytes);
        worker.onerror = event => reject(new Error(event.message || "无法启动图片编码器。"));
        worker.postMessage({ bytes, wasm, ext, edit }, wasm ? [bytes.buffer, wasm.buffer] : [bytes.buffer]);
      });
    } finally { worker.terminate(); }
  } finally { URL.revokeObjectURL(url); }
}

export async function writeImageEdit(item: EagleItem, library: string, edit: ImageEdit, copy: boolean, originalMtime: number) {
  if (library !== eagle.library.path) throw new Error("素材库已切换，请重新选择图片。");
  const source = item.filePath;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eagle-image-"));
  const output = path.join(dir, "image." + item.ext);
  try {
    // Eagle 完成替换或导入后才清理临时文件。
    await fs.writeFile(output, await encodeImage(source, item.ext.toLowerCase(), edit));
    const [live, stat] = await Promise.all([eagle.item.getById(item.id), fs.stat(source)]);
    if (library !== eagle.library.path || !live || live.isDeleted || live.filePath !== source || stat.mtimeMs !== originalMtime)
      throw new Error("原图已变化，请重新打开后再编辑。");
    if (copy) {
      const added = await eagle.item.addFromPath(output, { name: live.name, tags: live.tags, folders: live.folders, website: live.url });
      if (!added) throw new Error("Eagle 未能导入裁剪后的图片。");
      // 导入接口不接受评分，等新素材落库后补写。
      if (live.star > 0) {
        try {
          if (library !== eagle.library.path) throw new Error();
          const created = await eagle.item.getById(added);
          if (!created || library !== eagle.library.path) throw new Error();
          created.star = live.star;
          await created.save();
        } catch {
          throw new Error("裁剪副本已创建，评分未能同步。");
        }
      }
    } else if (await live.replaceFile(output) === false) {
      throw new Error("Eagle 未能替换原图。");
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
