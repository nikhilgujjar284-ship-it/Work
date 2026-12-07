import type { PDFDocumentProxy } from "pdfjs-dist";
import { PDF_UNIT, type PageObject, type PageRecord } from "../types";
import { drawObjects, drawPaper } from "./render";
import { preloadImages } from "./images";

export interface RenderPageOpts {
  /** draw paper template (notebook pages). */
  paper?: boolean;
  /** pdf document to draw the page background from */
  pdf?: PDFDocumentProxy | null;
  /** draw annotation/ink objects */
  objects?: boolean;
  objectsOverride?: PageObject[];
}

/** Render a page to a new canvas. `scale` = canvas pixels per page unit. */
export async function renderPageToCanvas(
  page: PageRecord,
  scale: number,
  opts: RenderPageOpts = {},
): Promise<HTMLCanvasElement> {
  const { paper = true, pdf = null, objects = true } = opts;
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(page.width * scale));
  c.height = Math.max(1, Math.round(page.height * scale));
  const ctx = c.getContext("2d")!;
  if (pdf && page.pdfPage) {
    const p = await pdf.getPage(page.pdfPage);
    const viewport = p.getViewport({ scale: scale * PDF_UNIT });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    await p.render({ canvasContext: ctx, viewport }).promise;
  } else if (paper) {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawPaper(ctx, page.template, page.width, page.height, page.paperColor);
  }
  if (objects) {
    const objs = opts.objectsOverride ?? page.objects;
    await preloadImages(objs);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawObjects(ctx, objs);
  }
  return c;
}

export async function makeThumbDataUrl(page: PageRecord, width = 240, pdf?: PDFDocumentProxy | null) {
  const c = await renderPageToCanvas(page, width / page.width, { pdf });
  return c.toDataURL("image/jpeg", 0.72);
}
