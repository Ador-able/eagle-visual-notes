import {
  Editor, EditorStatus, rootCtx, editorViewCtx, editorViewOptionsCtx, serializerCtx,
} from "@milkdown/kit/core";
import {
  commonmark, inlineCodeKeymap, bulletListKeymap, orderedListKeymap,
  blockquoteKeymap, toggleStrongCommand, toggleEmphasisCommand,
  toggleInlineCodeCommand, wrapInHeadingCommand, turnIntoTextCommand,
  wrapInBulletListCommand, wrapInOrderedListCommand, wrapInBlockquoteCommand,
} from "@milkdown/kit/preset/commonmark";
import { gfm, strikethroughKeymap, toggleStrikethroughCommand } from "@milkdown/kit/preset/gfm";
import { history } from "@milkdown/kit/plugin/history";
import { clipboard } from "@milkdown/kit/plugin/clipboard";
import { cursor } from "@milkdown/kit/plugin/cursor";
import { Plugin, TextSelection } from "@milkdown/kit/prose/state";
import { keymap } from "@milkdown/kit/prose/keymap";
import { getMarkRange } from "@milkdown/kit/prose";
import { $prose, callCommand, replaceAll } from "@milkdown/kit/utils";
import { $ } from "./shared";
import { createNoteImage, type NoteImageContext } from "./note-images";
import type { Node } from "@milkdown/kit/prose/model";
import "@milkdown/kit/prose/view/style/prosemirror.css";
import "@milkdown/kit/prose/gapcursor/style/gapcursor.css";

export class RichNoteEditor {
  private editor: Editor;
  private replacing = false;
  private editable = true;
  private text = "";
  private changed = false;
  private images?: NoteImageContext;
  private linkDialog = $<HTMLDialogElement>("link-dialog");

  constructor(parent: HTMLElement, onChange: () => void) {
    // 输入只标记变化，保存或离开编辑器时再转换全文。
    const changes = $prose(() => new Plugin({
      view: () => ({
        update: (view, previous) => {
          if (this.replacing || view.state.doc.eq(previous.doc)) return;
          this.changed = true;
          onChange();
        },
      }),
    }));
    const shortcuts = $prose(() => keymap({ "Mod-k": () => this.link() }));
    this.editor = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, parent);
        ctx.set(editorViewOptionsCtx, {
          editable: () => this.editable,
          attributes: { class: "markdown", "aria-label": "渲染笔记编辑器", spellcheck: "false" },
          nodeViews: { image: node => this.imageView(node) },
          handleDOMEvents: { click: (_view, event) => {
            if (!(event.target as Element).closest("a")) return false;
            event.preventDefault();
            return true;
          } },
        });
        ctx.set(inlineCodeKeymap.key, { ToggleInlineCode: { shortcuts: "Mod-`" } });
        ctx.set(strikethroughKeymap.key, { ToggleStrikethrough: { shortcuts: "Mod-Shift-x" } });
        ctx.set(bulletListKeymap.key, { WrapInBulletList: { shortcuts: "Mod-Shift-8" } });
        ctx.set(orderedListKeymap.key, { WrapInOrderedList: { shortcuts: "Mod-Shift-7" } });
        ctx.set(blockquoteKeymap.key, { WrapInBlockquote: { shortcuts: "Mod-Shift-." } });
      })
      .use(commonmark).use(gfm).use(history).use(clipboard).use(cursor)
      .use(changes).use(shortcuts);
    $("link-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const href = $<HTMLInputElement>("link-url").value.trim();
      if (!href) return;
      const view = this.view;
      const { from, to, empty } = view.state.selection;
      const tr = view.state.tr;
      if (empty) tr.insertText("链接文字", from);
      const end = empty ? from + 4 : to;
      tr.addMark(from, end, view.state.schema.marks.link.create({ href }));
      tr.setSelection(TextSelection.between(tr.doc.resolve(from), tr.doc.resolve(end)));
      view.dispatch(tr);
      this.linkDialog.close();
      view.focus();
    });
    $("link-cancel").onclick = () => { this.linkDialog.close(); this.view.focus(); };
  }

  async create() { await this.editor.create(); }
  private imageView(node: Node) {
    const dom = createNoteImage(node.attrs.src, node.attrs.alt || "", node.attrs.title || "", this.images);
    // 节点视图只控制呈现，文档中始终保留原始引用。
    return { dom, ignoreMutation: () => true, stopEvent: () => dom instanceof HTMLButtonElement };
  }
  setImageContext(images: NoteImageContext) {
    this.images = images;
    // 更新视图而不重建文档，保留选区与撤销历史。
    if (this.editor.status === EditorStatus.Created)
      this.view.setProps({ nodeViews: { image: node => this.imageView(node) } });
  }
  get view() { return this.editor.ctx.get(editorViewCtx); }
  get hasFocus() { return this.editor.status === EditorStatus.Created && this.view.hasFocus(); }
  getText() {
    if (this.changed) {
      this.text = this.editor.ctx.get(serializerCtx)(this.view.state.doc);
      this.changed = false;
    }
    return this.text;
  }
  setText(text: string, reset = false) {
    if (!reset && text === this.text) return;
    this.linkDialog.close();
    this.replacing = true;
    try {
      // 重建文档会清空撤销历史，避免将上一张图片的内容撤销回来。
      this.editor.action(replaceAll(text, true));
      this.text = text;
      this.changed = false;
    } finally { this.replacing = false; }
  }
  setEditable(value: boolean) {
    if (value === this.editable) return;
    this.editable = value;
    if (this.editor.status === EditorStatus.Created)
      this.view.setProps({ editable: () => this.editable });
  }
  wrap(marker: string) {
    if (!this.editable) return;
    const command = {
      "**": toggleStrongCommand, "*": toggleEmphasisCommand,
      "~~": toggleStrikethroughCommand, "`": toggleInlineCodeCommand,
    }[marker]!;
    this.editor.action(callCommand(command.key));
    this.view.focus();
  }
  prefix(prefix: string) {
    if (!this.editable) return;
    if (prefix.startsWith("#"))
      this.editor.action(callCommand(wrapInHeadingCommand.key, prefix.trim().length));
    else {
      const command = { "- ": wrapInBulletListCommand, "1. ": wrapInOrderedListCommand,
        "> ": wrapInBlockquoteCommand, "": turnIntoTextCommand }[prefix]!;
      this.editor.action(callCommand(command.key));
    }
    this.view.focus();
  }
  link() {
    if (!this.editable) return false;
    const { $from } = this.view.state.selection;
    const range = getMarkRange($from, this.view.state.schema.marks.link);
    if (range && this.view.state.selection.empty)
      this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, range.from, range.to)));
    $<HTMLInputElement>("link-url").value = range?.mark.attrs.href || "https://";
    this.linkDialog.showModal();
    $<HTMLInputElement>("link-url").select();
    return true;
  }
}
