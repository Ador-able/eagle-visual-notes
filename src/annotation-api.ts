import { request } from "http";

// 只更新注释字段，由 Eagle 负责素材库写入。
export async function saveAnnotation(item: EagleItem, annotation: string) {
  // Eagle 按数据块解码请求，使用 JSON 转义避免中文被跨块截断。
  const body = JSON.stringify({ id: item.id, annotation })
    .replace(/[^\x00-\x7f]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
  await new Promise<void>((resolve, reject) => {
    const req = request({
      hostname: "127.0.0.1", port: 41595, path: "/api/item/update", method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
    }, response => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", chunk => { text += chunk; });
      response.on("error", reject);
      response.on("end", () => {
        try {
          const result = JSON.parse(text);
          if (response.statusCode !== 200 || result.status !== "success")
            throw new Error(typeof result.data === "string" ? result.data : `Eagle 返回 HTTP ${response.statusCode}`);
          if (result.data?.id !== item.id || result.data.annotation !== annotation)
            throw new Error("Eagle 返回的注释与待保存内容不一致。");
          resolve();
        } catch (error) { reject(error); }
      });
    });
    const timer = setTimeout(() => req.destroy(new Error("Eagle 注释保存超时，请重试或导出当前笔记。")), 15000);
    req.on("close", () => clearTimeout(timer));
    req.on("error", error => reject((error as NodeJS.ErrnoException).code === "ECONNREFUSED"
      ? new Error("无法连接 Eagle 注释保存接口（127.0.0.1:41595），请确认 Eagle 正常运行且端口未被占用。")
      : error));
    req.end(body);
  });
  item.annotation = annotation;
}
