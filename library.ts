import { loadPdf } from "../pdf/pdfjs";
import { makeThumbDataUrl } from "../engine/thumb";
import {
  PAGE_H,
  PAGE_W,
  PDF_UNIT,
  uid,
  type DocRecord,
  type FolderRecord,
  type Orientation,
  type PageRecord,
  type PaperTemplate,
} from "../types";
import {
  deleteDocData,
  deleteFolderRow,
  getBlob,
  getDoc,
  getPagesByDoc,
  listDocs,
  listFolders,
  putBlob,
  putDoc,
  putFolder,
  putManyPages,
} from "./db";

export function newPage(docId: string, template: PaperTemplate, orientation: Orientation): PageRecord {
  const land = orientation === "landscape";
  return {
    id: uid(),
    docId,
    template,
    orientation,
    width: land ? PAGE_H : PAGE_W,
    height: land ? PAGE_W : PAGE_H,
    paperColor: "#ffffff",
    objects: [],
    updatedAt: Date.now(),
  };
}

export async function loadLibrary() {
  const [docs, folders] = await Promise.all([listDocs(), listFolders()]);
  return { docs, folders };
}

export async function createNotebook(opts: {
  title: string;
  folderId: string | null;
  template: PaperTemplate;
  orientation: Orientation;
  linkedId?: string | null;
}): Promise<DocRecord> {
  const now = Date.now();
  const id = uid();
  const page = newPage(id, opts.template, opts.orientation);
  const doc: DocRecord = {
    id,
    kind: "notebook",
    title: opts.title.trim() || "Untitled notebook",
    folderId: opts.folderId,
    createdAt: now,
    updatedAt: now,
    openedAt: now,
    pageOrder: [page.id],
    template: opts.template,
    orientation: opts.orientation,
    linkedId: opts.linkedId ?? null,
  };
  doc.thumb = await makeThumbDataUrl(page).catch(() => undefined);
  await putManyPages([page]);
  await putDoc(doc);
  return doc;
}

export async function createFolder(name: string, parentId: string | null): Promise<FolderRecord> {
  const now = Date.now();
  const f: FolderRecord = { id: uid(), name: name.trim() || "New folder", parentId, createdAt: now, updatedAt: now };
  await putFolder(f);
  return f;
}

export async function renameFolder(f: FolderRecord, name: string) {
  await putFolder({ ...f, name: name.trim() || f.name, updatedAt: Date.now() });
}

export async function renameDoc(d: DocRecord, title: string) {
  await putDoc({ ...d, title: title.trim() || d.title, updatedAt: Date.now() });
}

export async function moveDoc(d: DocRecord, folderId: string | null) {
  await putDoc({ ...d, folderId });
}

export async function importPdf(file: File, folderId: string | null): Promise<DocRecord> {
  const buf = await file.arrayBuffer();
  const pdf = await loadPdf(buf).catch(() => {
    throw new Error("This file could not be opened as a PDF.");
  });
  const now = Date.now();
  const id = uid();
  const blobId = uid();
  const pages: PageRecord[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const p = await pdf.getPage(n);
    const vp = p.getViewport({ scale: PDF_UNIT });
    pages.push({
      id: uid(),
      docId: id,
      template: "blank",
      orientation: vp.width > vp.height ? "landscape" : "portrait",
      width: vp.width,
      height: vp.height,
      paperColor: "#ffffff",
      objects: [],
      pdfPage: n,
      updatedAt: now,
    });
  }
  const title = file.name.replace(/\.pdf$/i, "") || "Imported PDF";
  const doc: DocRecord = {
    id,
    kind: "pdf",
    title,
    folderId,
    createdAt: now,
    updatedAt: now,
    openedAt: now,
    pageOrder: pages.map((p) => p.id),
    template: "blank",
    orientation: pages[0].orientation,
    pdfBlobId: blobId,
    bytes: file.size,
  };
  doc.thumb = await makeThumbDataUrl(pages[0], 240, pdf).catch(() => undefined);
  await putBlob(blobId, new Blob([buf], { type: "application/pdf" }));
  await putManyPages(pages);
  await putDoc(doc);
  pdf.destroy();
  return doc;
}

/** Make sure a PDF has a linked notes notebook (created on demand). */
export async function ensureLinkedNotebook(pdfDoc: DocRecord): Promise<DocRecord> {
  if (pdfDoc.linkedId) {
    const existing = await getDoc(pdfDoc.linkedId);
    if (existing) return existing;
  }
  const nb = await createNotebook({
    title: `${pdfDoc.title} – Notes`,
    folderId: pdfDoc.folderId,
    template: "ruled",
    orientation: "portrait",
    linkedId: pdfDoc.id,
  });
  await putDoc({ ...pdfDoc, linkedId: nb.id });
  return nb;
}

async function copyDoc(src: DocRecord, titleSuffix: string, folderId: string | null, linkedId?: string | null) {
  const pages = await getPagesByDoc(src.id);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const newId = uid();
  const blobMap = new Map<string, string>();
  const cloneBlob = async (bid: string) => {
    if (blobMap.has(bid)) return blobMap.get(bid)!;
    const nid = uid();
    const b = await getBlob(bid);
    if (b) await putBlob(nid, b);
    blobMap.set(bid, nid);
    return nid;
  };
  const newPages: PageRecord[] = [];
  const order: string[] = [];
  for (const pid of src.pageOrder) {
    const p = byId.get(pid);
    if (!p) continue;
    const objects = [];
    for (const o of p.objects) {
      if (o.type === "image") objects.push({ ...o, id: uid(), blobId: await cloneBlob(o.blobId) });
      else objects.push({ ...o, id: uid() });
    }
    const np: PageRecord = { ...p, id: uid(), docId: newId, objects: objects as PageRecord["objects"] };
    newPages.push(np);
    order.push(np.id);
  }
  const now = Date.now();
  const doc: DocRecord = {
    ...src,
    id: newId,
    title: src.title + titleSuffix,
    folderId,
    createdAt: now,
    updatedAt: now,
    openedAt: now,
    pageOrder: order,
    linkedId: linkedId === undefined ? src.linkedId : linkedId,
    pdfBlobId: src.pdfBlobId ? await cloneBlob(src.pdfBlobId) : undefined,
  };
  await putManyPages(newPages);
  await putDoc(doc);
  return doc;
}

export async function duplicateDoc(src: DocRecord): Promise<DocRecord> {
  // duplicates are standalone copies: links are not shared
  const copy = await copyDoc(src, " copy", src.folderId, null);
  return copy;
}

async function removeDocFully(d: DocRecord) {
  const pages = await getPagesByDoc(d.id);
  const blobIds = new Set<string>();
  if (d.pdfBlobId) blobIds.add(d.pdfBlobId);
  for (const p of pages) for (const o of p.objects) if (o.type === "image") blobIds.add(o.blobId);
  await deleteDocData(
    d.id,
    pages.map((p) => p.id),
    [...blobIds],
  );
}

export async function deleteDoc(d: DocRecord) {
  // unlink counterpart so it never points at a missing document
  const all = await listDocs();
  for (const o of all) if (o.linkedId === d.id) await putDoc({ ...o, linkedId: null });
  await removeDocFully(d);
}

export async function deleteFolder(folderId: string) {
  const [docs, folders] = await Promise.all([listDocs(), listFolders()]);
  const ids = new Set<string>([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) (ids.add(f.id), (grew = true));
  }
  for (const d of docs) if (d.folderId && ids.has(d.folderId)) await deleteDoc(d);
  for (const id of ids) await deleteFolderRow(id);
}
