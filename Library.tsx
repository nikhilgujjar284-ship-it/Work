"use client";

import {
  BookOpen,
  ChevronRight,
  Clock,
  Copy,
  Ellipsis,
  FileText,
  FileUp,
  Folder as FolderIcon,
  FolderInput,
  FolderPlus,
  LayoutGrid,
  List,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { StorageError, requestPersistence } from "@/lib/storage/db";
import {
  createFolder,
  createNotebook,
  deleteDoc,
  deleteFolder,
  duplicateDoc,
  importPdf,
  loadLibrary,
  moveDoc,
  renameDoc,
  renameFolder,
} from "@/lib/storage/library";
import { usePrefs } from "@/lib/settings";
import type { DocRecord, FolderRecord, Orientation, PaperTemplate } from "@/lib/types";

type Section = "home" | "notebooks" | "pdfs";
type Dialog =
  | { t: "notebook" }
  | { t: "folder" }
  | { t: "rename"; kind: "doc" | "folder"; id: string; name: string }
  | { t: "move"; doc: DocRecord }
  | { t: "delete"; kind: "doc" | "folder"; id: string; name: string };

function ago(ts: number) {
  const s = Math.max(1, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return new Date(ts).toLocaleDateString();
}

export function Library() {
  const router = useRouter();
  const [docs, setDocs] = useState<DocRecord[]>([]);
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<Section>("home");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [menu, setMenu] = useState<{ kind: "doc" | "folder"; id: string; scope: string } | null>(null);
  const [newMenu, setNewMenu] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [prefs, setPrefs] = usePrefs();
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const l = await loadLibrary();
      setDocs(l.docs);
      setFolders(l.folders);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read your library.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    void requestPersistence();
  }, [refresh]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(e instanceof StorageError || e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  };

  const doImport = (files: FileList | File[] | null) => {
    const list = Array.from(files ?? []).filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
    if (!list.length) {
      setError("Please choose a PDF file.");
      return;
    }
    void run("Importing PDF…", async () => {
      let last: DocRecord | null = null;
      for (const f of list) last = await importPdf(f, folderId);
      if (list.length === 1 && last) router.push(`/doc/${last.id}`);
    });
  };

  const q = query.trim().toLowerCase();
  const byRecent = useMemo(() => [...docs].sort((a, b) => b.openedAt - a.openedAt), [docs]);
  const byUpdated = useMemo(() => [...docs].sort((a, b) => b.updatedAt - a.updatedAt), [docs]);

  const currentFolder = folders.find((f) => f.id === folderId) ?? null;
  const crumbs = useMemo(() => {
    const out: FolderRecord[] = [];
    let f = currentFolder;
    while (f) {
      out.unshift(f);
      f = folders.find((x) => x.id === f!.parentId) ?? null;
    }
    return out;
  }, [currentFolder, folders]);

  let shownFolders: FolderRecord[] = [];
  let shownDocs: DocRecord[] = [];
  let title = "Library";
  if (q) {
    shownFolders = folders.filter((f) => f.name.toLowerCase().includes(q));
    shownDocs = byUpdated.filter((d) => d.title.toLowerCase().includes(q));
    title = `Results for “${query.trim()}”`;
  } else if (section === "notebooks") {
    shownDocs = byUpdated.filter((d) => d.kind === "notebook");
    title = "Notebooks";
  } else if (section === "pdfs") {
    shownDocs = byUpdated.filter((d) => d.kind === "pdf");
    title = "PDFs";
  } else {
    shownFolders = folders.filter((f) => f.parentId === folderId).sort((a, b) => a.name.localeCompare(b.name));
    shownDocs = byUpdated.filter((d) => d.folderId === folderId);
    title = currentFolder ? currentFolder.name : "All documents";
  }
  const showRecent = !q && section === "home" && !folderId && docs.length > 0;
  const view = prefs.view;

  const folderPath = (f: FolderRecord): string => {
    const p = folders.find((x) => x.id === f.parentId);
    return p ? `${folderPath(p)} / ${f.name}` : f.name;
  };

  const docMenu = (d: DocRecord, scope = "main") => (
    <ItemMenu
      testId={`menu-${d.id}`}
      open={menu?.kind === "doc" && menu.id === d.id && menu.scope === scope}
      onToggle={(o) => setMenu(o ? { kind: "doc", id: d.id, scope } : null)}
      items={[
        { icon: <Pencil size={15} />, label: "Rename", onClick: () => setDialog({ t: "rename", kind: "doc", id: d.id, name: d.title }) },
        { icon: <Copy size={15} />, label: "Duplicate", onClick: () => void run("Duplicating…", async () => void (await duplicateDoc(d))) },
        { icon: <FolderInput size={15} />, label: "Move to…", onClick: () => setDialog({ t: "move", doc: d }) },
        { icon: <Trash2 size={15} />, label: "Delete", danger: true, onClick: () => setDialog({ t: "delete", kind: "doc", id: d.id, name: d.title }) },
      ]}
    />
  );
  const folderMenu = (f: FolderRecord) => (
    <ItemMenu
      testId={`menu-${f.id}`}
      open={menu?.kind === "folder" && menu.id === f.id}
      onToggle={(o) => setMenu(o ? { kind: "folder", id: f.id, scope: "main" } : null)}
      items={[
        { icon: <Pencil size={15} />, label: "Rename", onClick: () => setDialog({ t: "rename", kind: "folder", id: f.id, name: f.name }) },
        { icon: <Trash2 size={15} />, label: "Delete", danger: true, onClick: () => setDialog({ t: "delete", kind: "folder", id: f.id, name: f.name }) },
      ]}
    />
  );

  const openFolder = (id: string) => {
    setQuery("");
    setSection("home");
    setFolderId(id);
  };

  const navBtn = (active: boolean) =>
    `flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm ${active ? "bg-neutral-900 text-white" : "text-neutral-700 hover:bg-neutral-100"}`;

  return (
    <div
      className="flex min-h-dvh bg-[#f6f7f9] text-neutral-900"
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (e.dataTransfer.files.length) doImport(e.dataTransfer.files);
      }}
    >
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-neutral-200 bg-white p-4 md:flex">
        <Brand />
        <nav className="mt-6 space-y-1" aria-label="Library">
          <button className={navBtn(section === "home" && !folderId && !q)} data-testid="nav-home" onClick={() => { setSection("home"); setFolderId(null); setQuery(""); }}>
            <Clock size={17} /> Home
          </button>
          <button className={navBtn(section === "notebooks" && !q)} data-testid="nav-notebooks" onClick={() => { setSection("notebooks"); setFolderId(null); setQuery(""); }}>
            <BookOpen size={17} /> Notebooks
          </button>
          <button className={navBtn(section === "pdfs" && !q)} data-testid="nav-pdfs" onClick={() => { setSection("pdfs"); setFolderId(null); setQuery(""); }}>
            <FileText size={17} /> PDFs
          </button>
        </nav>
        <div className="mt-6 flex items-center justify-between px-3 text-[11px] font-medium uppercase tracking-wider text-neutral-400">
          Folders
          <button aria-label="New folder" className="rounded p-1 hover:bg-neutral-100" onClick={() => setDialog({ t: "folder" })}>
            <Plus size={14} />
          </button>
        </div>
        <div className="mt-1 min-h-0 flex-1 space-y-0.5 overflow-auto">
          {folders.length === 0 && <p className="px-3 py-2 text-xs text-neutral-400">No folders yet</p>}
          {[...folders].sort((a, b) => a.name.localeCompare(b.name)).map((f) => (
            <button key={f.id} className={navBtn(folderId === f.id && !q)} onClick={() => openFolder(f.id)}>
              <FolderIcon size={16} className="shrink-0" /> <span className="truncate">{f.name}</span>
            </button>
          ))}
        </div>
        <p className="mt-3 px-3 text-[11px] leading-snug text-neutral-400">Stored privately on this device (IndexedDB).</p>
      </aside>

      <main className="min-w-0 flex-1">
        <div className="sticky top-0 z-20 border-b border-neutral-200 bg-white/90 backdrop-blur">
          <div className="flex items-center gap-2 px-4 py-3 md:px-8">
            <div className="md:hidden">
              <Brand compact />
            </div>
            <div className="relative ml-auto w-full max-w-md md:ml-0">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                data-testid="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search documents and folders"
                className="h-10 w-full rounded-xl border border-neutral-200 bg-neutral-50 pl-9 pr-9 text-sm outline-none focus:border-neutral-400 focus:bg-white"
              />
              {query && (
                <button aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-neutral-400 hover:bg-neutral-200" onClick={() => setQuery("")}>
                  <X size={14} />
                </button>
              )}
            </div>
            <div className="ml-auto hidden rounded-lg bg-neutral-100 p-0.5 sm:flex">
              <button aria-label="Grid view" data-testid="view-grid" aria-pressed={view === "grid"} onClick={() => setPrefs({ view: "grid" })} className={`rounded-md p-2 ${view === "grid" ? "bg-white shadow-sm" : "text-neutral-500"}`}>
                <LayoutGrid size={16} />
              </button>
              <button aria-label="List view" data-testid="view-list" aria-pressed={view === "list"} onClick={() => setPrefs({ view: "list" })} className={`rounded-md p-2 ${view === "list" ? "bg-white shadow-sm" : "text-neutral-500"}`}>
                <List size={16} />
              </button>
            </div>
            <div className="relative">
              <button data-testid="new-btn" onClick={() => setNewMenu((v) => !v)} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-neutral-900 px-4 text-sm font-medium text-white hover:bg-neutral-800">
                <Plus size={16} /> <span className="hidden sm:inline">New</span>
              </button>
              {newMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setNewMenu(false)} />
                  <div className="absolute right-0 top-12 z-40 w-52 rounded-xl border border-neutral-200 bg-white p-1.5 text-sm shadow-lg">
                    <MenuRow testId="new-notebook" icon={<BookOpen size={16} />} label="Notebook" onClick={() => { setNewMenu(false); setDialog({ t: "notebook" }); }} />
                    <MenuRow testId="new-folder" icon={<FolderPlus size={16} />} label="Folder" onClick={() => { setNewMenu(false); setDialog({ t: "folder" }); }} />
                    <MenuRow testId="import-pdf" icon={<FileUp size={16} />} label="Import PDF" onClick={() => { setNewMenu(false); fileRef.current?.click(); }} />
                  </div>
                </>
              )}
            </div>
          </div>
          <div className="flex gap-1 overflow-x-auto px-4 pb-2 md:hidden">
            {(["home", "notebooks", "pdfs"] as Section[]).map((s) => (
              <button key={s} onClick={() => { setSection(s); setFolderId(null); setQuery(""); }} className={`shrink-0 rounded-full px-3 py-1.5 text-xs capitalize ${section === s && !folderId ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-700"}`}>
                {s}
              </button>
            ))}
            {folders.map((f) => (
              <button key={f.id} onClick={() => openFolder(f.id)} className={`shrink-0 rounded-full px-3 py-1.5 text-xs ${folderId === f.id ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-700"}`}>
                {f.name}
              </button>
            ))}
          </div>
        </div>

        <input ref={fileRef} data-testid="pdf-input" type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={(e) => { doImport(e.target.files); e.target.value = ""; }} />

        <div className="px-4 py-6 md:px-8">
          {error && (
            <div className="mb-4 flex items-center gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700" role="alert" data-testid="library-error">
              {error}
              <button className="ml-auto" aria-label="Dismiss" onClick={() => setError(null)}>
                <X size={15} />
              </button>
            </div>
          )}

          {showRecent && (
            <section className="mb-8" data-testid="recent-section">
              <h2 className="mb-3 text-sm font-semibold text-neutral-500">Recent</h2>
              <div className="flex gap-4 overflow-x-auto pb-2">
                {byRecent.slice(0, 8).map((d) => (
                  <div key={d.id} className="w-40 shrink-0">
                    <DocCard d={d} view="grid" menu={docMenu(d, "recent")} testPrefix="recent" />
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="mb-4 flex items-center gap-1 text-sm">
            {!q && folderId ? (
              <nav className="flex flex-wrap items-center gap-1 text-neutral-500" aria-label="Breadcrumb">
                <button className="hover:text-neutral-900" onClick={() => setFolderId(null)}>All documents</button>
                {crumbs.map((c, i) => (
                  <span key={c.id} className="flex items-center gap-1">
                    <ChevronRight size={14} />
                    <button className={i === crumbs.length - 1 ? "font-semibold text-neutral-900" : "hover:text-neutral-900"} onClick={() => setFolderId(c.id)}>
                      {c.name}
                    </button>
                  </span>
                ))}
              </nav>
            ) : (
              <h2 className="text-sm font-semibold text-neutral-500" data-testid="section-title">{title}</h2>
            )}
          </div>

          {!loaded ? (
            <div className="grid place-items-center py-24 text-neutral-400">
              <Loader2 className="animate-spin" />
            </div>
          ) : shownFolders.length === 0 && shownDocs.length === 0 ? (
            <div className="mx-auto max-w-sm py-20 text-center" data-testid="empty-state">
              <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-neutral-100 text-neutral-400">
                <BookOpen />
              </div>
              <p className="font-medium">{q ? "No matches" : "Nothing here yet"}</p>
              <p className="mt-1 text-sm text-neutral-500">{q ? "Try a different search." : "Create a notebook or import a PDF to get started."}</p>
              {!q && (
                <div className="mt-5 flex justify-center gap-2">
                  <button className="rounded-xl bg-neutral-900 px-4 py-2 text-sm text-white" onClick={() => setDialog({ t: "notebook" })}>New notebook</button>
                  <button className="rounded-xl border border-neutral-300 bg-white px-4 py-2 text-sm" onClick={() => fileRef.current?.click()}>Import PDF</button>
                </div>
              )}
            </div>
          ) : (
            <>
              {shownFolders.length > 0 && (
                <div className={view === "grid" ? "mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" : "mb-4 divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white"}>
                  {shownFolders.map((f) => {
                    const count = docs.filter((d) => d.folderId === f.id).length + folders.filter((x) => x.parentId === f.id).length;
                    return view === "grid" ? (
                      <div key={f.id} className="group relative" data-testid="folder-item">
                        <button onClick={() => openFolder(f.id)} className="flex w-full items-center gap-3 rounded-xl border border-neutral-200 bg-white p-3 text-left hover:border-neutral-300 hover:shadow-sm">
                          <FolderIcon className="shrink-0 text-neutral-500" size={22} />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">{f.name}</span>
                            <span className="block text-xs text-neutral-400">{count} item{count === 1 ? "" : "s"}</span>
                          </span>
                        </button>
                        <div className="absolute right-1.5 top-1.5">{folderMenu(f)}</div>
                      </div>
                    ) : (
                      <div key={f.id} className="relative flex items-center" data-testid="folder-item">
                        <button onClick={() => openFolder(f.id)} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left hover:bg-neutral-50">
                          <FolderIcon size={18} className="shrink-0 text-neutral-500" />
                          <span className="truncate text-sm font-medium">{f.name}</span>
                          <span className="ml-auto text-xs text-neutral-400">{count} items</span>
                        </button>
                        <div className="pr-2">{folderMenu(f)}</div>
                      </div>
                    );
                  })}
                </div>
              )}
              {shownDocs.length > 0 &&
                (view === "grid" ? (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6" data-testid="doc-grid">
                    {shownDocs.map((d) => (
                      <DocCard key={d.id} d={d} view="grid" menu={docMenu(d)} />
                    ))}
                  </div>
                ) : (
                  <div className="divide-y divide-neutral-100 overflow-hidden rounded-xl border border-neutral-200 bg-white" data-testid="doc-list">
                    {shownDocs.map((d) => (
                      <DocCard key={d.id} d={d} view="list" menu={docMenu(d)} />
                    ))}
                  </div>
                ))}
            </>
          )}
        </div>
      </main>

      {drag && (
        <div className="pointer-events-none fixed inset-4 z-50 grid place-items-center rounded-3xl border-2 border-dashed border-neutral-400 bg-white/80 text-neutral-700">
          Drop PDF to import
        </div>
      )}
      {busy && (
        <div className="fixed inset-x-0 bottom-6 z-50 flex justify-center">
          <div className="flex items-center gap-2 rounded-full bg-neutral-900 px-4 py-2.5 text-sm text-white shadow-lg" role="status">
            <Loader2 size={15} className="animate-spin" /> {busy}
          </div>
        </div>
      )}

      {dialog?.t === "notebook" && (
        <NewNotebookDialog
          onClose={() => setDialog(null)}
          onCreate={(o) =>
            void run("Creating notebook…", async () => {
              const d = await createNotebook({ ...o, folderId });
              setDialog(null);
              router.push(`/doc/${d.id}`);
            })
          }
        />
      )}
      {dialog?.t === "folder" && (
        <NameDialog title="New folder" label="Folder name" initial="" cta="Create" onClose={() => setDialog(null)} onSubmit={(name) => void run("Creating folder…", async () => { await createFolder(name, folderId); setDialog(null); })} />
      )}
      {dialog?.t === "rename" && (
        <NameDialog
          title={`Rename ${dialog.kind === "doc" ? "document" : "folder"}`}
          label="Name"
          initial={dialog.name}
          cta="Rename"
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            const d = dialog;
            void run("Renaming…", async () => {
              if (d.kind === "doc") {
                const rec = docs.find((x) => x.id === d.id);
                if (rec) await renameDoc(rec, name);
              } else {
                const f = folders.find((x) => x.id === d.id);
                if (f) await renameFolder(f, name);
              }
              setDialog(null);
            });
          }}
        />
      )}
      {dialog?.t === "move" && (
        <Modal title={`Move “${dialog.doc.title}”`} onClose={() => setDialog(null)}>
          <div className="max-h-72 overflow-auto rounded-xl border border-neutral-200">
            {[{ id: null as string | null, name: "Library (top level)" }, ...folders.map((f) => ({ id: f.id as string | null, name: folderPath(f) }))].map((f) => (
              <button
                key={f.id ?? "root"}
                data-testid={`move-to-${f.id ?? "root"}`}
                disabled={dialog.doc.folderId === f.id}
                onClick={() => {
                  const d = dialog.doc;
                  void run("Moving…", async () => {
                    await moveDoc(d, f.id);
                    setDialog(null);
                  });
                }}
                className="flex w-full items-center gap-2 border-b border-neutral-100 px-3 py-3 text-left text-sm last:border-0 hover:bg-neutral-50 disabled:opacity-40"
              >
                <FolderIcon size={16} className="text-neutral-400" /> {f.name}
                {dialog.doc.folderId === f.id && <span className="ml-auto text-xs text-neutral-400">current</span>}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {dialog?.t === "delete" && (
        <Modal title={`Delete ${dialog.kind === "doc" ? "document" : "folder"}?`} onClose={() => setDialog(null)}>
          <p className="text-sm text-neutral-600">
            “{dialog.name}” {dialog.kind === "folder" ? "and everything inside it " : ""}will be permanently deleted from this device. This can&apos;t be undone.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="rounded-xl px-4 py-2 text-sm hover:bg-neutral-100" onClick={() => setDialog(null)}>Cancel</button>
            <button
              data-testid="confirm-delete"
              className="rounded-xl bg-red-600 px-4 py-2 text-sm text-white hover:bg-red-700"
              onClick={() => {
                const d = dialog;
                void run("Deleting…", async () => {
                  if (d.kind === "doc") {
                    const rec = docs.find((x) => x.id === d.id);
                    if (rec) await deleteDoc(rec);
                  } else {
                    await deleteFolder(d.id);
                    if (folderId === d.id) setFolderId(null);
                  }
                  setDialog(null);
                });
              }}
            >
              Delete
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Brand({ compact }: { compact?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2.5" aria-label="EduSpace home">
      <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-neutral-900 text-white">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 5h16M4 12h10M4 19h16" />
          <path d="M18 9l3 3-3 3" />
        </svg>
      </span>
      {!compact && <span className="text-[17px] font-semibold tracking-tight">EduSpace</span>}
    </Link>
  );
}

function DocCard({ d, view, menu, testPrefix }: { d: DocRecord; view: "grid" | "list"; menu: ReactNode; testPrefix?: string }) {
  const meta = `${d.kind === "pdf" ? "PDF" : "Notebook"} · ${d.pageOrder.length} page${d.pageOrder.length === 1 ? "" : "s"}`;
  const thumb = d.thumb ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={d.thumb} alt="" className="h-full w-full object-cover object-top" draggable={false} />
  ) : (
    <div className="grid h-full w-full place-items-center text-neutral-300">
      {d.kind === "pdf" ? <FileText /> : <BookOpen />}
    </div>
  );
  if (view === "list")
    return (
      <div className="relative flex items-center hover:bg-neutral-50" data-testid="doc-item" data-title={d.title}>
        <Link href={`/doc/${d.id}`} className="flex min-w-0 flex-1 items-center gap-4 px-4 py-2.5">
          <span className="h-14 w-11 shrink-0 overflow-hidden rounded-md border border-neutral-200 bg-white">{thumb}</span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{d.title}</span>
            <span className="block text-xs text-neutral-500">{meta}</span>
          </span>
          <span className="ml-auto hidden text-xs text-neutral-400 sm:block">Edited {ago(d.updatedAt)}</span>
        </Link>
        <div className="pr-2">{menu}</div>
      </div>
    );
  return (
    <div className="group relative" data-testid={testPrefix ? `${testPrefix}-item` : "doc-item"} data-title={d.title}>
      <Link href={`/doc/${d.id}`} className="block">
        <div className="aspect-[3/4] overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition group-hover:border-neutral-300 group-hover:shadow-md">{thumb}</div>
        <p className="mt-2 truncate pr-8 text-sm font-medium">{d.title}</p>
        <p className="truncate text-xs text-neutral-500">{meta}</p>
        <p className="text-xs text-neutral-400">{ago(d.updatedAt)}</p>
      </Link>
      <div className="absolute right-0 top-[calc(100%-3.1rem)] sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 data-[open=true]:opacity-100">{menu}</div>
    </div>
  );
}

function ItemMenu({ open, onToggle, items, testId }: { open: boolean; onToggle: (o: boolean) => void; items: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }[]; testId: string }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number }>({ left: 0, top: 0 });
  return (
    <div className="relative" data-open={open}>
      <button
        ref={btn}
        data-testid={testId}
        aria-label="More actions"
        className="grid h-8 w-8 place-items-center rounded-lg text-neutral-500 hover:bg-neutral-200/70"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!open && btn.current) {
            // fixed positioning so scroll containers never clip the menu
            const r = btn.current.getBoundingClientRect();
            const left = Math.max(8, Math.min(window.innerWidth - 184, r.right - 176));
            setPos(r.bottom + 190 > window.innerHeight ? { left, bottom: window.innerHeight - r.top + 4 } : { left, top: r.bottom + 4 });
          }
          onToggle(!open);
        }}
      >
        <Ellipsis size={17} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => onToggle(false)} />
          <div className="fixed z-40 w-44 rounded-xl border border-neutral-200 bg-white p-1.5 text-sm shadow-lg" style={pos}>
            {items.map((it) => (
              <button
                key={it.label}
                data-testid={`action-${it.label.split(" ")[0].toLowerCase()}`}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-neutral-100 ${it.danger ? "text-red-600" : "text-neutral-800"}`}
                onClick={() => {
                  onToggle(false);
                  it.onClick();
                }}
              >
                {it.icon} {it.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function MenuRow({ icon, label, onClick, testId }: { icon: ReactNode; label: string; onClick: () => void; testId?: string }) {
  return (
    <button data-testid={testId} onClick={onClick} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left hover:bg-neutral-100">
      {icon} {label}
    </button>
  );
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-semibold">{title}</h3>
          <button aria-label="Close" className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function NameDialog({ title, label, initial, cta, onClose, onSubmit }: { title: string; label: string; initial: string; cta: string; onClose: () => void; onSubmit: (v: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <Modal title={title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (v.trim()) onSubmit(v);
        }}
      >
        <label className="mb-1 block text-xs text-neutral-500">{label}</label>
        <input data-testid="name-input" autoFocus value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()} className="h-11 w-full rounded-xl border border-neutral-300 px-3 text-sm outline-none focus:border-neutral-900" />
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="rounded-xl px-4 py-2 text-sm hover:bg-neutral-100" onClick={onClose}>Cancel</button>
          <button type="submit" data-testid="name-submit" disabled={!v.trim()} className="rounded-xl bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-40">{cta}</button>
        </div>
      </form>
    </Modal>
  );
}

function NewNotebookDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (o: { title: string; template: PaperTemplate; orientation: Orientation }) => void }) {
  const [title, setTitle] = useState("Untitled notebook");
  const [template, setTemplate] = useState<PaperTemplate>("ruled");
  const [orientation, setOrientation] = useState<Orientation>("portrait");
  const bg: Record<PaperTemplate, string> = {
    blank: "none",
    ruled: "repeating-linear-gradient(#fff 0 9px,#cfd8e3 9px 10px)",
    grid: "linear-gradient(#d5dce6 1px,transparent 1px),linear-gradient(90deg,#d5dce6 1px,transparent 1px)",
    dotted: "radial-gradient(#9aa5b4 1px,transparent 1.2px)",
  };
  return (
    <Modal title="New notebook" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onCreate({ title, template, orientation });
        }}
      >
        <label className="mb-1 block text-xs text-neutral-500">Title</label>
        <input data-testid="notebook-title" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onFocus={(e) => e.target.select()} className="h-11 w-full rounded-xl border border-neutral-300 px-3 text-sm outline-none focus:border-neutral-900" />
        <p className="mb-2 mt-4 text-xs text-neutral-500">Paper</p>
        <div className="grid grid-cols-4 gap-2">
          {(["blank", "ruled", "grid", "dotted"] as PaperTemplate[]).map((t) => (
            <button type="button" key={t} data-testid={`new-paper-${t}`} aria-pressed={template === t} onClick={() => setTemplate(t)} className={`rounded-xl border p-1.5 text-center text-xs capitalize ${template === t ? "border-neutral-900 ring-1 ring-neutral-900" : "border-neutral-200 hover:border-neutral-400"}`}>
              <span className="mb-1 block aspect-[3/4] rounded-md border border-neutral-200" style={{ backgroundImage: bg[t], backgroundSize: t === "grid" ? "10px 10px" : t === "dotted" ? "10px 10px" : undefined }} />
              {t}
            </button>
          ))}
        </div>
        <p className="mb-2 mt-4 text-xs text-neutral-500">Orientation</p>
        <div className="grid grid-cols-2 gap-2">
          {(["portrait", "landscape"] as Orientation[]).map((o) => (
            <button type="button" key={o} data-testid={`new-orient-${o}`} aria-pressed={orientation === o} onClick={() => setOrientation(o)} className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-sm capitalize ${orientation === o ? "border-neutral-900 ring-1 ring-neutral-900" : "border-neutral-200 hover:border-neutral-400"}`}>
              <span className={`inline-block rounded-sm border border-neutral-500 ${o === "portrait" ? "h-4 w-3" : "h-3 w-4"}`} /> {o}
            </button>
          ))}
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className="rounded-xl px-4 py-2 text-sm hover:bg-neutral-100" onClick={onClose}>Cancel</button>
          <button type="submit" data-testid="create-notebook" className="rounded-xl bg-neutral-900 px-4 py-2 text-sm text-white">Create</button>
        </div>
      </form>
    </Modal>
  );
}
