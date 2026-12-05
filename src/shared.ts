import MarkdownIt from "markdown-it";
import { createNoteImage, type NoteImageContext } from "./note-images";

export const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;

// Markdown 禁用原始 HTML，避免笔记内容在启用 Node 的插件中执行脚本。
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
export function renderMarkdown(target: HTMLElement, text: string, images?: NoteImageContext) {
  target.innerHTML = text.trim()
    ? markdown.render(text)
    : '<p class="empty-note">还没有分析笔记</p>';
  for (const image of target.querySelectorAll("img"))
    image.replaceWith(createNoteImage(image.getAttribute("src") || "", image.alt, image.title, images));
}
export function bindLinks(
  target: HTMLElement,
  onError: (error: unknown) => void,
) {
  target.addEventListener("click", (event) => {
    const link = (event.target as Element).closest("a");
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute("href") || "";
    if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href))
      eagle.shell.openExternal(href).catch(onError);
  });
}
export function applyTheme(theme: string) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.dark = String(
    !["LIGHT", "LIGHTGRAY"].includes(theme) &&
      (theme !== "Auto" || eagle.app.isDarkColors()),
  );
}
export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
