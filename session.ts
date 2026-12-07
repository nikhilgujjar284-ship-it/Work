import { makeThumbDataUrl } from "../engine/thumb";
import { getDoc, getPagesByDoc, savePagesAndDoc, StorageError } from "../storage/db";
import { newPage } from "../storage/library";
import { uid, type DocRecord, type Orientation, type PageObject, type PageRecord, type PaperTemplate } from "../types";
import { PAGE_H, PAGE_W } from "../types";

export type SaveStatus = "saved" | "dirty" | "saving" | "error";

interface HistoryEntry {
  pageId: string;
  before: PageObject[];
  after: PageObject[];
}

const SAVE_DELAY = 500;
const HISTORY_LIMIT = 300;

/**
 * Owns the in-memory state of one document (notebook or PDF annotation layer):
 * pages, undo/redo, page operations and debounced autosave into IndexedDB.
 */
export class DocSession {
  doc: DocRecord;
  pages = new Map<string, PageRecord>();
  version = 0;
  status: SaveStatus = "saved";
  error: string | null = null;
  lastSaved = 0;

  private listeners = new Set<() => void>();
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private dirty = new Set<string>();
  private removed = new Set<string>();
  private dirtyDoc = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();
  private thumbPdf: import("pdfjs-dist").PDFDocumentProxy | null = null;

  constructor(doc: DocRecord, pages: PageRecord[]) {
    this.doc = doc;
    for (const p of pages) this.pages.set(p.id, p);
    // repair order if records and order disagree
    const known = new Set(doc.pageOrder);
    const missing = pages.filter((p) => !known.has(p.id));
    this.doc.pageOrder = doc.pageOrder.filter((id) => this.pages.has(id)).concat(missing.map((p) => p.id));
  }

  static async load(docId: string): Promise<DocSession | null> {
    const doc = await getDoc(docId);
    if (!doc) return null;
    const pages = await getPagesByDoc(docId);
    if (doc.kind === "notebook" && pages.length === 0) {
      const p = newPage(doc.id, doc.template, doc.orientation);
      pages.push(p);
      doc.pageOrder = [p.id];
    }
    return new DocSession(doc, pages);
  }

  setThumbPdf(pdf: import("pdfjs-dist").PDFDocumentProxy | null) {
    this.thumbPdf = pdf;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getVersion = () => this.version;

  private emit() {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  get ordered(): PageRecord[] {
    return this.doc.pageOrder.map((id) => this.pages.get(id)).filter(Boolean) as PageRecord[];
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  /* ---------------- edits ---------------- */

  private writeObjects(pageId: string, objects: PageObject[]) {
    const p = this.pages.get(pageId);
    if (!p) return;
    this.pages.set(pageId, { ...p, objects, updatedAt: Date.now() });
    this.markDirty(pageId);
    this.emit();
  }

  commit(pageId: string, before: PageObject[], after: PageObject[]) {
    this.undoStack.push({ pageId, before, after });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.writeObjects(pageId, after);
  }

  undo(): string | null {
    const e = this.undoStack.pop();
    if (!e) return null;
    this.redoStack.push(e);
    this.writeObjects(e.pageId, e.before);
    return e.pageId;
  }
  redo(): string | null {
    const e = this.redoStack.pop();
    if (!e) return null;
    this.undoStack.push(e);
    this.writeObjects(e.pageId, e.after);
    return e.pageId;
  }

  /* ------------- page operations (notebooks) ------------- */

  addPage(afterIndex: number, like?: PageRecord): PageRecord {
    const ref = like ?? this.ordered[afterIndex];
    const p = newPage(this.doc.id, ref?.template ?? this.doc.template, ref?.orientation ?? this.doc.orientation);
    p.paperColor = ref?.paperColor ?? "#ffffff";
    this.pages.set(p.id, p);
    const order = this.doc.pageOrder.slice();
    order.splice(afterIndex + 1, 0, p.id);
    this.doc = { ...this.doc, pageOrder: order };
    this.markDirty(p.id, true);
    this.emit();
    return p;
  }

  duplicatePage(pageId: string): PageRecord | null {
    const src = this.pages.get(pageId);
    if (!src) return null;
    const p: PageRecord = {
      ...src,
      id: uid(),
      updatedAt: Date.now(),
      objects: src.objects.map((o) => ({ ...o, id: uid() }) as PageObject),
    };
    this.pages.set(p.id, p);
    const order = this.doc.pageOrder.slice();
    order.splice(order.indexOf(pageId) + 1, 0, p.id);
    this.doc = { ...this.doc, pageOrder: order };
    this.markDirty(p.id, true);
    this.emit();
    return p;
  }

  deletePage(pageId: string): boolean {
    if (this.doc.pageOrder.length <= 1) return false;
    this.pages.delete(pageId);
    this.removed.add(pageId);
    this.dirty.delete(pageId);
    this.doc = { ...this.doc, pageOrder: this.doc.pageOrder.filter((i) => i !== pageId) };
    this.undoStack = this.undoStack.filter((e) => e.pageId !== pageId);
    this.redoStack = this.redoStack.filter((e) => e.pageId !== pageId);
    this.markDirty(null, true);
    this.emit();
    return true;
  }

  movePage(pageId: string, toIndex: number) {
    const order = this.doc.pageOrder.slice();
    const from = order.indexOf(pageId);
    if (from < 0) return;
    toIndex = Math.max(0, Math.min(order.length - 1, toIndex));
    if (from === toIndex) return;
    order.splice(from, 1);
    order.splice(toIndex, 0, pageId);
    this.doc = { ...this.doc, pageOrder: order };
    this.markDirty(null, true);
    this.emit();
  }

  setPaper(pageId: string, template: PaperTemplate, orientation: Orientation) {
    const p = this.pages.get(pageId);
    if (!p || p.pdfPage) return;
    const land = orientation === "landscape";
    this.pages.set(pageId, {
      ...p,
      template,
      orientation,
      width: land ? PAGE_H : PAGE_W,
      height: land ? PAGE_W : PAGE_H,
      updatedAt: Date.now(),
    });
    this.markDirty(pageId);
    this.emit();
  }

  rename(title: string) {
    const t = title.trim();
    if (!t || t === this.doc.title) return;
    this.doc = { ...this.doc, title: t };
    this.markDirty(null, true);
    this.emit();
  }

  setLink(linkedId: string | null) {
    this.doc = { ...this.doc, linkedId };
    this.markDirty(null, true);
    this.emit();
  }

  /* ---------------- persistence ---------------- */

  private markDirty(pageId: string | null, docToo = false) {
    if (pageId) this.dirty.add(pageId);
    if (docToo) this.dirtyDoc = true;
    this.status = "dirty";
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), SAVE_DELAY);
  }

  get hasUnsaved() {
    return this.status === "dirty" || this.status === "saving" || this.status === "error";
  }

  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.chain = this.chain.then(() => this.doFlush());
    return this.chain;
  }

  private async doFlush() {
    if (!this.dirty.size && !this.dirtyDoc && !this.removed.size) {
      if (this.status !== "error") this.status = "saved";
      this.emit();
      return;
    }
    const pageIds = [...this.dirty];
    const removed = [...this.removed];
    const hadDoc = this.dirtyDoc;
    this.dirty.clear();
    this.removed.clear();
    this.dirtyDoc = false;
    this.status = "saving";
    this.emit();
    try {
      const pages = pageIds.map((id) => this.pages.get(id)).filter(Boolean) as PageRecord[];
      let thumb = this.doc.thumb;
      const first = this.ordered[0];
      if (first && (pageIds.includes(first.id) || hadDoc || !thumb)) {
        thumb = await makeThumbDataUrl(first, 240, this.thumbPdf).catch(() => thumb);
      }
      const doc: DocRecord = {
        ...this.doc,
        thumb,
        updatedAt: Date.now(),
      };
      await savePagesAndDoc(pages, removed, doc);
      this.doc = { ...this.doc, thumb, updatedAt: doc.updatedAt };
      this.error = null;
      this.lastSaved = Date.now();
      this.status = this.dirty.size || this.dirtyDoc || this.removed.size ? "dirty" : "saved";
    } catch (e) {
      // keep the data marked dirty so nothing is lost; retry shortly
      pageIds.forEach((id) => this.dirty.add(id));
      removed.forEach((id) => this.removed.add(id));
      if (hadDoc) this.dirtyDoc = true;
      this.error = e instanceof StorageError ? e.message : "Could not save changes.";
      this.status = "error";
      if (!(e instanceof StorageError && e.quota)) {
        this.timer = setTimeout(() => void this.flush(), 3000);
      }
    }
    this.emit();
  }

  /** Open timestamp for the Recents list. */
  touchOpened() {
    this.doc = { ...this.doc, openedAt: Date.now() };
    this.markDirty(null, true);
  }
}
