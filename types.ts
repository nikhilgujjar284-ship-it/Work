export type PaperTemplate = "blank" | "ruled" | "grid" | "dotted";
export type Orientation = "portrait" | "landscape";
export type ToolId =
  | "pointer"
  | "pen"
  | "pencil"
  | "highlighter"
  | "eraser"
  | "lasso"
  | "text"
  | "shape"
  | "image";
export type ShapeKind =
  | "line"
  | "arrow"
  | "rect"
  | "ellipse"
  | "triangle"
  | "diamond"
  | "pentagon"
  | "hexagon"
  | "star";

export interface StrokeObj {
  type: "stroke";
  id: string;
  tool: "pen" | "pencil" | "highlighter";
  color: string;
  size: number;
  opacity: number;
  /** flat array: x, y, pressure, x, y, pressure ... (page coordinates) */
  points: number[];
}
export interface ShapeObj {
  type: "shape";
  id: string;
  kind: ShapeKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  size: number;
}
export interface TextObj {
  type: "text";
  id: string;
  x: number;
  y: number;
  w: number;
  fontSize: number;
  color: string;
  text: string;
}
export interface ImageObj {
  type: "image";
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  blobId: string;
}
export type PageObject = StrokeObj | ShapeObj | TextObj | ImageObj;

export interface PageRecord {
  id: string;
  docId: string;
  template: PaperTemplate;
  orientation: Orientation;
  width: number;
  height: number;
  paperColor: string;
  objects: PageObject[];
  /** 1-based PDF page number when this page is an annotation layer over a PDF page */
  pdfPage?: number;
  updatedAt: number;
}

export interface DocRecord {
  id: string;
  kind: "notebook" | "pdf";
  title: string;
  folderId: string | null;
  createdAt: number;
  updatedAt: number;
  openedAt: number;
  pageOrder: string[];
  template: PaperTemplate;
  orientation: Orientation;
  pdfBlobId?: string;
  /** notebook <-> PDF link used by the split workspace */
  linkedId?: string | null;
  thumb?: string;
  bytes?: number;
}

export interface FolderRecord {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: number;
  updatedAt: number;
}

export const PAGE_W = 794;
export const PAGE_H = 1123;
export const PDF_UNIT = 96 / 72;

export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
