import type { PageObject, ShapeObj, StrokeObj } from "../types";
import { uid } from "../types";
import { layoutText } from "./text";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function boundsOf(o: PageObject): Rect {
  switch (o.type) {
    case "stroke": {
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      for (let i = 0; i < o.points.length; i += 3) {
        const x = o.points[i],
          y = o.points[i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const r = o.size / 2;
      return { x: minX - r, y: minY - r, w: maxX - minX + o.size, h: maxY - minY + o.size };
    }
    case "shape": {
      const r = o.size / 2;
      const x = Math.min(o.x1, o.x2) - r;
      const y = Math.min(o.y1, o.y2) - r;
      return { x, y, w: Math.abs(o.x2 - o.x1) + o.size, h: Math.abs(o.y2 - o.y1) + o.size };
    }
    case "text":
      return { x: o.x, y: o.y, w: o.w, h: layoutText(o).height };
    case "image":
      return { x: o.x, y: o.y, w: o.w, h: o.h };
  }
}

export function unionBounds(objs: PageObject[]): Rect | null {
  if (!objs.length) return null;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const o of objs) {
    const b = boundsOf(o);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function translate(o: PageObject, dx: number, dy: number): PageObject {
  switch (o.type) {
    case "stroke": {
      const points = o.points.slice();
      for (let i = 0; i < points.length; i += 3) {
        points[i] += dx;
        points[i + 1] += dy;
      }
      return { ...o, points };
    }
    case "shape":
      return { ...o, x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy };
    case "text":
    case "image":
      return { ...o, x: o.x + dx, y: o.y + dy };
  }
}

/** Uniform scale about an origin. */
export function scaleAbout(o: PageObject, ox: number, oy: number, s: number): PageObject {
  const fx = (x: number) => ox + (x - ox) * s;
  const fy = (y: number) => oy + (y - oy) * s;
  switch (o.type) {
    case "stroke": {
      const points = o.points.slice();
      for (let i = 0; i < points.length; i += 3) {
        points[i] = fx(points[i]);
        points[i + 1] = fy(points[i + 1]);
      }
      return { ...o, points, size: Math.max(0.5, o.size * s) };
    }
    case "shape":
      return {
        ...o,
        x1: fx(o.x1),
        y1: fy(o.y1),
        x2: fx(o.x2),
        y2: fy(o.y2),
        size: Math.max(0.5, o.size * s),
      };
    case "text":
      return { ...o, x: fx(o.x), y: fy(o.y), w: o.w * s, fontSize: Math.max(6, o.fontSize * s) };
    case "image":
      return { ...o, x: fx(o.x), y: fy(o.y), w: o.w * s, h: o.h * s };
  }
}

export function pointInPolygon(x: number, y: number, poly: number[]): boolean {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i * 2],
      yi = poly[i * 2 + 1],
      xj = poly[j * 2],
      yj = poly[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function objectInLasso(o: PageObject, poly: number[]): boolean {
  if (o.type === "stroke") {
    let inside = 0,
      total = 0;
    for (let i = 0; i < o.points.length; i += 3) {
      total++;
      if (pointInPolygon(o.points[i], o.points[i + 1], poly)) inside++;
    }
    return total > 0 && inside / total >= 0.5;
  }
  const b = boundsOf(o);
  return pointInPolygon(b.x + b.w / 2, b.y + b.h / 2, poly);
}

function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax,
    dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Outline of a shape as polyline(s). */
export function shapeOutline(o: ShapeObj): { pts: number[]; closed: boolean } {
  const x = Math.min(o.x1, o.x2),
    y = Math.min(o.y1, o.y2);
  const w = Math.abs(o.x2 - o.x1),
    h = Math.abs(o.y2 - o.y1);
  const cx = x + w / 2,
    cy = y + h / 2;
  switch (o.kind) {
    case "line":
    case "arrow":
      return { pts: [o.x1, o.y1, o.x2, o.y2], closed: false };
    case "rect":
      return { pts: [x, y, x + w, y, x + w, y + h, x, y + h], closed: true };
    case "ellipse": {
      const pts: number[] = [];
      const n = 64;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        pts.push(cx + (Math.cos(a) * w) / 2, cy + (Math.sin(a) * h) / 2);
      }
      return { pts, closed: true };
    }
    case "triangle":
      return { pts: [cx, y, x + w, y + h, x, y + h], closed: true };
    case "diamond":
      return { pts: [cx, y, x + w, cy, cx, y + h, x, cy], closed: true };
    case "pentagon":
    case "hexagon":
    case "star": {
      const n = o.kind === "pentagon" ? 5 : o.kind === "hexagon" ? 6 : 10;
      const pts: number[] = [];
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
        const k = o.kind === "star" && i % 2 === 1 ? 0.45 : 1;
        pts.push(cx + (Math.cos(a) * w * k) / 2, cy + (Math.sin(a) * h * k) / 2);
      }
      return { pts, closed: true };
    }
  }
}

export function hitObject(o: PageObject, x: number, y: number, r: number): boolean {
  switch (o.type) {
    case "stroke": {
      const rr = r + o.size / 2;
      const p = o.points;
      if (p.length <= 3) return Math.hypot(x - p[0], y - p[1]) <= rr;
      for (let i = 0; i + 5 < p.length; i += 3) {
        if (distToSeg(x, y, p[i], p[i + 1], p[i + 3], p[i + 4]) <= rr) return true;
      }
      return false;
    }
    case "shape": {
      const { pts, closed } = shapeOutline(o);
      const rr = r + o.size / 2;
      const n = pts.length / 2;
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const j = (i + 1) % n;
        if (distToSeg(x, y, pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1]) <= rr) return true;
      }
      return false;
    }
    case "text":
    case "image": {
      const b = boundsOf(o);
      return x >= b.x - r && x <= b.x + b.w + r && y >= b.y - r && y <= b.y + b.h + r;
    }
  }
}

/** Partial erase: returns replacement pieces, or null if the stroke is untouched. */
export function eraseStrokePartial(s: StrokeObj, x: number, y: number, r: number): StrokeObj[] | null {
  if (!hitObject(s, x, y, r)) return null;
  const step = Math.max(1, r / 2);
  const dense: number[] = [];
  const p = s.points;
  for (let i = 0; i + 2 < p.length; i += 3) {
    dense.push(p[i], p[i + 1], p[i + 2]);
    if (i + 5 < p.length) {
      const dx = p[i + 3] - p[i],
        dy = p[i + 4] - p[i + 1];
      const n = Math.floor(Math.hypot(dx, dy) / step);
      for (let k = 1; k <= n; k++) {
        const t = k / (n + 1);
        dense.push(p[i] + dx * t, p[i + 1] + dy * t, p[i + 2] + (p[i + 5] - p[i + 2]) * t);
      }
    }
  }
  const rr = r + s.size / 2;
  const pieces: StrokeObj[] = [];
  let cur: number[] = [];
  const flush = () => {
    if (cur.length >= 6) pieces.push({ ...s, id: uid(), points: cur });
    cur = [];
  };
  let changed = false;
  for (let i = 0; i < dense.length; i += 3) {
    if (Math.hypot(dense[i] - x, dense[i + 1] - y) <= rr) {
      changed = true;
      flush();
    } else cur.push(dense[i], dense[i + 1], dense[i + 2]);
  }
  flush();
  return changed ? pieces : null;
}
