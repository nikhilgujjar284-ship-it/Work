"use client";

import {
  Eraser,
  GripVertical,
  Highlighter,
  ImagePlus,
  Lasso,
  MousePointer2,
  Pen,
  Pencil,
  Redo2,
  Settings2,
  Shapes,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
  ChevronsLeftRight,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { HIGHLIGHT_COLORS, PEN_COLORS, type Prefs, type ToolSettings, type ToolbarPrefs } from "@/lib/settings";
import type { ShapeKind, ToolId } from "@/lib/types";

interface Props {
  containerRef: RefObject<HTMLDivElement | null>;
  tools: ToolSettings;
  setTools: (p: Partial<ToolSettings> | ((t: ToolSettings) => Partial<ToolSettings>)) => void;
  bar: ToolbarPrefs;
  setBar: (p: Partial<ToolbarPrefs> | ((t: ToolbarPrefs) => Partial<ToolbarPrefs>)) => void;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onPickImage: () => void;
  zoom: number;
  zoomLabel: string;
  onZoom: (z: number) => void;
  onFit: () => void;
}

const TOOL_DEFS: { id: ToolId; label: string; icon: LucideIcon }[] = [
  { id: "pointer", label: "Pointer", icon: MousePointer2 },
  { id: "pen", label: "Pen", icon: Pen },
  { id: "pencil", label: "Pencil", icon: Pencil },
  { id: "highlighter", label: "Highlighter", icon: Highlighter },
  { id: "eraser", label: "Eraser", icon: Eraser },
  { id: "lasso", label: "Lasso select", icon: Lasso },
  { id: "text", label: "Text", icon: Type },
  { id: "shape", label: "Shapes", icon: Shapes },
  { id: "image", label: "Insert image", icon: ImagePlus },
];

const SHAPES: { kind: ShapeKind; glyph: string; label: string }[] = [
  { kind: "line", glyph: "╱", label: "Line" },
  { kind: "arrow", glyph: "→", label: "Arrow" },
  { kind: "rect", glyph: "▭", label: "Rectangle" },
  { kind: "ellipse", glyph: "◯", label: "Circle / ellipse" },
  { kind: "triangle", glyph: "△", label: "Triangle" },
  { kind: "diamond", glyph: "◇", label: "Diamond" },
  { kind: "pentagon", glyph: "⬠", label: "Pentagon" },
  { kind: "hexagon", glyph: "⬡", label: "Hexagon" },
  { kind: "star", glyph: "☆", label: "Star" },
];

const HAS_SETTINGS: ToolId[] = ["pen", "pencil", "highlighter", "eraser", "shape", "text"];
type Open = ToolId | "zoom" | "customize" | null;

export function FloatingToolbar(p: Props) {
  const { tools, setTools, bar, setBar, containerRef } = p;
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<Open>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ dx: number; dy: number; id: number } | null>(null);
  const [cbox, setCbox] = useState({ w: 0, h: 0 });

  const clamp = (x: number, y: number) => {
    const c = containerRef.current,
      el = ref.current;
    if (!c || !el) return { x, y };
    return {
      x: Math.max(4, Math.min(c.clientWidth - el.offsetWidth - 4, x)),
      y: Math.max(4, Math.min(c.clientHeight - el.offsetHeight - 4, y)),
    };
  };

  // initial / restored position and keep inside container on resize
  useLayoutEffect(() => {
    const c = containerRef.current,
      el = ref.current;
    if (!c || !el) return;
    const place = () => {
      setCbox({ w: c.clientWidth, h: c.clientHeight });
      setPos((cur) => {
        const x = cur?.x ?? bar.x ?? (c.clientWidth - el.offsetWidth) / 2;
        const y = cur?.y ?? bar.y ?? 56;
        return clamp(x, y);
      });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(c);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bar.vertical, bar.collapsed, bar.hidden.length]);

  useEffect(() => {
    if (!open) return;
    const h = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener("pointerdown", h);
    return () => window.removeEventListener("pointerdown", h);
  }, [open]);

  const onGripDown = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || !pos) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y, id: e.pointerId };
    const rect = containerRef.current!.getBoundingClientRect();
    drag.current.dx = e.clientX - rect.left - pos.x;
    drag.current.dy = e.clientY - rect.top - pos.y;
  };
  const onGripMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const rect = containerRef.current!.getBoundingClientRect();
    setPos(clamp(e.clientX - rect.left - d.dx, e.clientY - rect.top - d.dy));
  };
  const onGripUp = (e: React.PointerEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    if (pos) setBar({ x: pos.x, y: pos.y });
  };

  const setTool = (t: ToolId) => setTools({ tool: t });
  const pickTool = (id: ToolId) => {
    if (id === "image") {
      p.onPickImage();
      return;
    }
    if (tools.tool === id && HAS_SETTINGS.includes(id)) setOpen(open === id ? null : id);
    else {
      setTool(id);
      setOpen(null);
    }
  };

  const visible = TOOL_DEFS.filter((t) => !bar.hidden.includes(t.id) || tools.tool === t.id);
  const vert = bar.vertical;
  const rightHalf = pos ? pos.x > cbox.w / 2 : false;
  const lowerHalf = pos ? pos.y > cbox.h / 2 : false;
  const popStyle: React.CSSProperties = vert
    ? { top: 0, [rightHalf ? "right" : "left"]: "calc(100% + 8px)" }
    : { [lowerHalf ? "bottom" : "top"]: "calc(100% + 8px)", [rightHalf ? "right" : "left"]: 0 };

  const tb = (active: boolean) =>
    `relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
      active ? "bg-neutral-900 text-white" : "text-neutral-600 hover:bg-neutral-100 active:bg-neutral-200"
    } disabled:opacity-30 disabled:hover:bg-transparent`;

  const activeColor =
    tools.tool === "pen"
      ? tools.pen.color
      : tools.tool === "pencil"
        ? tools.pencil.color
        : tools.tool === "highlighter"
          ? tools.highlighter.color
          : tools.tool === "shape"
            ? tools.shape.color
            : tools.tool === "text"
              ? tools.text.color
              : null;

  return (
    <div
      ref={ref}
      data-testid="floating-toolbar"
      className="absolute z-40 touch-none select-none"
      style={{ left: pos?.x ?? 0, top: pos?.y ?? 0, visibility: pos ? "visible" : "hidden" }}
    >
      <div
        className={`flex items-center gap-0.5 rounded-2xl border border-neutral-200 bg-white/95 p-1 shadow-[0_4px_24px_rgba(0,0,0,0.12)] backdrop-blur ${
          vert ? "flex-col" : "flex-row"
        }`}
      >
        <div
          className="inline-flex h-10 w-6 cursor-grab touch-none items-center justify-center text-neutral-400 active:cursor-grabbing"
          onPointerDown={onGripDown}
          onPointerMove={onGripMove}
          onPointerUp={onGripUp}
          onPointerCancel={onGripUp}
          title="Drag to move toolbar"
          data-testid="toolbar-grip"
          role="separator"
          aria-label="Move toolbar"
          style={vert ? { width: 40, height: 20 } : undefined}
        >
          <GripVertical size={16} className={vert ? "rotate-90" : ""} />
        </div>

        {bar.collapsed ? (
          (() => {
            const cur = TOOL_DEFS.find((t) => t.id === tools.tool)!;
            return (
              <button className={tb(true)} title={cur.label} onClick={() => setBar({ collapsed: false })}>
                <cur.icon size={19} />
              </button>
            );
          })()
        ) : (
          <>
            {visible.map((t) => (
              <button
                key={t.id}
                data-testid={`tool-${t.id}`}
                aria-label={t.label}
                aria-pressed={tools.tool === t.id}
                title={t.label}
                className={tb(tools.tool === t.id)}
                onClick={() => pickTool(t.id)}
              >
                <t.icon size={19} strokeWidth={1.8} />
                {tools.tool === t.id && activeColor && t.id !== "shape" && t.id !== "text" && (
                  <span className="absolute bottom-1 h-[3px] w-4 rounded-full ring-1 ring-white/60" style={{ background: activeColor }} />
                )}
              </button>
            ))}
            <Divider vert={vert} />
            <button data-testid="undo-btn" className={tb(false)} disabled={!p.canUndo} onClick={p.onUndo} aria-label="Undo" title="Undo">
              <Undo2 size={19} strokeWidth={1.8} />
            </button>
            <button data-testid="redo-btn" className={tb(false)} disabled={!p.canRedo} onClick={p.onRedo} aria-label="Redo" title="Redo">
              <Redo2 size={19} strokeWidth={1.8} />
            </button>
            <Divider vert={vert} />
            <button data-testid="tool-zoom" className={tb(open === "zoom")} onClick={() => setOpen(open === "zoom" ? null : "zoom")} aria-label="Zoom" title="Zoom">
              <ZoomIn size={19} strokeWidth={1.8} />
            </button>
          </>
        )}
        <button
          className={tb(open === "customize")}
          onClick={() => setOpen(open === "customize" ? null : "customize")}
          aria-label="Customize toolbar"
          title="Customize toolbar"
          data-testid="toolbar-customize"
        >
          <Settings2 size={18} strokeWidth={1.8} />
        </button>
      </div>

      {open && (
        <div
          className="absolute z-50 w-[272px] rounded-2xl border border-neutral-200 bg-white p-3 text-sm shadow-[0_8px_32px_rgba(0,0,0,0.16)]"
          style={popStyle}
          data-testid="tool-popover"
        >
          {open === "pen" && (
            <>
              <Title>Pen</Title>
              <Colors colors={PEN_COLORS} value={tools.pen.color} recent={tools.recentColors} onPick={(c) => setTools((t) => ({ pen: { ...t.pen, color: c }, recentColors: addRecent(t.recentColors, c) }))} />
              <Slider label="Thickness" min={1} max={16} step={0.5} value={tools.pen.size} onChange={(v) => setTools((t) => ({ pen: { ...t.pen, size: v } }))} preview={{ color: tools.pen.color, size: tools.pen.size }} />
              <p className="mt-2 text-[11px] leading-snug text-neutral-400">Pressure is used when the device reports it (Apple Pencil).</p>
            </>
          )}
          {open === "pencil" && (
            <>
              <Title>Pencil</Title>
              <Colors colors={PEN_COLORS} value={tools.pencil.color} recent={tools.recentColors} onPick={(c) => setTools((t) => ({ pencil: { ...t.pencil, color: c }, recentColors: addRecent(t.recentColors, c) }))} />
              <Slider label="Thickness" min={1} max={12} step={0.5} value={tools.pencil.size} onChange={(v) => setTools((t) => ({ pencil: { ...t.pencil, size: v } }))} preview={{ color: tools.pencil.color, size: tools.pencil.size, opacity: 0.65 }} />
            </>
          )}
          {open === "highlighter" && (
            <>
              <Title>Highlighter</Title>
              <Colors colors={HIGHLIGHT_COLORS} value={tools.highlighter.color} recent={[]} onPick={(c) => setTools((t) => ({ highlighter: { ...t.highlighter, color: c } }))} />
              <Slider label="Thickness" min={6} max={40} step={1} value={tools.highlighter.size} onChange={(v) => setTools((t) => ({ highlighter: { ...t.highlighter, size: v } }))} preview={{ color: tools.highlighter.color, size: Math.min(tools.highlighter.size, 22), opacity: tools.highlighter.opacity }} />
              <Slider label="Opacity" min={0.1} max={0.9} step={0.05} value={tools.highlighter.opacity} fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setTools((t) => ({ highlighter: { ...t.highlighter, opacity: v } }))} />
            </>
          )}
          {open === "eraser" && (
            <>
              <Title>Eraser</Title>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-1">
                {(["stroke", "partial"] as const).map((m) => (
                  <button key={m} data-testid={`eraser-${m}`} onClick={() => setTools((t) => ({ eraser: { ...t.eraser, mode: m } }))} className={`rounded-md py-1.5 text-xs ${tools.eraser.mode === m ? "bg-white font-medium shadow-sm" : "text-neutral-600"}`}>
                    {m === "stroke" ? "Whole stroke" : "Partial"}
                  </button>
                ))}
              </div>
              <Slider label="Size" min={6} max={80} step={1} value={tools.eraser.size} onChange={(v) => setTools((t) => ({ eraser: { ...t.eraser, size: v } }))} />
            </>
          )}
          {open === "shape" && (
            <>
              <Title>Shapes</Title>
              <div className="grid grid-cols-5 gap-1">
                {SHAPES.map((s) => (
                  <button
                    key={s.kind}
                    title={s.label}
                    aria-label={s.label}
                    data-testid={`shape-${s.kind}`}
                    onClick={() => setTools((t) => ({ shape: { ...t.shape, kind: s.kind } }))}
                    className={`h-10 rounded-lg text-xl leading-none ${tools.shape.kind === s.kind ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"}`}
                  >
                    {s.glyph}
                  </button>
                ))}
              </div>
              <div className="mt-3" />
              <Colors colors={PEN_COLORS} value={tools.shape.color} recent={tools.recentColors} onPick={(c) => setTools((t) => ({ shape: { ...t.shape, color: c }, recentColors: addRecent(t.recentColors, c) }))} />
              <Slider label="Line width" min={1} max={14} step={0.5} value={tools.shape.size} onChange={(v) => setTools((t) => ({ shape: { ...t.shape, size: v } }))} />
            </>
          )}
          {open === "text" && (
            <>
              <Title>Text</Title>
              <Colors colors={PEN_COLORS} value={tools.text.color} recent={tools.recentColors} onPick={(c) => setTools((t) => ({ text: { ...t.text, color: c }, recentColors: addRecent(t.recentColors, c) }))} />
              <Slider label="Font size" min={10} max={72} step={1} value={tools.text.size} onChange={(v) => setTools((t) => ({ text: { ...t.text, size: v } }))} />
              <p className="mt-2 text-[11px] leading-snug text-neutral-400">Tap the page to add a text box. Use Lasso to move or resize it.</p>
            </>
          )}
          {open === "zoom" && (
            <>
              <Title>Zoom · {p.zoomLabel}</Title>
              <div className="flex items-center gap-2">
                <button className="h-10 w-10 rounded-xl bg-neutral-100 hover:bg-neutral-200" onClick={() => p.onZoom(p.zoom / 1.2)} aria-label="Zoom out">
                  <ZoomOut size={18} className="mx-auto" />
                </button>
                <span className="w-14 text-center tabular-nums" data-testid="toolbar-zoom-value">{Math.round(p.zoom * 100)}%</span>
                <button className="h-10 w-10 rounded-xl bg-neutral-100 hover:bg-neutral-200" onClick={() => p.onZoom(p.zoom * 1.2)} aria-label="Zoom in">
                  <ZoomIn size={18} className="mx-auto" />
                </button>
                <button className="ml-auto flex h-10 items-center gap-1 rounded-xl bg-neutral-100 px-3 text-xs hover:bg-neutral-200" onClick={p.onFit}>
                  <ChevronsLeftRight size={15} /> Fit
                </button>
              </div>
              <p className="mt-2 text-[11px] text-neutral-400">Applies to the panel you used last. Each panel zooms independently.</p>
            </>
          )}
          {open === "customize" && (
            <>
              <Title>Toolbar</Title>
              <div className="grid grid-cols-3 gap-1">
                {TOOL_DEFS.map((t) => {
                  const on = !bar.hidden.includes(t.id);
                  return (
                    <button key={t.id} onClick={() => setBar((b) => ({ hidden: on ? [...b.hidden, t.id] : b.hidden.filter((x) => x !== t.id) }))} className={`flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs ${on ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-500"}`} aria-pressed={on}>
                      <t.icon size={14} /> <span className="truncate">{t.label.split(" ")[0]}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 space-y-2">
                <Toggle label="Vertical toolbar" on={bar.vertical} onChange={(v) => setBar({ vertical: v })} />
                <Toggle label="Collapse to active tool" on={bar.collapsed} onChange={(v) => setBar({ collapsed: v })} />
                <Toggle label="Draw with finger" on={p.prefs.fingerDrawing} onChange={(v) => p.setPrefs({ fingerDrawing: v })} testId="toggle-finger" />
                <Toggle label="Pencil detected → finger scrolls" on={p.prefs.autoPencilOnly} onChange={(v) => p.setPrefs({ autoPencilOnly: v })} />
              </div>
              <button
                className="mt-3 w-full rounded-lg bg-neutral-100 py-2 text-xs text-neutral-700 hover:bg-neutral-200"
                onClick={() => {
                  setBar({ x: null, y: null, vertical: false, collapsed: false, hidden: [] });
                  setPos(null);
                  setOpen(null);
                  setTimeout(() => {
                    const c = containerRef.current,
                      el = ref.current;
                    if (c && el) setPos({ x: (c.clientWidth - el.offsetWidth) / 2, y: 56 });
                  }, 50);
                }}
              >
                Reset toolbar
              </button>
              <p className="mt-2 text-[11px] leading-snug text-neutral-400">Palm rejection is best-effort: touches right after Pencil input are ignored. Native-level rejection is not available to web apps.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function addRecent(list: string[], c: string) {
  return [c, ...list.filter((x) => x !== c)].slice(0, 6);
}

function Divider({ vert }: { vert: boolean }) {
  return <div className={vert ? "my-0.5 h-px w-7 bg-neutral-200" : "mx-0.5 h-6 w-px bg-neutral-200"} />;
}

function Title({ children }: { children: ReactNode }) {
  return <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">{children}</p>;
}

function Colors({ colors, value, recent, onPick }: { colors: string[]; value: string; recent: string[]; onPick: (c: string) => void }) {
  const all = [...colors, ...recent.filter((r) => !colors.includes(r))];
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="color-row">
      {all.map((c) => (
        <button
          key={c}
          aria-label={`Color ${c}`}
          data-testid={`color-${c.replace("#", "")}`}
          onClick={() => onPick(c)}
          className={`h-7 w-7 rounded-full border border-black/10 ${value.toLowerCase() === c.toLowerCase() ? "ring-2 ring-neutral-900 ring-offset-2" : ""}`}
          style={{ background: c }}
        />
      ))}
      <label className="relative h-7 w-7 cursor-pointer overflow-hidden rounded-full border border-dashed border-neutral-300" title="Custom color">
        <span className="absolute inset-0" style={{ background: "conic-gradient(red, yellow, lime, aqua, blue, magenta, red)" }} />
        <input type="color" aria-label="Custom color" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => onPick(e.target.value)} />
      </label>
    </div>
  );
}

function Slider({
  label,
  min,
  max,
  step,
  value,
  onChange,
  preview,
  fmt,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
  preview?: { color: string; size: number; opacity?: number };
  fmt?: (v: number) => string;
}) {
  return (
    <div className="mt-3">
      <div className="mb-1 flex justify-between text-xs text-neutral-500">
        <span>{label}</span>
        <span className="tabular-nums">{fmt ? fmt(value) : value}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={(e) => onChange(parseFloat(e.target.value))} className="h-6 w-full accent-neutral-900" />
      {preview && (
        <div className="mt-1 flex h-8 items-center rounded-lg bg-neutral-50 px-3">
          <div className="w-full rounded-full" style={{ height: Math.max(1, preview.size), background: preview.color, opacity: preview.opacity ?? 1 }} />
        </div>
      )}
    </div>
  );
}

function Toggle({ label, on, onChange, testId }: { label: string; on: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <button data-testid={testId} role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-center justify-between text-left text-xs text-neutral-700">
      <span>{label}</span>
      <span className={`relative h-5 w-9 rounded-full transition-colors ${on ? "bg-neutral-900" : "bg-neutral-300"}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? "left-[18px]" : "left-0.5"}`} />
      </span>
    </button>
  );
}
