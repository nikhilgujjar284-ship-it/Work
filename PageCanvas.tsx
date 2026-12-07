"use client";

import { Copy, Minus, Plus, Trash2 } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  eraseStrokePartial,
  hitObject,
  objectInLasso,
  scaleAbout,
  translate,
  unionBounds,
} from "@/lib/engine/geometry";
import { drawObjects, drawPaper, drawShape, drawStroke } from "@/lib/engine/render";
import { TEXT_FONT, LINE_HEIGHT } from "@/lib/engine/text";
import { PEN_COLORS, type ToolSettings } from "@/lib/settings";
import { PDF_UNIT, uid, type PageObject, type PageRecord, type ShapeObj, type StrokeObj, type TextObj } from "@/lib/types";

/** Shared across pages: used for best-effort palm rejection. */
const penState = { lastSeen: 0 };

interface Props {
  page: PageRecord;
  index: number;
  zoom: number;
  tools: ToolSettings;
  pdf: PDFDocumentProxy | null;
  scrollRoot: HTMLElement | null;
  fingerDrawing: boolean;
  selectedIds: string[];
  onSelect: (ids: string[]) => void;
  onCommit: (pageId: string, before: PageObject[], after: PageObject[]) => void;
  onActivate: () => void;
  onPenSeen: () => void;
  isGesture: () => boolean;
  scrollBy: (dx: number, dy: number) => void;
}

type Gesture =
  | { kind: "draw"; id: number; stroke: StrokeObj; px: number; py: number; p: number }
  | { kind: "erase"; id: number; before: PageObject[]; changed: boolean; lx: number; ly: number }
  | { kind: "lasso"; id: number; path: number[]; sx: number; sy: number }
  | { kind: "move"; id: number; sx: number; sy: number; orig: PageObject[]; before: PageObject[]; moved: boolean; ids: Set<string> }
  | { kind: "resize"; id: number; ox: number; oy: number; d0: number; orig: PageObject[]; before: PageObject[]; ids: Set<string> }
  | { kind: "shape"; id: number; shape: ShapeObj }
  | { kind: "text"; id: number; x: number; y: number; sx: number; sy: number }
  | { kind: "pan"; id: number; lx: number; ly: number };

interface Editing {
  obj: TextObj;
  isNew: boolean;
}

const FREEHAND = new Set(["pen", "pencil", "highlighter"]);

function PageCanvasInner(props: Props) {
  const { page, zoom, tools, pdf, scrollRoot, selectedIds, fingerDrawing, index } = props;
  const propsRef = useRef(props);
  propsRef.current = props;

  const wrapRef = useRef<HTMLDivElement>(null);
  const bgRef = useRef<HTMLCanvasElement>(null);
  const objRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const g = useRef<Gesture | null>(null);
  const working = useRef<PageObject[] | null>(null);
  const live = useRef<{ stroke?: StrokeObj | null; shape?: ShapeObj | null; lasso?: number[] | null; eraser?: { x: number; y: number } | null }>({});
  const raf = useRef(0);
  const [visible, setVisible] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const editingRef = useRef<Editing | null>(null);
  editingRef.current = editing;
  const taRef = useRef<HTMLTextAreaElement>(null);

  const dpr = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 2.5);
  const want = Math.max(0.5, Math.min(zoom * dpr, Math.sqrt(8_000_000 / (page.width * page.height))));
  const [renderScale, setRenderScale] = useState(want);
  useEffect(() => {
    if (Math.abs(want - renderScale) < 0.001) return;
    const t = setTimeout(() => setRenderScale(want), 140);
    return () => clearTimeout(t);
  }, [want, renderScale]);

  const cw = Math.round(page.width * renderScale);
  const ch = Math.round(page.height * renderScale);
  const cssW = page.width * zoom;
  const cssH = page.height * zoom;

  /* ---------- visibility (only render near the viewport) ---------- */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => setVisible(es.some((e) => e.isIntersecting)), {
      root: scrollRoot,
      rootMargin: "900px 0px 900px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [scrollRoot]);

  /* ---------- background: paper or PDF ---------- */
  useLayoutEffect(() => {
    const c = bgRef.current;
    if (!visible || !c || page.pdfPage) return;
    c.width = cw;
    c.height = ch;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(cw / page.width, 0, 0, ch / page.height, 0, 0);
    drawPaper(ctx, page.template, page.width, page.height, page.paperColor);
  }, [visible, cw, ch, page.template, page.paperColor, page.width, page.height, page.pdfPage]);

  useEffect(() => {
    if (!visible || !pdf || !page.pdfPage) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    (async () => {
      const p = await pdf.getPage(page.pdfPage!);
      if (cancelled) return;
      const vp = p.getViewport({ scale: renderScale * PDF_UNIT });
      const tmp = document.createElement("canvas");
      tmp.width = Math.round(vp.width);
      tmp.height = Math.round(vp.height);
      const tctx = tmp.getContext("2d")!;
      tctx.fillStyle = "#fff";
      tctx.fillRect(0, 0, tmp.width, tmp.height);
      task = p.render({ canvasContext: tctx, viewport: vp });
      await task.promise;
      const c = bgRef.current;
      if (cancelled || !c) return;
      c.width = tmp.width;
      c.height = tmp.height;
      c.getContext("2d")!.drawImage(tmp, 0, 0);
    })().catch(() => {});
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [visible, pdf, page.pdfPage, renderScale]);

  /* ---------- committed objects ---------- */
  const redraw = useCallback(() => {
    const c = objRef.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(c.width / page.width, 0, 0, c.height / page.height, 0, 0);
    const skip = editingRef.current ? new Set([editingRef.current.obj.id]) : null;
    drawObjects(ctx, working.current ?? page.objects, { skipIds: skip, onImageLoad: () => redrawRef.current() });
  }, [page.objects, page.width, page.height]);
  const redrawRef = useRef(redraw);
  redrawRef.current = redraw;

  const currentObjects = () => working.current ?? propsRef.current.page.objects;
  const selectedObjects = () => {
    const ids = new Set(propsRef.current.selectedIds);
    return ids.size ? currentObjects().filter((o) => ids.has(o.id)) : [];
  };

  const drawLive = useCallback(() => {
    const c = liveRef.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const s = c.width / page.width;
    ctx.setTransform(s, 0, 0, c.height / page.height, 0, 0);
    const L = live.current;
    if (L.stroke) drawStroke(ctx, L.stroke);
    if (L.shape) drawShape(ctx, L.shape);
    const z = propsRef.current.zoom;
    if (L.lasso && L.lasso.length >= 4) {
      ctx.save();
      ctx.strokeStyle = "#2563eb";
      ctx.fillStyle = "rgba(37,99,235,0.07)";
      ctx.lineWidth = 1.5 / z;
      ctx.setLineDash([6 / z, 5 / z]);
      ctx.beginPath();
      ctx.moveTo(L.lasso[0], L.lasso[1]);
      for (let i = 2; i < L.lasso.length; i += 2) ctx.lineTo(L.lasso[i], L.lasso[i + 1]);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    if (L.eraser) {
      ctx.save();
      ctx.strokeStyle = "rgba(15,23,42,0.55)";
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = 1 / z;
      ctx.beginPath();
      ctx.arc(L.eraser.x, L.eraser.y, propsRef.current.tools.eraser.size / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    const sel = selectedObjects();
    if (sel.length && propsRef.current.tools.tool === "lasso") {
      const b = unionBounds(sel)!;
      ctx.save();
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 1.5 / z;
      ctx.setLineDash([5 / z, 4 / z]);
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.setLineDash([]);
      ctx.fillStyle = "#fff";
      for (const [hx, hy] of [
        [b.x, b.y],
        [b.x + b.w, b.y],
        [b.x, b.y + b.h],
        [b.x + b.w, b.y + b.h],
      ]) {
        ctx.beginPath();
        ctx.arc(hx, hy, 6 / z, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }, [page.width, page.height]);
  const drawLiveRef = useRef(drawLive);
  drawLiveRef.current = drawLive;

  const scheduleLive = () => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      drawLiveRef.current();
    });
  };

  useLayoutEffect(() => {
    if (!visible) return;
    redraw();
    drawLive();
  }, [visible, redraw, drawLive, cw, ch, editing?.obj.id]);

  useLayoutEffect(() => {
    if (visible) drawLive();
  }, [selectedIds, tools.tool, tools.eraser.size, visible, drawLive]);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  /* ---------- helpers ---------- */
  const toPage = (clientX: number, clientY: number) => {
    const r = liveRef.current!.getBoundingClientRect();
    return {
      x: ((clientX - r.left) / r.width) * propsRef.current.page.width,
      y: ((clientY - r.top) / r.height) * propsRef.current.page.height,
    };
  };

  const eraseAt = (gs: Extract<Gesture, { kind: "erase" }>, x: number, y: number) => {
    const T = propsRef.current.tools.eraser;
    const r = T.size / 2;
    const objs = currentObjects();
    let changed = false;
    const out: PageObject[] = [];
    for (const o of objs) {
      if (o.type === "image" || !hitObject(o, x, y, r)) {
        out.push(o);
        continue;
      }
      changed = true;
      if (T.mode === "partial" && o.type === "stroke") {
        const pieces = eraseStrokePartial(o, x, y, r);
        if (pieces) out.push(...pieces);
        else out.push(o);
      }
    }
    if (changed) {
      working.current = out;
      gs.changed = true;
      redrawRef.current();
    }
  };

  const hitTop = (x: number, y: number) => {
    const objs = currentObjects();
    const r = 6 / propsRef.current.zoom;
    for (let i = objs.length - 1; i >= 0; i--) if (hitObject(objs[i], x, y, r)) return objs[i];
    return null;
  };

  const startEdit = (obj: TextObj, isNew: boolean) => {
    propsRef.current.onSelect([]);
    setEditing({ obj, isNew });
  };

  /* ---------- pointer handlers ---------- */
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const P = propsRef.current;
    const tool = P.tools.tool;
    if (e.pointerType === "pen") {
      penState.lastSeen = Date.now();
      P.onPenSeen();
    }
    if (e.pointerType === "touch") {
      // best-effort palm rejection: ignore touches shortly after the pencil was seen
      if (Date.now() - penState.lastSeen < 700) return;
      if (P.isGesture()) return;
      if (!P.fingerDrawing && tool !== "text") return;
    }
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (g.current) return;
    if (editingRef.current) {
      taRef.current?.blur();
      return;
    }
    P.onActivate();
    const { x, y } = toPage(e.clientX, e.clientY);
    const el = e.currentTarget;
    const pressure = e.pointerType === "pen" ? e.pressure || 0.5 : 0.5;

    if (tool === "pointer" || tool === "image") {
      if (e.pointerType === "mouse") {
        el.setPointerCapture(e.pointerId);
        g.current = { kind: "pan", id: e.pointerId, lx: e.clientX, ly: e.clientY };
      }
      return;
    }
    el.setPointerCapture(e.pointerId);

    if (FREEHAND.has(tool)) {
      const t = tool as "pen" | "pencil" | "highlighter";
      const S = P.tools[t];
      const stroke: StrokeObj = {
        type: "stroke",
        id: uid(),
        tool: t,
        color: S.color,
        size: S.size,
        opacity: t === "highlighter" ? P.tools.highlighter.opacity : 1,
        points: [x, y, pressure],
      };
      g.current = { kind: "draw", id: e.pointerId, stroke, px: x, py: y, p: pressure };
      live.current.stroke = stroke;
      scheduleLive();
    } else if (tool === "eraser") {
      const gs: Gesture = { kind: "erase", id: e.pointerId, before: P.page.objects, changed: false, lx: x, ly: y };
      g.current = gs;
      live.current.eraser = { x, y };
      eraseAt(gs, x, y);
      scheduleLive();
    } else if (tool === "shape") {
      const S = P.tools.shape;
      const shape: ShapeObj = { type: "shape", id: uid(), kind: S.kind, x1: x, y1: y, x2: x, y2: y, color: S.color, size: S.size };
      g.current = { kind: "shape", id: e.pointerId, shape };
    } else if (tool === "text") {
      g.current = { kind: "text", id: e.pointerId, x, y, sx: e.clientX, sy: e.clientY };
    } else if (tool === "lasso") {
      const sel = selectedObjects();
      const bb = unionBounds(sel);
      if (bb) {
        const hs = 18 / P.zoom;
        const corners: [number, number, number, number][] = [
          [bb.x, bb.y, bb.x + bb.w, bb.y + bb.h],
          [bb.x + bb.w, bb.y, bb.x, bb.y + bb.h],
          [bb.x, bb.y + bb.h, bb.x + bb.w, bb.y],
          [bb.x + bb.w, bb.y + bb.h, bb.x, bb.y],
        ];
        const ids = new Set(sel.map((o) => o.id));
        for (const [cx, cy, ox, oy] of corners) {
          if (Math.hypot(x - cx, y - cy) <= hs) {
            g.current = {
              kind: "resize",
              id: e.pointerId,
              ox,
              oy,
              d0: Math.max(1, Math.hypot(cx - ox, cy - oy)),
              orig: sel,
              before: P.page.objects,
              ids,
            };
            setDragging(true);
            return;
          }
        }
        const pad = 6 / P.zoom;
        if (x >= bb.x - pad && x <= bb.x + bb.w + pad && y >= bb.y - pad && y <= bb.y + bb.h + pad) {
          g.current = { kind: "move", id: e.pointerId, sx: x, sy: y, orig: sel, before: P.page.objects, moved: false, ids };
          setDragging(true);
          return;
        }
      }
      P.onSelect([]);
      g.current = { kind: "lasso", id: e.pointerId, path: [x, y], sx: e.clientX, sy: e.clientY };
      live.current.lasso = [x, y];
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const P = propsRef.current;
    if (e.pointerType === "pen") penState.lastSeen = Date.now();
    const gs = g.current;
    if (!gs) {
      if (P.tools.tool === "eraser" && e.pointerType !== "touch") {
        const { x, y } = toPage(e.clientX, e.clientY);
        live.current.eraser = { x, y };
        scheduleLive();
      }
      return;
    }
    if (gs.id !== e.pointerId) return;
    if (e.pointerType === "touch" && P.isGesture()) {
      // a second finger arrived: this is a pinch/pan, not ink
      g.current = null;
      live.current = {};
      working.current = null;
      redrawRef.current();
      setDragging(false);
      scheduleLive();
      return;
    }
    if (gs.kind === "pan") {
      P.scrollBy(gs.lx - e.clientX, gs.ly - e.clientY);
      gs.lx = e.clientX;
      gs.ly = e.clientY;
      return;
    }
    const native = e.nativeEvent;
    const evs = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    const list = evs.length ? evs : [native];
    for (const ev of list) {
      const { x, y } = toPage(ev.clientX, ev.clientY);
      switch (gs.kind) {
        case "draw": {
          const minStep = 0.6;
          if (Math.hypot(x - gs.px, y - gs.py) < minStep) break;
          const raw = ev.pointerType === "pen" ? ev.pressure || gs.p : 0.5;
          gs.p = gs.p * 0.6 + raw * 0.4;
          gs.stroke.points.push(x, y, Math.round(gs.p * 100) / 100);
          gs.px = x;
          gs.py = y;
          break;
        }
        case "erase": {
          const dx = x - gs.lx,
            dy = y - gs.ly;
          const step = Math.max(2, P.tools.eraser.size / 3);
          const n = Math.floor(Math.hypot(dx, dy) / step);
          for (let k = 1; k <= n; k++) eraseAt(gs, gs.lx + (dx * k) / (n + 1), gs.ly + (dy * k) / (n + 1));
          eraseAt(gs, x, y);
          gs.lx = x;
          gs.ly = y;
          live.current.eraser = { x, y };
          break;
        }
        case "shape":
          gs.shape.x2 = x;
          gs.shape.y2 = y;
          live.current.shape = { ...gs.shape };
          break;
        case "lasso":
          gs.path.push(x, y);
          live.current.lasso = gs.path;
          break;
        case "move": {
          const dx = x - gs.sx,
            dy = y - gs.sy;
          if (!gs.moved && Math.hypot(dx, dy) * P.zoom < 4) break;
          gs.moved = true;
          working.current = P.page.objects.map((o) => {
            const orig = gs.ids.has(o.id) ? gs.orig.find((q) => q.id === o.id) : null;
            return orig ? translate(orig, dx, dy) : o;
          });
          redrawRef.current();
          break;
        }
        case "resize": {
          const s = Math.max(0.1, Math.hypot(x - gs.ox, y - gs.oy) / gs.d0);
          working.current = P.page.objects.map((o) => {
            const orig = gs.ids.has(o.id) ? gs.orig.find((q) => q.id === o.id) : null;
            return orig ? scaleAbout(orig, gs.ox, gs.oy, s) : o;
          });
          redrawRef.current();
          break;
        }
      }
    }
    scheduleLive();
  };

  const finish = (e: React.PointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    const P = propsRef.current;
    const gs = g.current;
    if (!gs || gs.id !== e.pointerId) return;
    g.current = null;
    const pageId = P.page.id;
    const objs = P.page.objects;
    live.current = { eraser: live.current.eraser && e.pointerType !== "touch" ? live.current.eraser : null };
    let committed = false;
    if (!cancelled) {
      switch (gs.kind) {
        case "draw": {
          if (gs.stroke.points.length === 3) gs.stroke.points.push(gs.stroke.points[0] + 0.01, gs.stroke.points[1], gs.stroke.points[2]);
          P.onCommit(pageId, objs, [...objs, gs.stroke]);
          committed = true;
          break;
        }
        case "erase":
          if (gs.changed && working.current) {
            P.onCommit(pageId, gs.before, working.current);
            committed = true;
          }
          break;
        case "shape": {
          const s = gs.shape;
          if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) * P.zoom > 4) {
            P.onCommit(pageId, objs, [...objs, s]);
            committed = true;
            P.onSelect([]);
          }
          break;
        }
        case "text": {
          if (Math.hypot(e.clientX - gs.sx, e.clientY - gs.sy) < 8) {
            const hit = hitTop(gs.x, gs.y);
            if (hit && hit.type === "text") startEdit(hit, false);
            else {
              const w = Math.min(280, Math.max(80, P.page.width - gs.x - 10));
              startEdit(
                { type: "text", id: uid(), x: gs.x, y: gs.y, w, fontSize: P.tools.text.size, color: P.tools.text.color, text: "" },
                true,
              );
            }
          }
          break;
        }
        case "lasso": {
          // extent of the drawn path (a closed loop ends near where it began)
          let moved = 0;
          for (let i = 0; i < gs.path.length; i += 2)
            moved = Math.max(moved, Math.hypot(gs.path[i] - gs.path[0], gs.path[i + 1] - gs.path[1]) * P.zoom);
          if (moved < 8) {
            const hit = hitTop(gs.path[0], gs.path[1]);
            P.onSelect(hit ? [hit.id] : []);
          } else if (gs.path.length >= 6) {
            const ids = objs.filter((o) => objectInLasso(o, gs.path)).map((o) => o.id);
            P.onSelect(ids);
          }
          break;
        }
        case "move": {
          if (gs.moved && working.current) {
            P.onCommit(pageId, gs.before, working.current);
            committed = true;
          } else if (gs.orig.length === 1 && gs.orig[0].type === "text") {
            startEdit(gs.orig[0] as TextObj, false);
          }
          setDragging(false);
          break;
        }
        case "resize":
          if (working.current) {
            P.onCommit(pageId, gs.before, working.current);
            committed = true;
          }
          setDragging(false);
          break;
      }
    } else setDragging(false);
    working.current = null;
    if (!committed) {
      redrawRef.current();
    }
    // when committed, the objects layer is redrawn by the layout effect after the new props arrive
    scheduleLive();
  };

  /* ---------- selection actions ---------- */
  const applyToSelection = (fn: (o: PageObject) => PageObject, ids: string[]) => {
    const set = new Set(ids);
    const objs = propsRef.current.page.objects;
    propsRef.current.onCommit(
      page.id,
      objs,
      objs.map((o) => (set.has(o.id) ? fn(o) : o)),
    );
  };
  const deleteSelection = () => {
    const set = new Set(selectedIds);
    const objs = page.objects;
    props.onCommit(page.id, objs, objs.filter((o) => !set.has(o.id)));
    props.onSelect([]);
  };
  const duplicateSelection = () => {
    const set = new Set(selectedIds);
    const objs = page.objects;
    const copies = objs.filter((o) => set.has(o.id)).map((o) => ({ ...translate(o, 20, 20), id: uid() }) as PageObject);
    props.onCommit(page.id, objs, [...objs, ...copies]);
    props.onSelect(copies.map((c) => c.id));
  };

  const commitEdit = () => {
    const ed = editingRef.current;
    if (!ed) return;
    const text = taRef.current?.value ?? ed.obj.text;
    const obj: TextObj = { ...ed.obj, text };
    const objs = propsRef.current.page.objects;
    setEditing(null);
    editingRef.current = null;
    const empty = text.trim() === "";
    if (ed.isNew) {
      if (!empty) propsRef.current.onCommit(page.id, objs, [...objs, obj]);
    } else if (empty) {
      propsRef.current.onCommit(page.id, objs, objs.filter((o) => o.id !== obj.id));
    } else {
      propsRef.current.onCommit(page.id, objs, objs.map((o) => (o.id === obj.id ? obj : o)));
    }
    requestAnimationFrame(() => redrawRef.current());
  };

  useEffect(() => {
    if (editing) {
      const t = setTimeout(() => {
        const ta = taRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
          ta.style.height = "auto";
          ta.style.height = ta.scrollHeight + "px";
        }
      }, 30);
      return () => clearTimeout(t);
    }
  }, [editing]);

  /* ---------- render ---------- */
  const drawTool = tools.tool !== "pointer" && tools.tool !== "image";
  const touchAction = drawTool && (fingerDrawing || false) && tools.tool !== "text" ? "none" : "pan-x pan-y";
  const cursor =
    tools.tool === "pointer" || tools.tool === "image" ? "default" : tools.tool === "text" ? "text" : tools.tool === "eraser" ? "none" : "crosshair";

  const selObjs = selectedIds.length && tools.tool === "lasso" && visible ? page.objects.filter((o) => selectedIds.includes(o.id)) : [];
  const selBounds = selObjs.length && !dragging ? unionBounds(selObjs) : null;
  const hasText = selObjs.some((o) => o.type === "text");
  const barTop = selBounds ? Math.max(4, selBounds.y * zoom - 46) : 0;

  const bar = (
    <div
      className="absolute z-20 flex items-center gap-0.5 rounded-xl border border-neutral-200 bg-white/95 p-1 shadow-md"
      style={
        selBounds
          ? { left: Math.max(4, Math.min(cssW - 260, (selBounds.x + selBounds.w / 2) * zoom - 130)), top: barTop }
          : undefined
      }
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button className="bar-btn" title="Duplicate" aria-label="Duplicate selection" onClick={duplicateSelection}>
        <Copy size={16} />
      </button>
      <button className="bar-btn" title="Delete" aria-label="Delete selection" onClick={deleteSelection}>
        <Trash2 size={16} />
      </button>
      {hasText && (
        <>
          <button
            className="bar-btn"
            aria-label="Smaller text"
            onClick={() => applyToSelection((o) => (o.type === "text" ? { ...o, fontSize: Math.max(8, o.fontSize - 2) } : o), selectedIds)}
          >
            <Minus size={14} />
          </button>
          <button
            className="bar-btn"
            aria-label="Larger text"
            onClick={() => applyToSelection((o) => (o.type === "text" ? { ...o, fontSize: Math.min(160, o.fontSize + 2) } : o), selectedIds)}
          >
            <Plus size={14} />
          </button>
        </>
      )}
      {selObjs.some((o) => o.type !== "image") && (
        <div className="ml-1 flex items-center gap-1 border-l border-neutral-200 pl-2">
          {PEN_COLORS.slice(0, 6).map((c) => (
            <button
              key={c}
              aria-label={`Color ${c}`}
              className="h-5 w-5 rounded-full border border-black/10"
              style={{ background: c }}
              onClick={() =>
                applyToSelection((o) => (o.type === "stroke" || o.type === "shape" || o.type === "text" ? { ...o, color: c } : o), selectedIds)
              }
            />
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div
      ref={wrapRef}
      data-testid="page"
      data-page-id={page.id}
      className="relative shrink-0 overflow-hidden bg-white shadow-[0_1px_3px_rgba(0,0,0,0.12),0_8px_24px_rgba(0,0,0,0.06)]"
      style={{ width: cssW, height: cssH }}
    >
      {visible && (
        <>
          <canvas ref={bgRef} className="absolute inset-0 h-full w-full" />
          <canvas ref={objRef} width={cw} height={ch} className="pointer-events-none absolute inset-0 h-full w-full" />
          <canvas
            ref={liveRef}
            data-testid="ink-canvas"
            width={cw}
            height={ch}
            className="absolute inset-0 h-full w-full select-none"
            style={{ touchAction, cursor, WebkitTouchCallout: "none", WebkitUserSelect: "none" }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => finish(e, false)}
            onPointerCancel={(e) => finish(e, true)}
            onPointerLeave={() => {
              if (!g.current && live.current.eraser) {
                live.current.eraser = null;
                scheduleLive();
              }
            }}
            onContextMenu={(e) => e.preventDefault()}
          />
          {selBounds && bar}
          {editing && (
            <>
              <div
                className="absolute z-20 flex items-center gap-1 rounded-xl border border-neutral-200 bg-white/95 p-1 shadow-md"
                style={{ left: Math.max(4, Math.min(cssW - 230, editing.obj.x * zoom)), top: Math.max(4, editing.obj.y * zoom - 44) }}
                onPointerDown={(e) => e.preventDefault()}
              >
                <button
                  className="bar-btn"
                  aria-label="Smaller text"
                  onClick={() => setEditing((ed) => (ed ? { ...ed, obj: { ...ed.obj, fontSize: Math.max(8, ed.obj.fontSize - 2) } } : ed))}
                >
                  <Minus size={14} />
                </button>
                <span className="w-7 text-center text-xs tabular-nums text-neutral-600">{Math.round(editing.obj.fontSize)}</span>
                <button
                  className="bar-btn"
                  aria-label="Larger text"
                  onClick={() => setEditing((ed) => (ed ? { ...ed, obj: { ...ed.obj, fontSize: Math.min(160, ed.obj.fontSize + 2) } } : ed))}
                >
                  <Plus size={14} />
                </button>
                {PEN_COLORS.slice(0, 6).map((c) => (
                  <button
                    key={c}
                    aria-label={`Text color ${c}`}
                    className="h-5 w-5 rounded-full border border-black/10"
                    style={{ background: c }}
                    onClick={() => setEditing((ed) => (ed ? { ...ed, obj: { ...ed.obj, color: c } } : ed))}
                  />
                ))}
              </div>
              <textarea
                ref={taRef}
                data-testid="text-editor"
                defaultValue={editing.obj.text}
                className="absolute z-10 resize-none overflow-hidden border-0 bg-transparent p-0 outline outline-1 outline-dashed outline-slate-400"
                style={{
                  left: editing.obj.x * zoom,
                  top: editing.obj.y * zoom,
                  width: editing.obj.w * zoom,
                  fontSize: editing.obj.fontSize * zoom,
                  lineHeight: LINE_HEIGHT,
                  color: editing.obj.color,
                  fontFamily: TEXT_FONT,
                  minHeight: editing.obj.fontSize * zoom * LINE_HEIGHT,
                  touchAction: "manipulation",
                }}
                onInput={(e) => {
                  const ta = e.currentTarget;
                  ta.style.height = "auto";
                  ta.style.height = ta.scrollHeight + "px";
                }}
                onBlur={commitEdit}
                onKeyDown={(e) => {
                  if (e.key === "Escape") e.currentTarget.blur();
                }}
              />
            </>
          )}
        </>
      )}
      <span className="pointer-events-none absolute bottom-1 right-2 text-[10px] text-neutral-400 select-none">{index + 1}</span>
    </div>
  );
}

export const PageCanvas = memo(PageCanvasInner);
