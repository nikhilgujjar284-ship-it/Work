import type { TextObj } from "../types";

export const TEXT_FONT = `-apple-system, "SF Pro Text", "Segoe UI", Helvetica, Arial, sans-serif`;
export const LINE_HEIGHT = 1.3;

let measureCtx: CanvasRenderingContext2D | null = null;
function ctx(): CanvasRenderingContext2D {
  if (!measureCtx) {
    measureCtx = document.createElement("canvas").getContext("2d")!;
  }
  return measureCtx;
}

export interface TextLayout {
  lines: string[];
  height: number;
  lineHeight: number;
}

const cache = new Map<string, TextLayout>();

export function layoutText(o: Pick<TextObj, "text" | "w" | "fontSize">): TextLayout {
  const key = `${o.fontSize}|${Math.round(o.w)}|${o.text}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = ctx();
  c.font = `${o.fontSize}px ${TEXT_FONT}`;
  const lines: string[] = [];
  for (const para of o.text.split("\n")) {
    if (para === "") {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of para.split(/(\s+)/)) {
      const test = line + word;
      if (c.measureText(test).width <= o.w || line === "") {
        line = test;
        // break very long words
        while (c.measureText(line).width > o.w && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && c.measureText(line.slice(0, cut)).width > o.w) cut--;
          lines.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      } else {
        lines.push(line.trimEnd());
        line = word.trimStart();
      }
    }
    lines.push(line);
  }
  const lineHeight = o.fontSize * LINE_HEIGHT;
  const res = { lines, lineHeight, height: Math.max(lines.length, 1) * lineHeight };
  if (cache.size > 500) cache.clear();
  cache.set(key, res);
  return res;
}
