import { isMedia } from "./shared";
import { serializeNote } from "./note-group";
import { needsSave, requireLibrary, type NoteDocument } from "./storage";

const prefix = "visual-notes-draft:";
const keys = new WeakMap<NoteDocument, string>();
type Draft = Pick<NoteDocument, "library" | "text" | "base" | "group" | "clearIds"> & { memberIds: string[] };

// 草稿只保护尚未同步的内容，完整写入 Eagle 后即清除。
export function storeDraft(doc: NoteDocument) {
  if (doc.choices.length) return;
  const key = keys.get(doc) || prefix + JSON.stringify([doc.library, doc.group?.id || doc.item.id]);
  keys.set(doc, key);
  if (!needsSave(doc)) {
    localStorage.removeItem(key);
    return;
  }
  const draft: Draft = {
    library: doc.library, text: doc.text, base: doc.base, group: doc.group,
    clearIds: doc.clearIds, memberIds: doc.members.map(item => item.id),
  };
  localStorage.setItem(key, JSON.stringify(draft));
}

export async function loadDraft(library: string, selected: EagleItem[]): Promise<NoteDocument | null> {
  if (!selected.length) return null;
  for (const key of Object.keys(localStorage).filter(key => key.startsWith(prefix))) {
    const draft: Draft = JSON.parse(localStorage.getItem(key)!);
    if (draft.library !== library || !selected.every(item => draft.memberIds.includes(item.id))) continue;
    const found = await eagle.item.get({ ids: draft.memberIds });
    requireLibrary(library);
    const members = draft.memberIds.map(id => found.find(item => item.id === id)).filter((item): item is EagleItem => !!item && isMedia(item));
    if (!members.length) return null;
    const annotation = serializeNote(draft.text, draft.group);
    if (!draft.clearIds.length && members.every(item => item.annotation === annotation)) {
      localStorage.removeItem(key);
      return null;
    }
    const doc: NoteDocument = {
      ...draft, members, item: members.find(item => item.id === selected[0].id) || members[0],
      syncRequired: true, choices: [], snapshot: JSON.stringify(members.map(item => [item.id, item.annotation || ""])),
    };
    keys.set(doc, key);
    return doc;
  }
  return null;
}
