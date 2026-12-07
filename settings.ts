"use client";

import { useCallback, useEffect, useState } from "react";
import type { ShapeKind, ToolId } from "./types";

/* Small preferences only (localStorage). Documents live in IndexedDB. */

export interface ToolSettings {
  tool: ToolId;
  pen: { color: string; size: number };
  pencil: { color: string; size: number };
  highlighter: { color: string; size: number; opacity: number };
  eraser: { size: number; mode: "stroke" | "partial" };
  shape: { kind: ShapeKind; color: string; size: number };
  text: { color: string; size: number };
  recentColors: string[];
}

export interface ToolbarPrefs {
  x: number | null;
  y: number | null;
  vertical: boolean;
  collapsed: boolean;
  hidden: ToolId[];
}

export interface Prefs {
  fingerDrawing: boolean;
  autoPencilOnly: boolean;
  split: number;
  view: "grid" | "list";
}

export const PEN_COLORS = ["#111827", "#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#6b7280"];
export const HIGHLIGHT_COLORS = ["#facc15", "#4ade80", "#f472b6", "#38bdf8", "#fb923c", "#a78bfa"];

export const defaultTools: ToolSettings = {
  tool: "pen",
  pen: { color: "#111827", size: 3 },
  pencil: { color: "#374151", size: 2.5 },
  highlighter: { color: "#facc15", size: 18, opacity: 0.4 },
  eraser: { size: 18, mode: "stroke" },
  shape: { kind: "rect", color: "#111827", size: 3 },
  text: { color: "#111827", size: 22 },
  recentColors: [],
};

export const defaultToolbar: ToolbarPrefs = { x: null, y: null, vertical: false, collapsed: false, hidden: [] };
export const defaultPrefs: Prefs = { fingerDrawing: true, autoPencilOnly: true, split: 50, view: "grid" };

function usePersisted<T extends object>(key: string, def: T) {
  const [value, setValue] = useState<T>(def);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (raw) setValue({ ...def, ...JSON.parse(raw) });
    } catch {}
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const update = useCallback(
    (patch: Partial<T> | ((v: T) => Partial<T>)) => {
      setValue((v) => {
        const next = { ...v, ...(typeof patch === "function" ? patch(v) : patch) };
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [key],
  );
  return [value, update, ready] as const;
}

export const useToolSettings = () => usePersisted<ToolSettings>("eduspace.tools.v1", defaultTools);
export const useToolbarPrefs = () => usePersisted<ToolbarPrefs>("eduspace.toolbar.v1", defaultToolbar);
export const usePrefs = () => usePersisted<Prefs>("eduspace.prefs.v1", defaultPrefs);
