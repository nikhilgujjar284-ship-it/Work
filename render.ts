import type { PageObject, PaperTemplate, ShapeObj, StrokeObj, TextObj } from "../types";
import { shapeOutline } from "./geometry";
import { getImageSync } from "./images";
import { TEXT_FONT, layoutText } from "./text";

export function drawPaper(
  ctx: CanvasRenderingContext2D,
  template: PaperTemplate,
  w: number,
  h: number,
  color = "#ffffff",
) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  const line = "#d5dce6";
  ctx.strokeStyle = line;
  ctx.fillStyle = "#b9c2d0";
  ctx.lineWidth = 1;
  if (template === "ruled") {
    ctx.beginPath();
    for (let y = 96; y < h - 20; y += 32) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    ctx.stroke();
    ctx.strokeStyle = "#f0b8b8";
    ctx.beginPath();
    ctx.moveTo(72.5, 0);
    ctx.lineTo(72.5, h);
    ctx.stroke();
  } else if (template === "grid") {
    ctx.beginPath();
    for (let y = 28; y < h; y += 28) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    for (let x = 28; x < w; x += 28) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
    }
    ctx.stroke();
  } else if (template === "dotted") {
    for (let y = 28; y < h; y += 28)
      for (let x = 28; x < w; x += 28) {
        ctx.beginPath();
        ctx.arc(x, y, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }
  }
}

function pressureWidth(size: number, p: number) {
  return size * (0.45 + p * 1.1);
}

function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function drawStroke(ctx: CanvasRenderingContext2D, s: StrokeObj) {
  const p = s.points;
  const n = p.length / 3;
  if (n === 0) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  if (s.tool === "highlighter") {
    ctx.globalAlpha = s.opacity;
    ctx.lineCap = "butt";
    ctx.lineWidth = s.size;
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    if (n === 1) {
      ctx.lineCap = "round";
      ctx.lineTo(p[0] + 0.01, p[1]);
    }
    for (let i = 1; i < n - 1; i++) {
      const mx = (p[i * 3] + p[i * 3 + 3]) / 2,
        my = (p[i * 3 + 1] + p[i * 3 + 4]) / 2;
      ctx.quadraticCurveTo(p[i * 3], p[i * 3 + 1], mx, my);
    }
    if (n > 1) ctx.lineTo(p[(n - 1) * 3], p[(n - 1) * 3 + 1]);
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (n === 1) {
    ctx.globalAlpha = s.tool === "pencil" ? 0.8 : 1;
    ctx.beginPath();
    ctx.arc(p[0], p[1], Math.max(0.5, pressureWidth(s.size, p[2]) / 2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  const uniform = (() => {
    for (let i = 5; i < p.length; i += 3) if (Math.abs(p[i] - p[2]) > 0.02) return false;
    return true;
  })();
  if (s.tool === "pencil") {
    // soft body + grain for a graphite look
    ctx.globalAlpha = 0.62;
    ctx.lineWidth = s.size * (uniform ? 1 : 0.45 + p[2] * 1.1);
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (let i = 1; i < n - 1; i++) {
      const mx = (p[i * 3] + p[i * 3 + 3]) / 2,
        my = (p[i * 3 + 1] + p[i * 3 + 4]) / 2;
      ctx.quadraticCurveTo(p[i * 3], p[i * 3 + 1], mx, my);
    }
    ctx.lineTo(p[(n - 1) * 3], p[(n - 1) * 3 + 1]);
    ctx.stroke();
    const rnd = seeded(Math.floor(p[0] * 31 + p[1] * 17 + n));
    ctx.globalAlpha = 0.55;
    const r = s.size * 0.6;
    for (let i = 0; i < n; i++) {
      const dots = Math.ceil(s.size * 0.8);
      for (let k = 0; k < dots; k++) {
        const a = rnd() * Math.PI * 2,
          d = rnd() * r;
        ctx.fillRect(p[i * 3] + Math.cos(a) * d, p[i * 3 + 1] + Math.sin(a) * d, 0.7, 0.7);
      }
    }
    ctx.restore();
    return;
  }
  // pen
  if (uniform) {
    ctx.lineWidth = pressureWidth(s.size, p[2]);
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (let i = 1; i < n - 1; i++) {
      const mx = (p[i * 3] + p[i * 3 + 3]) / 2,
        my = (p[i * 3 + 1] + p[i * 3 + 4]) / 2;
      ctx.quadraticCurveTo(p[i * 3], p[i * 3 + 1], mx, my);
    }
    ctx.lineTo(p[(n - 1) * 3], p[(n - 1) * 3 + 1]);
    ctx.stroke();
  } else {
    let px = p[0],
      py = p[1];
    for (let i = 1; i < n; i++) {
      const cx = p[i * 3],
        cy = p[i * 3 + 1];
      const nx = i < n - 1 ? (cx + p[i * 3 + 3]) / 2 : cx;
      const ny = i < n - 1 ? (cy + p[i * 3 + 4]) / 2 : cy;
      ctx.lineWidth = pressureWidth(s.size, (p[i * 3 + 2] + p[i * 3 - 1]) / 2);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(cx, cy, nx, ny);
      ctx.stroke();
      px = nx;
      py = ny;
    }
  }
  ctx.restore();
}

export function drawShape(ctx: CanvasRenderingContext2D, o: ShapeObj) {
  const { pts, closed } = shapeOutline(o);
  ctx.save();
  ctx.strokeStyle = o.color;
  ctx.fillStyle = o.color;
  ctx.lineWidth = o.size;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (o.kind === "ellipse") {
    ctx.ellipse(
      (o.x1 + o.x2) / 2,
      (o.y1 + o.y2) / 2,
      Math.max(0.1, Math.abs(o.x2 - o.x1) / 2),
      Math.max(0.1, Math.abs(o.y2 - o.y1) / 2),
      0,
      0,
      Math.PI * 2,
    );
  } else {
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    if (closed) ctx.closePath();
  }
  ctx.stroke();
  if (o.kind === "arrow") {
    const ang = Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
    const len = Math.max(10, o.size * 4);
    ctx.beginPath();
    ctx.moveTo(o.x2 - Math.cos(ang - 0.45) * len, o.y2 - Math.sin(ang - 0.45) * len);
    ctx.lineTo(o.x2, o.y2);
    ctx.lineTo(o.x2 - Math.cos(ang + 0.45) * len, o.y2 - Math.sin(ang + 0.45) * len);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawText(ctx: CanvasRenderingContext2D, o: TextObj) {
  const lay = layoutText(o);
  ctx.save();
  ctx.fillStyle = o.color;
  ctx.font = `${o.fontSize}px ${TEXT_FONT}`;
  ctx.textBaseline = "top";
  lay.lines.forEach((l, i) => ctx.fillText(l, o.x, o.y + i * lay.lineHeight + (lay.lineHeight - o.fontSize) / 2));
  ctx.restore();
}

export interface DrawOpts {
  skipIds?: Set<string> | null;
  onImageLoad?: () => void;
}

/** Order: images, highlighter, then everything else, so ink always stays readable. */
export function drawObjects(ctx: CanvasRenderingContext2D, objects: PageObject[], opts: DrawOpts = {}) {
  const skip = opts.skipIds;
  for (const o of objects) {
    if (o.type !== "image" || skip?.has(o.id)) continue;
    const img = getImageSync(o.blobId, opts.onImageLoad);
    if (img) ctx.drawImage(img, o.x, o.y, o.w, o.h);
    else {
      ctx.save();
      ctx.fillStyle = "#eef1f5";
      ctx.fillRect(o.x, o.y, o.w, o.h);
      ctx.restore();
    }
  }
  for (const o of objects) {
    if (o.type === "stroke" && o.tool === "highlighter" && !skip?.has(o.id)) drawStroke(ctx, o);
  }
  for (const o of objects) {
    if (skip?.has(o.id)) continue;
    if (o.type === "stroke" && o.tool !== "highlighter") drawStroke(ctx, o);
    else if (o.type === "shape") drawShape(ctx, o);
    else if (o.type === "text") drawText(ctx, o);
  }
}
