"use client";

import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Ellipsis,
  FilePlus,
  Maximize2,
  Minimize2,
  PanelLeft,
  Trash2,
  ZoomIn,
  ZoomOut,
  ScanLine,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { prepareImageFile, registerImage } from "@/lib/engine/images";
import { renderPageToCanvas } from "@/lib/engine/thumb";
import type { DocSession } from "@/lib/notebook/session";
import { putBlob } from "@/lib/storage/db";
import type { ToolSettings } from "@/lib/settings";
import { uid, type ImageObj, type Orientation, type PageObject, type PageRecord, type PaperTemplate } from "@/lib/types";
import { PageCanvas } from "./PageCanvas";

export interface PanelHandle {
  fitWidth: () => void;
  scrollToPage: (i: number) => void;
  insertImage: (file: File) => Promise<void>;
  currentIndex: () => number;
}

interface Props {
  kind: "pdf" | "notebook";
  label: string;
  session: DocSession | null;
  pdf: PDFDocumentProxy | null;
  tools: ToolSettings;
  fingerDrawing: boolean;
  onPenSeen: () => void;
  active: boolean;
  onActivate: () => void;
  zoom: number;
  onZoom: (z: number) => void;
  isFull: boolean;
  onToggleFull: () => void;
  onError: (msg: string) => void;
  empty?: ReactNode;
  hidden?: boolean;
}

const MIN_Z = 0.25,
  MAX_Z = 4;
const clampZ = (z: number) => Math.max(MIN_Z, Math.min(MAX_Z, z));
const noopSub = () => () => {};

export function useSessionVersion(s: DocSession | null) {
  return useSyncExternalStore(s ? s.subscribe : noopSub, s ? s.getVersion : () => 0, () => 0);
}

export const Panel = forwardRef<PanelHandle, Props>(function Panel(props, ref) {
  const { kind, label, session, pdf, tools, fingerDrawing, active, zoom, onZoom, isFull, onError } = props;
  useSessionVersion(session);
  const pages = session ? session.ordered : [];
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const [thumbs, setThumbs] = useState(false);
  const [menu, setMenu] = useState(false);
  const [sel, setSel] = useState<{ pageId: string; ids: string[] } | null>(null);
  const zoomRef = useRef(zoom);
  const userZoomed = useRef(false);
  const prevZoom = useRef(zoom);
  const pendingAnchor = useRef<{ ax: number; ay: number } | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef({ active: false, dist: 0, mx: 0, my: 0 });
  const propsRef = useRef(props);
  propsRef.current = props;
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (kind === "pdf" && window.innerWidth >= 900) setThumbs(true);
  }, [kind]);

  const setZoom = useCallback(
    (z: number, anchor?: { ax: number; ay: number }) => {
      userZoomed.current = true;
      pendingAnchor.current = anchor ?? null;
      onZoom(clampZ(z));
    },
    [onZoom],
  );

  const fit = useCallback(() => {
    if (!root || !pagesRef.current.length) return;
    const avail = root.clientWidth - 40;
    if (avail <= 0) return;
    const z = clampZ(Math.min(avail / pagesRef.current[0].width, 2));
    pendingAnchor.current = { ax: 0, ay: 0 };
    onZoom(Math.round(z * 100) / 100);
  }, [root, onZoom]);

  // auto-fit until the user zooms by hand (follows the split divider)
  useEffect(() => {
    if (!root) return;
    const ro = new ResizeObserver(() => {
      if (!userZoomed.current) fit();
    });
    ro.observe(root);
    return () => ro.disconnect();
  }, [root, fit, pages.length > 0]);

  // keep the viewport centred while zooming
  useLayoutEffect(() => {
    zoomRef.current = zoom;
    const prev = prevZoom.current;
    prevZoom.current = zoom;
    if (!root || prev === zoom) return;
    const a = pendingAnchor.current ?? { ax: root.clientWidth / 2, ay: root.clientHeight / 2 };
    pendingAnchor.current = null;
    const f = zoom / prev;
    root.scrollLeft = (root.scrollLeft + a.ax) * f - a.ax;
    root.scrollTop = (root.scrollTop + a.ay) * f - a.ay;
  }, [zoom, root]);

  /* ---------- current page tracking ---------- */
  const updateCurrent = useCallback(() => {
    const inner = innerRef.current;
    if (!root || !inner) return;
    const probe = root.scrollTop + root.clientHeight * 0.35;
    let idx = 0;
    const kids = inner.children;
    for (let i = 0; i < kids.length; i++) {
      const el = kids[i] as HTMLElement;
      if (el.offsetTop + el.offsetHeight > probe) {
        idx = i;
        break;
      }
      idx = i;
    }
    setCurrent(idx);
  }, [root]);

  const scrollToPage = useCallback(
    (i: number) => {
      const inner = innerRef.current;
      if (!root || !inner) return;
      const el = inner.children[Math.max(0, Math.min(inner.children.length - 1, i))] as HTMLElement | undefined;
      if (el) root.scrollTo({ top: el.offsetTop - 16, behavior: "smooth" });
    },
    [root],
  );

  const insertImage = useCallback(
    async (file: File) => {
      const s = session;
      if (!s) return;
      try {
        const { blob, w, h } = await prepareImageFile(file);
        const blobId = uid();
        await putBlob(blobId, blob);
        await registerImage(blobId, blob);
        const page = s.ordered[Math.min(current, s.ordered.length - 1)];
        const iw = Math.min(w, page.width * 0.5);
        const ih = (iw * h) / w;
        const obj: ImageObj = {
          type: "image",
          id: uid(),
          x: (page.width - iw) / 2,
          y: Math.max(20, (page.height - ih) / 2),
          w: iw,
          h: ih,
          blobId,
        };
        s.commit(page.id, page.objects, [...page.objects, obj]);
        setSel({ pageId: page.id, ids: [obj.id] });
      } catch (e) {
        onError(e instanceof Error ? e.message : "Could not insert the image.");
      }
    },
    [session, current, onError],
  );

  useImperativeHandle(ref, () => ({ fitWidth: fit, scrollToPage, insertImage, currentIndex: () => current }), [fit, scrollToPage, insertImage, current]);

  useEffect(() => {
    if (tools.tool !== "lasso") setSel(null);
  }, [tools.tool]);

  /* ---------- pinch / wheel zoom ---------- */
  useEffect(() => {
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = root.getBoundingClientRect();
      setZoom(zoomRef.current * Math.exp(-e.deltaY * 0.01), { ax: e.clientX - r.left, ay: e.clientY - r.top });
    };
    let base = 1;
    const gs = (e: Event) => {
      e.preventDefault();
      base = zoomRef.current;
    };
    const gc = (e: Event) => {
      e.preventDefault();
      if (pinch.current.active) return; // JS pinch already handling it
      setZoom(base * (e as unknown as { scale: number }).scale);
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    root.addEventListener("gesturestart", gs);
    root.addEventListener("gesturechange", gc);
    root.addEventListener("gestureend", gs);
    return () => {
      root.removeEventListener("wheel", onWheel);
      root.removeEventListener("gesturestart", gs);
      root.removeEventListener("gesturechange", gc);
      root.removeEventListener("gestureend", gs);
    };
  }, [root, setZoom]);

  const pinchPoints = () => {
    const pts = [...touches.current.values()];
    const [a, b] = pts;
    return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };
  const onPointerDownCapture = (e: React.PointerEvent) => {
    props.onActivate();
    if (e.pointerType !== "touch") return;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.current.size >= 2) {
      const p = pinchPoints();
      pinch.current = { active: true, ...p };
    }
  };
  const onPointerMoveCap = (e: React.PointerEvent) => {
    if (e.pointerType !== "touch" || !touches.current.has(e.pointerId)) return;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinch.current.active || touches.current.size < 2 || !root) return;
    const p = pinchPoints();
    const r = root.getBoundingClientRect();
    const prev = pinch.current;
    root.scrollLeft += prev.mx - p.mx;
    root.scrollTop += prev.my - p.my;
    if (Math.abs(p.dist - prev.dist) > 1) setZoom(zoomRef.current * (p.dist / prev.dist), { ax: p.mx - r.left, ay: p.my - r.top });
    pinch.current = { active: true, ...p };
  };
  const onPointerEndCap = (e: React.PointerEvent) => {
    if (e.pointerType !== "touch") return;
    touches.current.delete(e.pointerId);
    if (touches.current.size < 2 && pinch.current.active) {
      setTimeout(() => {
        if (touches.current.size < 2) pinch.current.active = false;
      }, 120);
    }
  };

  const isGesture = useCallback(() => pinch.current.active || touches.current.size >= 2, []);
  const scrollBy = useCallback(
    (dx: number, dy: number) => {
      if (root) {
        root.scrollLeft += dx;
        root.scrollTop += dy;
      }
    },
    [root],
  );
  const onCommit = useCallback((pid: string, before: PageObject[], after: PageObject[]) => session?.commit(pid, before, after), [session]);
  const onActivate = useCallback(() => propsRef.current.onActivate(), []);
  const onPenSeen = useCallback(() => propsRef.current.onPenSeen(), []);

  /* ---------- keyboard: delete selection ---------- */
  useEffect(() => {
    if (!active) return;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (!sel || !session) return;
      if (e.key === "Escape") setSel(null);
      if (e.key === "Delete" || e.key === "Backspace") {
        const p = session.pages.get(sel.pageId);
        if (!p) return;
        const ids = new Set(sel.ids);
        e.preventDefault();
        session.commit(p.id, p.objects, p.objects.filter((o) => !ids.has(o.id)));
        setSel(null);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [active, sel, session]);

  /* ---------- notebook page ops ---------- */
  const curPage = pages[Math.min(current, pages.length - 1)];
  const addPage = () => {
    if (!session) return;
    session.addPage(current);
    setTimeout(() => scrollToPage(current + 1), 60);
  };
  const dupPage = () => {
    if (!session || !curPage) return;
    session.duplicatePage(curPage.id);
    setMenu(false);
    setTimeout(() => scrollToPage(current + 1), 60);
  };
  const delPage = () => {
    if (!session || !curPage) return;
    setMenu(false);
    if (pages.length <= 1) return onError("A notebook needs at least one page.");
    if (window.confirm(`Delete page ${current + 1}? This can't be undone.`)) session.deletePage(curPage.id);
  };
  const movePage = (id: string, to: number) => {
    session?.movePage(id, to);
    setTimeout(() => scrollToPage(to), 60);
  };
  const setPaper = (template: PaperTemplate, orientation: Orientation) => {
    if (session && curPage) session.setPaper(curPage.id, template, orientation);
  };

  const total = pages.length;
  const btn = "inline-flex h-8 w-8 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100 active:bg-neutral-200 disabled:opacity-35";

  return (
    <section
      className={`flex h-full min-h-0 min-w-0 flex-col bg-[#eef0f3] ${props.hidden ? "hidden" : ""}`}
      data-testid={`panel-${kind}`}
      data-active={active}
      onPointerDownCapture={onPointerDownCapture}
      onPointerMoveCapture={onPointerMoveCap}
      onPointerUpCapture={onPointerEndCap}
      onPointerCancelCapture={onPointerEndCap}
    >
      <header className={`flex h-11 shrink-0 items-center gap-1 border-b bg-white px-2 ${active ? "border-neutral-300" : "border-neutral-200"}`}>
        <button className={`${btn} ${thumbs ? "bg-neutral-100 text-neutral-900" : ""}`} onClick={() => setThumbs((v) => !v)} title="Page thumbnails" aria-label="Toggle thumbnails">
          <PanelLeft size={17} />
        </button>
        <span className="mr-1 hidden text-[13px] font-medium text-neutral-800 sm:inline">{label}</span>
        <div className="mx-auto flex items-center gap-0.5">
          <button className={btn} disabled={current <= 0} onClick={() => scrollToPage(current - 1)} aria-label="Previous page" title="Previous page">
            <ChevronLeft size={17} />
          </button>
          <PageInput value={current + 1} total={total} onGo={(n) => scrollToPage(n - 1)} />
          <button className={btn} disabled={current >= total - 1} onClick={() => scrollToPage(current + 1)} aria-label="Next page" title="Next page">
            <ChevronRight size={17} />
          </button>
        </div>
        <button className={btn} onClick={() => setZoom(zoom / 1.2)} aria-label="Zoom out" title="Zoom out">
          <ZoomOut size={17} />
        </button>
        <button className="h-8 min-w-11 rounded-lg px-1 text-xs tabular-nums text-neutral-700 hover:bg-neutral-100" onClick={fit} title="Fit to width" data-testid={`zoom-${kind}`}>
          {Math.round(zoom * 100)}%
        </button>
        <button className={btn} onClick={() => setZoom(zoom * 1.2)} aria-label="Zoom in" title="Zoom in">
          <ZoomIn size={17} />
        </button>
        <button className={btn} onClick={() => { userZoomed.current = false; fit(); }} aria-label="Fit width" title="Fit width">
          <ScanLine size={17} />
        </button>
        {kind === "notebook" && session && (
          <>
            <button className={btn} onClick={addPage} aria-label="Add page" title="Add page after current">
              <FilePlus size={17} />
            </button>
            <div className="relative">
              <button className={btn} onClick={() => setMenu((v) => !v)} aria-label="Page options" title="Page options">
                <Ellipsis size={17} />
              </button>
              {menu && curPage && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setMenu(false)} />
                  <div className="absolute right-0 top-9 z-[55] w-56 rounded-xl border border-neutral-200 bg-white p-1.5 text-sm shadow-lg">
                    <MenuItem icon={<Copy size={15} />} label="Duplicate page" onClick={dupPage} />
                    <MenuItem icon={<ArrowUp size={15} />} label="Move page up" disabled={current === 0} onClick={() => { movePage(curPage.id, current - 1); setMenu(false); }} />
                    <MenuItem icon={<ArrowDown size={15} />} label="Move page down" disabled={current >= total - 1} onClick={() => { movePage(curPage.id, current + 1); setMenu(false); }} />
                    <MenuItem icon={<Trash2 size={15} />} label="Delete page" danger onClick={delPage} />
                    <div className="my-1.5 border-t border-neutral-100" />
                    <p className="px-2 pb-1 text-[11px] uppercase tracking-wide text-neutral-400">Paper</p>
                    <div className="grid grid-cols-4 gap-1 px-1">
                      {(["blank", "ruled", "grid", "dotted"] as PaperTemplate[]).map((t) => (
                        <button
                          key={t}
                          data-testid={`paper-${t}`}
                          onClick={() => setPaper(t, curPage.orientation)}
                          className={`rounded-md px-1 py-1.5 text-[11px] capitalize ${curPage.template === t ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"}`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-1 px-1 pb-1">
                      {(["portrait", "landscape"] as Orientation[]).map((o) => (
                        <button
                          key={o}
                          data-testid={`orient-${o}`}
                          onClick={() => setPaper(curPage.template, o)}
                          className={`rounded-md px-1 py-1.5 text-[11px] capitalize ${curPage.orientation === o ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"}`}
                        >
                          {o}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </>
        )}
        <button className={btn} onClick={props.onToggleFull} aria-label={isFull ? "Exit full screen" : "Full screen"} title={isFull ? "Back to split view" : `Full-screen ${kind === "pdf" ? "PDF" : "notebook"}`} data-testid={`full-${kind}`}>
          {isFull ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {thumbs && session && (
          <aside className="w-[112px] shrink-0 overflow-y-auto border-r border-neutral-200 bg-white p-2" data-testid={`thumbs-${kind}`}>
            <div className="flex flex-col gap-3">
              {pages.map((p, i) => (
                <Thumb
                  key={p.id}
                  page={p}
                  index={i}
                  pdf={pdf}
                  active={i === current}
                  onClick={() => scrollToPage(i)}
                  reorderable={kind === "notebook"}
                  onDrop={(fromId) => movePage(fromId, i)}
                  actions={
                    kind === "notebook" && i === current ? (
                      <div className="mt-1 flex justify-center gap-0.5">
                        <MiniBtn label="Move up" disabled={i === 0} onClick={() => movePage(p.id, i - 1)}>
                          <ArrowUp size={12} />
                        </MiniBtn>
                        <MiniBtn label="Move down" disabled={i === total - 1} onClick={() => movePage(p.id, i + 1)}>
                          <ArrowDown size={12} />
                        </MiniBtn>
                        <MiniBtn label="Duplicate page" onClick={dupPage}>
                          <Copy size={12} />
                        </MiniBtn>
                        <MiniBtn label="Delete page" onClick={delPage}>
                          <Trash2 size={12} />
                        </MiniBtn>
                      </div>
                    ) : null
                  }
                />
              ))}
            </div>
          </aside>
        )}
        <div
          ref={setRoot}
          data-testid={`scroll-${kind}`}
          className="min-w-0 flex-1 overflow-auto overscroll-contain"
          onScroll={updateCurrent}
        >
          {session && pages.length > 0 ? (
            <div ref={innerRef} className="relative mx-auto flex w-max min-w-full flex-col items-center gap-4 p-5">
              {pages.map((p, i) => (
                <PageCanvas
                  key={p.id}
                  page={p}
                  index={i}
                  zoom={zoom}
                  tools={tools}
                  pdf={pdf}
                  scrollRoot={root}
                  fingerDrawing={fingerDrawing}
                  selectedIds={sel && sel.pageId === p.id ? sel.ids : EMPTY}
                  onSelect={(ids) => setSel(ids.length ? { pageId: p.id, ids } : null)}
                  onCommit={onCommit}
                  onActivate={onActivate}
                  onPenSeen={onPenSeen}
                  isGesture={isGesture}
                  scrollBy={scrollBy}
                />
              ))}
            </div>
          ) : (
            (props.empty ?? <div className="grid h-full place-items-center text-sm text-neutral-500">Loading…</div>)
          )}
        </div>
      </div>
    </section>
  );
});

const EMPTY: string[] = [];

function MenuItem({ icon, label, onClick, disabled, danger }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-neutral-100 disabled:opacity-40 ${danger ? "text-red-600" : "text-neutral-800"}`}
    >
      {icon}
      {label}
    </button>
  );
}

function MiniBtn({ children, onClick, label, disabled }: { children: ReactNode; onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-neutral-100 text-neutral-600 hover:bg-neutral-200 disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function PageInput({ value, total, onGo }: { value: number; total: number; onGo: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!focus) setText(String(value));
  }, [value, focus]);
  return (
    <div className="flex items-center gap-1 text-xs text-neutral-500">
      <input
        aria-label="Page number"
        data-testid="page-input"
        inputMode="numeric"
        className="h-7 w-9 rounded-md border border-neutral-200 bg-white text-center text-xs text-neutral-800 outline-none focus:border-neutral-400"
        value={text}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        onChange={(e) => setText(e.target.value.replace(/\D/g, ""))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            const n = parseInt(text, 10);
            if (n >= 1 && n <= total) onGo(n);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      <span className="tabular-nums" data-testid="page-total">/ {total}</span>
    </div>
  );
}

const Thumb = memo(function Thumb({
  page,
  index,
  pdf,
  active,
  onClick,
  reorderable,
  onDrop,
  actions,
}: {
  page: PageRecord;
  index: number;
  pdf: PDFDocumentProxy | null;
  active: boolean;
  onClick: () => void;
  reorderable: boolean;
  onDrop: (fromId: string) => void;
  actions: ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => setVisible(e.some((x) => x.isIntersecting)), { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const c = await renderPageToCanvas(page, (96 * (window.devicePixelRatio > 1 ? 2 : 1)) / page.width, { pdf, paper: !page.pdfPage });
        if (cancelled || !canvas.current) return;
        canvas.current.width = c.width;
        canvas.current.height = c.height;
        canvas.current.getContext("2d")!.drawImage(c, 0, 0);
      } catch {}
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [visible, page, pdf]);
  const w = 92;
  return (
    <div
      ref={wrap}
      className="flex flex-col items-center"
      draggable={reorderable}
      onDragStart={(e) => e.dataTransfer.setData("text/plain", page.id)}
      onDragOver={(e) => {
        if (reorderable) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = e.dataTransfer.getData("text/plain");
        if (id && id !== page.id) onDrop(id);
      }}
    >
      <button
        onClick={onClick}
        aria-label={`Go to page ${index + 1}`}
        data-testid="thumb"
        className={`overflow-hidden rounded-md bg-white outline outline-2 ${active ? "outline-neutral-900" : over ? "outline-blue-400" : "outline-neutral-200 hover:outline-neutral-400"}`}
        style={{ width: w, height: (w * page.height) / page.width }}
      >
        {visible && <canvas ref={canvas} className="h-full w-full" />}
      </button>
      <span className={`mt-1 text-[11px] tabular-nums ${active ? "font-semibold text-neutral-900" : "text-neutral-500"}`}>{index + 1}</span>
      {actions}
    </div>
  );
});
