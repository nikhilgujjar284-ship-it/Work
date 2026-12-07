import { renderPageToCanvas } from "../engine/thumb";
import type { DocSession } from "../notebook/session";

/**
 * PDF export. Pages are rasterised at 2x for notebooks (paper + ink + text + images).
 * For annotated PDFs the original PDF pages are kept untouched (text stays vector/selectable)
 * and the annotation layer is placed on top as a transparent PNG.
 */

function canvasBlob(c: HTMLCanvasElement, type: string, q?: number): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Could not encode page image"))), type, q));
}

function exportScale(w: number, h: number) {
  return Math.min(2, Math.sqrt(12_000_000 / (w * h)));
}

export async function exportNotebookPdf(session: DocSession, onProgress?: (done: number, total: number) => void) {
  const { PDFDocument } = await import("pdf-lib");
  const out = await PDFDocument.create();
  const pages = session.ordered;
  for (let i = 0; i < pages.length; i++) {
    onProgress?.(i, pages.length);
    const rec = pages[i];
    const canvas = await renderPageToCanvas(rec, exportScale(rec.width, rec.height));
    const jpg = await canvasBlob(canvas, "image/jpeg", 0.92);
    const img = await out.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
    const page = out.addPage([rec.width * 0.75, rec.height * 0.75]);
    page.drawImage(img, { x: 0, y: 0, width: rec.width * 0.75, height: rec.height * 0.75 });
    canvas.width = canvas.height = 0;
  }
  out.setTitle(session.doc.title);
  out.setProducer("EduSpace");
  onProgress?.(pages.length, pages.length);
  const bytes = await out.save();
  return new Blob([bytes as BlobPart], { type: "application/pdf" });
}

export async function exportAnnotatedPdf(
  session: DocSession,
  pdfBytes: ArrayBuffer,
  onProgress?: (done: number, total: number) => void,
) {
  const { PDFDocument, degrees } = await import("pdf-lib");
  const out = await PDFDocument.load(pdfBytes.slice(0), { ignoreEncryption: true });
  const pdfPages = out.getPages();
  const recs = session.ordered;
  for (let i = 0; i < recs.length; i++) {
    onProgress?.(i, recs.length);
    const rec = recs[i];
    const target = pdfPages[(rec.pdfPage ?? i + 1) - 1];
    if (!target || rec.objects.length === 0) continue;
    const canvas = await renderPageToCanvas(rec, exportScale(rec.width, rec.height), { paper: false, pdf: null });
    const png = await canvasBlob(canvas, "image/png");
    const img = await out.embedPng(new Uint8Array(await png.arrayBuffer()));
    const { width: W, height: H } = target.getSize();
    const rot = ((target.getRotation().angle % 360) + 360) % 360;
    if (rot === 90) target.drawImage(img, { x: W, y: 0, width: H, height: W, rotate: degrees(90) });
    else if (rot === 180) target.drawImage(img, { x: W, y: H, width: W, height: H, rotate: degrees(180) });
    else if (rot === 270) target.drawImage(img, { x: 0, y: H, width: H, height: W, rotate: degrees(270) });
    else target.drawImage(img, { x: 0, y: 0, width: W, height: H });
    canvas.width = canvas.height = 0;
  }
  onProgress?.(recs.length, recs.length);
  const bytes = await out.save();
  return new Blob([bytes as BlobPart], { type: "application/pdf" });
}

export function safeName(name: string) {
  return name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "EduSpace";
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function canShareFiles(blob?: Blob, name = "file.pdf"): boolean {
  if (typeof navigator === "undefined" || !navigator.share || !navigator.canShare) return false;
  try {
    return navigator.canShare({ files: [new File([blob ?? new Blob(["x"]), ], name, { type: "application/pdf" })] });
  } catch {
    return false;
  }
}

export async function shareBlob(blob: Blob, filename: string): Promise<boolean> {
  const file = new File([blob], filename, { type: "application/pdf" });
  if (navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return true;
    } catch (e) {
      if ((e as Error).name === "AbortError") return true;
    }
  }
  return false;
}
