import type { PDFDocumentProxy } from "pdfjs-dist";

/**
 * pdf.js is loaded lazily on the client only. The "legacy" build is used so that
 * older iPad Safari versions (which lack newer JS features) keep working.
 */
let libPromise: Promise<typeof import("pdfjs-dist")> | null = null;

export function getPdfjs() {
  if (!libPromise) {
    libPromise = import("pdfjs-dist/legacy/build/pdf.mjs").then((m) => {
      m.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return m as unknown as typeof import("pdfjs-dist");
    });
  }
  return libPromise;
}

export async function loadPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const lib = await getPdfjs();
  // pdf.js transfers the buffer to its worker, so always hand it a copy.
  const task = lib.getDocument({ data: new Uint8Array(data.slice(0)) });
  return task.promise;
}

export type { PDFDocumentProxy };
