"use client";

import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CloudOff,
  Download,
  FileText,
  Loader2,
  Maximize,
  Share2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { exportAnnotatedPdf, exportNotebookPdf, canShareFiles, downloadBlob, safeName, shareBlob } from "@/lib/export/pdf";
import { DocSession } from "@/lib/notebook/session";
import { loadPdf, type PDFDocumentProxy } from "@/lib/pdf/pdfjs";
import { getBlob, getDoc, listDocs, requestPersistence } from "@/lib/storage/db";
import { ensureLinkedNotebook, importPdf } from "@/lib/storage/library";
import { usePrefs, useToolSettings, useToolbarPrefs } from "@/lib/settings";
import type { DocRecord } from "@/lib/types";
import { FloatingToolbar } from "./FloatingToolbar";
import { Panel, useSessionVersion, type PanelHandle } from "./Panel";

type Layout = "split" | "pdf" | "notebook";
type Which = "pdf" | "notebook";

interface Loaded {
  nb: DocSession;
  pdfS: DocSession | null;
  pdfProxy: PDFDocumentProxy | null;
  pdfBytes: ArrayBuffer | null;
  primary: Which;
}

async function loadPdfSide(rec: DocRecord) {
  const session = await DocSession.load(rec.id);
  if (!session || !rec.pdfBlobId) throw new Error("The PDF could not be found.");
  const blob = await getBlob(rec.pdfBlobId);
  if (!blob) throw new Error("The PDF file data is missing from storage.");
  const bytes = await blob.arrayBuffer();
  const proxy = await loadPdf(bytes);
  session.setThumbPdf(proxy);
  return { session, bytes, proxy };
}

export function Workspace({ docId }: { docId: string }) {
  const router = useRouter();
  const [data, setData] = useState<Loaded | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout>("split");
  const [active, setActive] = useState<Which>("notebook");
  const [zoom, setZoom] = useState<Record<Which, number>>({ pdf: 0.8, notebook: 0.8 });
  const [toast, setToast] = useState<string | null>(null);
  const [landscape, setLandscape] = useState(true);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [tools, setTools] = useToolSettings();
  const [bar, setBar] = useToolbarPrefs();
  const [prefs, setPrefs] = usePrefs();
  const containerRef = useRef<HTMLDivElement>(null);
  const pdfPanel = useRef<PanelHandle>(null);
  const nbPanel = useRef<PanelHandle>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dataRef = useRef<Loaded | null>(null);
  dataRef.current = data;

  const notify = useCallback((m: string) => {
    setToast(m);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  /* ---------- load ---------- */
  useEffect(() => {
    let cancelled = false;
    let proxy: PDFDocumentProxy | null = null;
    (async () => {
      try {
        requestPersistence();
        const doc = await getDoc(docId);
        if (!doc) throw new Error("This document no longer exists.");
        let nbRec: DocRecord | null = null;
        let pdfRec: DocRecord | null = null;
        if (doc.kind === "pdf") {
          pdfRec = doc;
          nbRec = await ensureLinkedNotebook(doc);
        } else {
          nbRec = doc;
          if (doc.linkedId) {
            const l = await getDoc(doc.linkedId);
            if (l && l.kind === "pdf") pdfRec = l;
          }
        }
        const nb = await DocSession.load(nbRec.id);
        if (!nb) throw new Error("Notebook not found.");
        let pdfS: DocSession | null = null;
        let bytes: ArrayBuffer | null = null;
        if (pdfRec) {
          const r = await loadPdfSide(pdfRec);
          pdfS = r.session;
          bytes = r.bytes;
          proxy = r.proxy;
        }
        if (cancelled) return;
        const primary: Which = doc.kind === "pdf" ? "pdf" : "notebook";
        (primary === "pdf" ? pdfS! : nb).touchOpened();
        setData({ nb, pdfS, pdfProxy: proxy, pdfBytes: bytes, primary });
        setActive(primary);
        setLayout(pdfS ? "split" : "notebook");
        document.title = `${doc.title} · EduSpace`;
      } catch (e) {
        if (!cancelled) setFatal(e instanceof Error ? e.message : "Could not open this document.");
      }
    })();
    return () => {
      cancelled = true;
      const d = dataRef.current;
      void d?.nb.flush();
      void d?.pdfS?.flush();
    };
  }, [docId]);

  const nb = data?.nb ?? null;
  const pdfS = data?.pdfS ?? null;
  useSessionVersion(nb);
  useSessionVersion(pdfS);

  /* ---------- data-loss protection ---------- */
  useEffect(() => {
    const flushAll = () => {
      void dataRef.current?.nb.flush();
      void dataRef.current?.pdfS?.flush();
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") flushAll();
    };
    const onBefore = (e: BeforeUnloadEvent) => {
      const d = dataRef.current;
      if (d && (d.nb.hasUnsaved || d.pdfS?.hasUnsaved)) {
        flushAll();
        e.preventDefault();
        e.returnValue = "";
      }
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", flushAll);
    window.addEventListener("beforeunload", onBefore);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", flushAll);
      window.removeEventListener("beforeunload", onBefore);
    };
  }, []);

  /* ---------- orientation ---------- */
  useEffect(() => {
    const f = () => setLandscape(window.innerWidth >= window.innerHeight && window.innerWidth >= 700);
    f();
    window.addEventListener("resize", f);
    window.addEventListener("orientationchange", f);
    return () => {
      window.removeEventListener("resize", f);
      window.removeEventListener("orientationchange", f);
    };
  }, []);

  const activeSession = active === "pdf" && pdfS ? pdfS : nb;
  const undo = useCallback(() => {
    const s = active === "pdf" && dataRef.current?.pdfS ? dataRef.current.pdfS : dataRef.current?.nb;
    s?.undo();
  }, [active]);
  const redo = useCallback(() => {
    const s = active === "pdf" && dataRef.current?.pdfS ? dataRef.current.pdfS : dataRef.current?.nb;
    s?.redo();
  }, [active]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [undo, redo]);

  const onPenSeen = useCallback(() => {
    if (prefs.autoPencilOnly && prefs.fingerDrawing) {
      setPrefs({ fingerDrawing: false });
      notify("Apple Pencil detected — your finger now scrolls. Change this in toolbar settings.");
    }
  }, [prefs.autoPencilOnly, prefs.fingerDrawing, setPrefs, notify]);

  const panelFor = (w: Which) => (w === "pdf" ? pdfPanel : nbPanel);

  const onImageFile = async (f: File | undefined) => {
    if (!f) return;
    const w: Which = active === "pdf" && pdfS ? "pdf" : "notebook";
    await panelFor(w).current?.insertImage(f);
    setTools({ tool: "lasso" });
  };

  /* ---------- attach pdf to a notebook ---------- */
  const attachPdf = async (rec: DocRecord) => {
    if (!nb) return;
    try {
      const r = await loadPdfSide(rec);
      nb.setLink(rec.id);
      setData((d) => (d ? { ...d, pdfS: r.session, pdfProxy: r.proxy, pdfBytes: r.bytes } : d));
      setLayout("split");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not open the PDF.");
    }
  };
  const importAndAttach = async (f: File) => {
    try {
      notify("Importing PDF…");
      const rec = await importPdf(f, nb?.doc.folderId ?? null);
      // importPdf created standalone PDF doc; link it to this notebook
      await attachPdf(rec);
      setToast(null);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Import failed.");
    }
  };

  /* ---------- export ---------- */
  const runExport = async (what: "notebook" | "annotated", share: boolean) => {
    const d = dataRef.current;
    if (!d) return;
    setExportOpen(false);
    try {
      await Promise.all([d.nb.flush(), d.pdfS?.flush()]);
      const prog = (i: number, n: number) => setExportMsg(`Exporting page ${Math.min(i + 1, n)} of ${n}…`);
      let blob: Blob, name: string;
      if (what === "annotated") {
        if (!d.pdfS || !d.pdfBytes) throw new Error("No PDF is open.");
        blob = await exportAnnotatedPdf(d.pdfS, d.pdfBytes, prog);
        name = `${safeName(d.pdfS.doc.title)} (annotated).pdf`;
      } else {
        blob = await exportNotebookPdf(d.nb, prog);
        name = `${safeName(d.nb.doc.title)}.pdf`;
      }
      if (share) {
        const ok = await shareBlob(blob, name);
        if (!ok) {
          downloadBlob(blob, name);
          notify("Sharing isn't available here — the file was downloaded instead.");
        }
      } else {
        downloadBlob(blob, name);
        notify(`Exported ${name}`);
      }
    } catch (e) {
      notify(e instanceof Error ? `Export failed: ${e.message}` : "Export failed.");
    } finally {
      setExportMsg(null);
    }
  };

  const goBack = async () => {
    await Promise.all([nb?.flush(), pdfS?.flush()]);
    router.push("/");
  };

  const toggleBrowserFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => notify("Full screen isn't supported in this browser."));
  };

  /* ---------- divider ---------- */
  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const moveDrag = (e: React.PointerEvent) => {
    if (!(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) return;
    const r = containerRef.current!.getBoundingClientRect();
    const pct = landscape ? ((e.clientX - r.left) / r.width) * 100 : ((e.clientY - r.top) / r.height) * 100;
    setPrefs({ split: Math.round(Math.max(20, Math.min(80, pct)) * 10) / 10 });
  };

  if (fatal)
    return (
      <div className="grid h-dvh place-items-center bg-neutral-50 p-6">
        <div className="max-w-sm text-center">
          <AlertTriangle className="mx-auto mb-3 text-neutral-400" />
          <p className="mb-4 text-sm text-neutral-700">{fatal}</p>
          <Link href="/" className="rounded-lg bg-neutral-900 px-4 py-2 text-sm text-white">
            Back to library
          </Link>
        </div>
      </div>
    );

  const statuses = [nb, pdfS].filter(Boolean) as DocSession[];
  const errored = statuses.find((s) => s.status === "error");
  const saving = statuses.some((s) => s.status === "saving" || s.status === "dirty");
  const primarySession = data ? (data.primary === "pdf" && pdfS ? pdfS : nb) : null;

  const wrapStyle = (w: Which): React.CSSProperties => {
    const shown = layout === "split" || layout === w;
    if (!shown) return { flex: "0 0 0px", width: 0, height: 0, overflow: "hidden", pointerEvents: "none" };
    if (layout === "split") return { flex: `0 0 ${prefs.split}%`, minWidth: 0, minHeight: 0, ...(w === "notebook" ? { flex: "1 1 0%" } : {}) };
    return { flex: "1 1 0%", minWidth: 0, minHeight: 0 };
  };
  const zoomOf = zoom[active];
  const activePanel = panelFor(active === "pdf" && pdfS ? "pdf" : "notebook");

  return (
    <div className="flex h-dvh flex-col bg-white text-neutral-900" data-testid="workspace">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-neutral-200 bg-white px-2 sm:px-3">
        <button onClick={goBack} className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-sm text-neutral-700 hover:bg-neutral-100" data-testid="back-btn" aria-label="Back to library">
          <ArrowLeft size={17} /> <span className="hidden sm:inline">Library</span>
        </button>
        <TitleInput key={primarySession?.doc.id} value={primarySession?.doc.title ?? ""} onCommit={(t) => primarySession?.rename(t)} />
        <div className="ml-auto flex items-center gap-1.5">
          <SaveBadge saving={saving} error={!!errored} />
          <div className="flex rounded-lg bg-neutral-100 p-0.5 text-xs" role="group" aria-label="Layout">
            {(
              [
                ["pdf", "PDF"],
                ["split", "50 / 50"],
                ["notebook", "Notebook"],
              ] as [Layout, string][]
            ).map(([k, l]) => (
              <button key={k} data-testid={`layout-${k}`} aria-pressed={layout === k} onClick={() => setLayout(k)} className={`rounded-md px-2.5 py-1.5 ${layout === k ? "bg-white font-medium shadow-sm" : "text-neutral-600 hover:text-neutral-900"}`}>
                {l}
              </button>
            ))}
          </div>
          <div className="relative">
            <button data-testid="export-btn" onClick={() => setExportOpen((v) => !v)} className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm text-neutral-700 hover:bg-neutral-100" aria-label="Export">
              <Download size={16} /> <span className="hidden md:inline">Export</span>
            </button>
            {exportOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setExportOpen(false)} />
                <div className="absolute right-0 top-10 z-50 w-64 rounded-xl border border-neutral-200 bg-white p-1.5 text-sm shadow-lg">
                  <ExportItem testId="export-notebook" icon={<FileText size={15} />} label="Notebook as PDF" onClick={() => runExport("notebook", false)} />
                  <ExportItem testId="export-annotated" icon={<FileText size={15} />} label="Annotated PDF" disabled={!pdfS} onClick={() => runExport("annotated", false)} />
                  {canShareFiles() && (
                    <>
                      <div className="my-1 border-t border-neutral-100" />
                      <ExportItem icon={<Share2 size={15} />} label="Share notebook…" onClick={() => runExport("notebook", true)} />
                      <ExportItem icon={<Share2 size={15} />} label="Share annotated PDF…" disabled={!pdfS} onClick={() => runExport("annotated", true)} />
                    </>
                  )}
                </div>
              </>
            )}
          </div>
          <button onClick={toggleBrowserFullscreen} className="hidden h-9 w-9 items-center justify-center rounded-lg text-neutral-700 hover:bg-neutral-100 sm:inline-flex" aria-label="Browser full screen" title="Browser full screen">
            <Maximize size={16} />
          </button>
        </div>
      </header>

      {errored && (
        <div className="flex items-center gap-2 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert" data-testid="save-error">
          <CloudOff size={16} /> {errored.error} Your work is kept in memory — don&apos;t close this tab.
          <button className="ml-auto rounded-md bg-red-600 px-2 py-1 text-xs text-white" onClick={() => void errored.flush()}>
            Retry now
          </button>
        </div>
      )}

      <div ref={containerRef} className={`relative flex min-h-0 flex-1 overflow-hidden ${landscape ? "flex-row" : "flex-col"}`}>
        {!data ? (
          <div className="grid flex-1 place-items-center text-sm text-neutral-500">
            <Loader2 className="animate-spin" />
          </div>
        ) : (
          <>
            <div style={wrapStyle("pdf")} className="min-h-0 min-w-0">
              <Panel
                ref={pdfPanel}
                kind="pdf"
                label="PDF"
                session={pdfS}
                pdf={data.pdfProxy}
                tools={tools}
                fingerDrawing={prefs.fingerDrawing}
                onPenSeen={onPenSeen}
                active={active === "pdf"}
                onActivate={() => setActive("pdf")}
                zoom={zoom.pdf}
                onZoom={(z) => setZoom((s) => ({ ...s, pdf: z }))}
                isFull={layout === "pdf"}
                onToggleFull={() => setLayout(layout === "pdf" ? "split" : "pdf")}
                onError={notify}
                empty={<PdfPicker currentId={nb?.doc.id} onPick={attachPdf} onImport={importAndAttach} />}
              />
            </div>
            {layout === "split" && (
              <div
                role="separator"
                aria-orientation={landscape ? "vertical" : "horizontal"}
                aria-valuenow={Math.round(prefs.split)}
                aria-valuemin={20}
                aria-valuemax={80}
                tabIndex={0}
                data-testid="split-divider"
                title="Drag to resize · double-click to reset"
                className={`group relative z-30 shrink-0 touch-none bg-neutral-200 outline-none hover:bg-neutral-300 focus-visible:bg-blue-300 ${landscape ? "w-[3px] cursor-col-resize" : "h-[3px] cursor-row-resize"}`}
                onPointerDown={startDrag}
                onPointerMove={moveDrag}
                onDoubleClick={() => setPrefs({ split: 50 })}
                onKeyDown={(e) => {
                  const step = e.shiftKey ? 10 : 2;
                  const dec = landscape ? "ArrowLeft" : "ArrowUp";
                  const inc = landscape ? "ArrowRight" : "ArrowDown";
                  if (e.key === dec) setPrefs({ split: Math.max(20, prefs.split - step) });
                  if (e.key === inc) setPrefs({ split: Math.min(80, prefs.split + step) });
                }}
              >
                <span className={`absolute rounded-full border border-neutral-300 bg-white shadow ${landscape ? "left-1/2 top-1/2 h-10 w-3 -translate-x-1/2 -translate-y-1/2" : "left-1/2 top-1/2 h-3 w-10 -translate-x-1/2 -translate-y-1/2"}`} />
                <span className={`absolute ${landscape ? "-left-2 -right-2 inset-y-0" : "-top-2 -bottom-2 inset-x-0"}`} />
              </div>
            )}
            <div style={wrapStyle("notebook")} className="min-h-0 min-w-0">
              <Panel
                ref={nbPanel}
                kind="notebook"
                label="Notebook"
                session={nb}
                pdf={null}
                tools={tools}
                fingerDrawing={prefs.fingerDrawing}
                onPenSeen={onPenSeen}
                active={active === "notebook"}
                onActivate={() => setActive("notebook")}
                zoom={zoom.notebook}
                onZoom={(z) => setZoom((s) => ({ ...s, notebook: z }))}
                isFull={layout === "notebook"}
                onToggleFull={() => setLayout(layout === "notebook" ? (pdfS ? "split" : "notebook") : "notebook")}
                onError={notify}
              />
            </div>
            <FloatingToolbar
              containerRef={containerRef}
              tools={tools}
              setTools={setTools}
              bar={bar}
              setBar={setBar}
              prefs={prefs}
              setPrefs={setPrefs}
              canUndo={!!activeSession?.canUndo}
              canRedo={!!activeSession?.canRedo}
              onUndo={undo}
              onRedo={redo}
              onPickImage={() => fileRef.current?.click()}
              zoom={zoomOf}
              zoomLabel={active === "pdf" && pdfS ? "PDF" : "Notebook"}
              onZoom={(z) => setZoom((s) => ({ ...s, [active]: Math.max(0.25, Math.min(4, z)) }))}
              onFit={() => activePanel.current?.fitWidth()}
            />
          </>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          data-testid="image-input"
          onChange={(e) => {
            void onImageFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      {(toast || exportMsg) && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[60] flex justify-center px-4" role="status" data-testid="toast">
          <div className="pointer-events-auto flex items-center gap-2 rounded-full bg-neutral-900 px-4 py-2.5 text-sm text-white shadow-lg">
            {exportMsg && <Loader2 size={15} className="animate-spin" />}
            {exportMsg ?? toast}
          </div>
        </div>
      )}
    </div>
  );
}

function SaveBadge({ saving, error }: { saving: boolean; error: boolean }) {
  return (
    <span className="mr-1 hidden items-center gap-1 text-xs text-neutral-500 md:inline-flex" data-testid="save-status" data-state={error ? "error" : saving ? "saving" : "saved"}>
      {error ? (
        <>
          <CloudOff size={14} className="text-red-500" /> Not saved
        </>
      ) : saving ? (
        <>
          <Loader2 size={14} className="animate-spin" /> Saving…
        </>
      ) : (
        <>
          <Check size={14} className="text-emerald-500" /> Saved
        </>
      )}
    </span>
  );
}

function ExportItem({ icon, label, onClick, disabled, testId }: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean; testId?: string }) {
  return (
    <button data-testid={testId} disabled={disabled} onClick={onClick} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 text-left text-neutral-800 hover:bg-neutral-100 disabled:opacity-40">
      {icon} {label}
    </button>
  );
}

function TitleInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setV(value);
  }, [value]);
  return (
    <input
      data-testid="doc-title"
      aria-label="Document title"
      className="h-9 min-w-0 max-w-[40vw] flex-1 rounded-lg bg-transparent px-2 text-[15px] font-semibold outline-none hover:bg-neutral-100 focus:bg-neutral-100 sm:max-w-sm sm:flex-none"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => onCommit(v)}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

function PdfPicker({ currentId, onPick, onImport }: { currentId?: string; onPick: (d: DocRecord) => void; onImport: (f: File) => void }) {
  const [pdfs, setPdfs] = useState<DocRecord[] | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    listDocs().then((d) => setPdfs(d.filter((x) => x.kind === "pdf" && x.id !== currentId)));
  }, [currentId]);
  return (
    <div className="mx-auto flex h-full max-w-sm flex-col items-center justify-center gap-3 p-6 text-center">
      <FileText className="text-neutral-300" size={36} />
      <h3 className="text-sm font-semibold text-neutral-800">No PDF beside this notebook</h3>
      <p className="text-xs text-neutral-500">Open a PDF on this side to read and annotate it while you take notes.</p>
      <button data-testid="attach-import" onClick={() => ref.current?.click()} className="rounded-lg bg-neutral-900 px-4 py-2 text-sm text-white">
        Import a PDF…
      </button>
      <input ref={ref} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => e.target.files?.[0] && onImport(e.target.files[0])} />
      {pdfs && pdfs.length > 0 && (
        <div className="w-full">
          <p className="mb-1 mt-2 text-[11px] uppercase tracking-wide text-neutral-400">From your library</p>
          <div className="max-h-48 overflow-auto rounded-xl border border-neutral-200 bg-white">
            {pdfs.map((d) => (
              <button key={d.id} onClick={() => onPick(d)} className="flex w-full items-center gap-2 border-b border-neutral-100 px-3 py-2 text-left text-sm last:border-0 hover:bg-neutral-50">
                <FileText size={15} className="shrink-0 text-neutral-400" /> <span className="truncate">{d.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
