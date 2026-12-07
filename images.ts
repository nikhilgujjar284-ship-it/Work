import { getBlob } from "../storage/db";
import type { PageObject } from "../types";

const cache = new Map<string, HTMLImageElement>();
const loading = new Map<string, Promise<HTMLImageElement | null>>();

export function registerImage(blobId: string, blob: Blob): Promise<HTMLImageElement | null> {
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      cache.set(blobId, img);
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
  loading.set(blobId, p);
  return p;
}

export function loadImage(blobId: string): Promise<HTMLImageElement | null> {
  const c = cache.get(blobId);
  if (c) return Promise.resolve(c);
  const l = loading.get(blobId);
  if (l) return l;
  const p = getBlob(blobId)
    .then((b) => (b ? registerImage(blobId, b) : null))
    .catch(() => null)
    .finally(() => {
      loading.delete(blobId);
    });
  loading.set(blobId, p);
  return p;
}

/** Returns the image if cached; otherwise starts loading and calls onLoad when ready. */
export function getImageSync(blobId: string, onLoad?: () => void): HTMLImageElement | null {
  const c = cache.get(blobId);
  if (c) return c;
  loadImage(blobId).then((img) => {
    if (img) onLoad?.();
  });
  return null;
}

export async function preloadImages(objects: PageObject[]): Promise<void> {
  const ids = objects.filter((o) => o.type === "image").map((o) => (o as { blobId: string }).blobId);
  await Promise.all(ids.map((id) => loadImage(id)));
}

/** Downscale very large images so memory stays reasonable on iPad. */
export async function prepareImageFile(file: File): Promise<{ blob: Blob; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("This image could not be read."));
      i.src = url;
    });
    const max = 2200;
    let w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h) throw new Error("This image could not be read.");
    if (Math.max(w, h) <= max) return { blob: file, w, h };
    const s = max / Math.max(w, h);
    w = Math.round(w * s);
    h = Math.round(h * s);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d")!.drawImage(img, 0, 0, w, h);
    const png = file.type === "image/png";
    const blob = await new Promise<Blob>((res, rej) =>
      c.toBlob((b) => (b ? res(b) : rej(new Error("Image conversion failed"))), png ? "image/png" : "image/jpeg", 0.9),
    );
    return { blob, w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}
