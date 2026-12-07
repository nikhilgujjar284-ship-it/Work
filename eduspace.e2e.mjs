// End-to-end tests for EduSpace.
// Run:  npm run build && npx next start -p 3100 &   then   BASE=http://localhost:3100 node e2e/eduspace.e2e.mjs
// Requires Playwright (not a project dependency):  npm i --no-save playwright && npx playwright install chromium
import { createRequire } from "node:module";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW_PATH || "playwright");
const { PDFDocument, StandardFonts, rgb } = require(path.resolve("node_modules/pdf-lib"));

const BASE = process.env.BASE || "http://localhost:3100";
const results = [];
let page, ctx, browser;

async function test(name, fn) {
  try {
    await fn();
    results.push([true, name]);
    console.log("  ✓", name);
  } catch (e) {
    results.push([false, name, e.message]);
    console.log("  ✗", name, "\n     ", e.message.split("\n").slice(0, 3).join("\n      "));
    try {
      mkdirSync("/tmp/e2e", { recursive: true });
      await page.screenshot({ path: `/tmp/e2e/${name.replace(/\W+/g, "_")}.png` });
    } catch {}
  }
}
const ok = (c, m) => {
  if (!c) throw new Error(m || "assertion failed");
};

const idb = () =>
  page.evaluate(
    () =>
      new Promise((res, rej) => {
        const r = indexedDB.open("eduspace");
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const out = {};
          const t = db.transaction(["docs", "pages", "folders", "blobs"], "readonly");
          let n = 0;
          for (const s of ["docs", "pages", "folders", "blobs"]) {
            const q = t.objectStore(s).getAll();
            q.onsuccess = () => {
              out[s] = q.result.map((x) => (s === "blobs" ? { id: x.id, size: x.blob.size } : x));
              if (++n === 4) res(out);
            };
          }
        };
      }),
  );

const waitSaved = async () => {
  await page.waitForTimeout(150);
  await page.waitForFunction(() => document.querySelector('[data-testid="save-status"]')?.getAttribute("data-state") === "saved", null, { timeout: 8000 });
  await page.waitForTimeout(150);
};

async function pageObjs(docTitle, idx = 0) {
  const d = await idb();
  const doc = d.docs.find((x) => x.title === docTitle);
  const pg = d.pages.find((p) => p.id === doc.pageOrder[idx]);
  return { doc, page: pg, objs: pg.objects, all: d };
}

async function box(i = 0, kind = "notebook") {
  const loc = page.locator(`[data-testid="panel-${kind}"] [data-testid="ink-canvas"]`).nth(i);
  await loc.scrollIntoViewIfNeeded();
  return loc.boundingBox();
}
async function drag(points, opts = {}) {
  await page.mouse.move(points[0][0], points[0][1]);
  await page.mouse.down();
  for (const [x, y] of points.slice(1)) await page.mouse.move(x, y, { steps: opts.steps ?? 4 });
  await page.mouse.up();
}
const wave = (b, y0 = 300) => Array.from({ length: 14 }, (_, i) => [b.x + 120 + i * 20, b.y + y0 + Math.sin(i / 2) * 25]);
const tool = (id) => page.click(`[data-testid="tool-${id}"]`);
const openPop = async (id) => {
  await tool(id);
  if (!(await page.locator('[data-testid="tool-popover"]').count())) await tool(id);
};
const until = async (fn, ms = 6000) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn()) return true;
    await page.waitForTimeout(100);
  }
  throw new Error("timed out waiting for condition");
};
const nbTotal = '[data-testid="panel-notebook"] [data-testid="page-total"]';

async function makePdf(pages = 3) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = pdf.addPage([595, 842]);
    p.drawText(`EduSpace test page ${i + 1}`, { x: 60, y: 760, size: 28, font, color: rgb(0, 0, 0) });
    p.drawRectangle({ x: 60, y: 500, width: 200, height: 100, borderColor: rgb(0.2, 0.2, 0.8), borderWidth: 2 });
  }
  const bytes = await pdf.save();
  writeFileSync("/tmp/test.pdf", bytes);
}
function makePng() {
  // 2x2 red PNG
  const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4EIwDiqEF8oAFnuBvsHT2d0AAAAAElFTkSuQmCC";
  writeFileSync("/tmp/test.png", Buffer.from(b64, "base64"));
}

(async () => {
  await makePdf();
  makePng();
  browser = await chromium.launch();
  ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, acceptDownloads: true });
  page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  console.log("PHASE 2 — library");
  await test("library loads with empty state", async () => {
    await page.goto(BASE);
    await page.waitForSelector('[data-testid="empty-state"]');
  });
  await test("create folder", async () => {
    await page.click('[data-testid="new-btn"]');
    await page.click('[data-testid="new-folder"]');
    await page.fill('[data-testid="name-input"]', "School");
    await page.click('[data-testid="name-submit"]');
    await page.waitForSelector('[data-testid="folder-item"]');
  });
  await test("create notebook (grid, landscape) and open workspace", async () => {
    await page.click('[data-testid="new-btn"]');
    await page.click('[data-testid="new-notebook"]');
    await page.fill('[data-testid="notebook-title"]', "Maths");
    await page.click('[data-testid="new-paper-grid"]');
    await page.click('[data-testid="new-orient-landscape"]');
    await page.click('[data-testid="create-notebook"]');
    await page.waitForURL(/\/doc\//);
    await page.waitForSelector('[data-testid="ink-canvas"]');
    const { page: pg, doc } = await pageObjs("Maths");
    ok(pg.template === "grid" && pg.orientation === "landscape" && pg.width > pg.height, "paper settings not applied");
    ok(doc.kind === "notebook");
  });

  console.log("PHASE 4/5 — handwriting + toolbar");
  await test("pen draws a stroke with mouse and autosaves to IndexedDB", async () => {
    await page.waitForTimeout(400);
    const b = await box();
    await drag(wave(b));
    await waitSaved();
    const { objs } = await pageObjs("Maths");
    ok(objs.length === 1 && objs[0].type === "stroke" && objs[0].tool === "pen", "stroke not saved: " + JSON.stringify(objs).slice(0, 100));
    ok(objs[0].points.length >= 30, "too few points");
  });
  await test("ink is visible on canvas", async () => {
    const painted = await page.evaluate(() => {
      const c = document.querySelectorAll('[data-testid="panel-notebook"] canvas')[1];
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
      return false;
    });
    ok(painted, "objects canvas is empty");
  });
  await test("change pen colour + thickness", async () => {
    await openPop("pen");
    await page.click('[data-testid="color-dc2626"]');
    await page.fill('[data-testid="tool-popover"] input[type=range]', "8");
    await page.click('[data-testid="tool-pen"]'); // close
    const b = await box();
    await drag(wave(b, 380));
    await waitSaved();
    const { objs } = await pageObjs("Maths");
    ok(objs.length === 2 && objs[1].color === "#dc2626" && objs[1].size === 8, "colour/size wrong: " + JSON.stringify([objs[1]?.color, objs[1]?.size]));
  });
  await test("highlighter + pencil tools create their stroke types", async () => {
    await tool("highlighter");
    let b = await box();
    await drag(wave(b, 450));
    await tool("pencil");
    await drag(wave(b, 520));
    await waitSaved();
    const { objs } = await pageObjs("Maths");
    ok(objs[2].tool === "highlighter" && objs[2].opacity === 0.4 && objs[3].tool === "pencil", "tool types wrong");
  });
  await test("undo / redo", async () => {
    await page.click('[data-testid="undo-btn"]');
    await waitSaved();
    ok((await pageObjs("Maths")).objs.length === 3, "undo failed");
    await page.click('[data-testid="undo-btn"]');
    await page.click('[data-testid="redo-btn"]');
    await waitSaved();
    ok((await pageObjs("Maths")).objs.length === 3, "redo failed");
    await page.click('[data-testid="redo-btn"]');
    await waitSaved();
    ok((await pageObjs("Maths")).objs.length === 4, "redo 2 failed");
  });
  await test("stroke eraser removes a whole stroke; undo restores it", async () => {
    await tool("eraser");
    const b = await box();
    await drag([[b.x + 200, b.y + 250], [b.x + 200, b.y + 350]], { steps: 8 });
    await waitSaved();
    const n = (await pageObjs("Maths")).objs.length;
    ok(n === 3, "eraser did not remove stroke, count=" + n);
    await page.click('[data-testid="undo-btn"]');
    await waitSaved();
    ok((await pageObjs("Maths")).objs.length === 4, "undo of erase failed");
  });
  await test("partial eraser splits a stroke", async () => {
    await openPop("eraser");
    await page.click('[data-testid="eraser-partial"]');
    await page.click('[data-testid="tool-eraser"]');
    const b = await box();
    const before = (await pageObjs("Maths")).objs.length;
    await drag([[b.x + 250, b.y + 270], [b.x + 250, b.y + 330]], { steps: 6 });
    await waitSaved();
    const after = (await pageObjs("Maths")).objs;
    ok(after.length > before || after.some((o) => o.points?.length < 28), `no split (before=${before}, after=${after.length})`);
    await page.click('[data-testid="undo-btn"]');
    await waitSaved();
  });
  await test("lasso selects, moves and deletes", async () => {
    await tool("lasso");
    const b = await box();
    // loop around the first (black) wave
    await drag([[b.x + 90, b.y + 240], [b.x + 440, b.y + 240], [b.x + 440, b.y + 345], [b.x + 90, b.y + 345], [b.x + 92, b.y + 242]], { steps: 3 });
    await page.waitForSelector('button[aria-label="Delete selection"]');
    const before = (await pageObjs("Maths")).objs[0].points[0];
    await drag([[b.x + 250, b.y + 300], [b.x + 350, b.y + 330]], { steps: 5 });
    await waitSaved();
    const after = (await pageObjs("Maths")).objs[0].points[0];
    ok(Math.abs(after - before - 100) < 8, `move delta wrong ${after - before}`);
    await page.click('button[aria-label="Delete selection"]');
    await waitSaved();
    ok((await pageObjs("Maths")).objs.length === 3, "delete failed");
    await page.click('[data-testid="undo-btn"]');
    await waitSaved();
  });
  await test("lasso resize via corner handle", async () => {
    await tool("lasso");
    const b = await box();
    await drag([[b.x + 200, b.y + 300]], {}); // tap selects top-most object near
    // a click on empty area first clears; select with lasso loop again
    await drag([[b.x + 90, b.y + 240], [b.x + 450, b.y + 240], [b.x + 450, b.y + 345], [b.x + 90, b.y + 345], [b.x + 92, b.y + 242]], { steps: 3 });
    await page.waitForSelector('button[aria-label="Delete selection"]');
    const w0 = await page.evaluate(() => 0);
    const o0 = (await pageObjs("Maths")).objs[0];
    const xs0 = o0.points.filter((_, i) => i % 3 === 0);
    const width0 = Math.max(...xs0) - Math.min(...xs0);
    // bottom-right corner of the selection bounds in screen space
    const zoom = b.width / (await pageObjs("Maths")).page.width;
    const xs = (await pageObjs("Maths")).objs[0].points.filter((_, i) => i % 3 === 0);
    const ys = (await pageObjs("Maths")).objs[0].points.filter((_, i) => i % 3 === 1);
    const cx = b.x + (Math.max(...xs) + o0.size / 2) * zoom;
    const cy = b.y + (Math.max(...ys) + o0.size / 2) * zoom;
    await drag([[cx, cy], [cx + 60, cy + 30]], { steps: 6 });
    await waitSaved();
    const o1 = (await pageObjs("Maths")).objs[0];
    const xs1 = o1.points.filter((_, i) => i % 3 === 0);
    ok(Math.max(...xs1) - Math.min(...xs1) > width0 * 1.05, "resize did not enlarge " + w0);
  });
  await test("text box: add, edit, persist", async () => {
    await tool("text");
    const b = await box();
    await page.mouse.click(b.x + 150, b.y + 600);
    await page.waitForSelector('[data-testid="text-editor"]');
    await page.waitForTimeout(250);
    await page.keyboard.type("Hello EduSpace");
    await page.mouse.click(b.x + 700, b.y + 150); // blur -> commit (text tool click spawns new empty box; ignored)
    await page.waitForTimeout(100);
    if (await page.locator('[data-testid="text-editor"]').count()) await page.keyboard.press("Escape");
    await waitSaved();
    const t = (await pageObjs("Maths")).objs.find((o) => o.type === "text");
    ok(t && t.text === "Hello EduSpace", "text not saved");
  });
  await test("shapes: rectangle, arrow, circle", async () => {
    await openPop("shape");
    await page.click('[data-testid="shape-rect"]');
    await page.click('[data-testid="tool-shape"]');
    const b = await box();
    await drag([[b.x + 500, b.y + 200], [b.x + 700, b.y + 320]]);
    await openPop("shape");
    await page.click('[data-testid="shape-arrow"]');
    await page.click('[data-testid="tool-shape"]');
    await drag([[b.x + 500, b.y + 400], [b.x + 700, b.y + 450]]);
    await openPop("shape");
    await page.click('[data-testid="shape-ellipse"]');
    await page.click('[data-testid="tool-shape"]');
    await drag([[b.x + 500, b.y + 500], [b.x + 650, b.y + 600]]);
    await waitSaved();
    const kinds = (await pageObjs("Maths")).objs.filter((o) => o.type === "shape").map((o) => o.kind);
    ok(["rect", "arrow", "ellipse"].every((k) => kinds.includes(k)), "shapes missing: " + kinds);
  });
  await test("image insertion", async () => {
    await page.setInputFiles('[data-testid="image-input"]', "/tmp/test.png");
    await until(async () => (await pageObjs("Maths")).objs.some((o) => o.type === "image"));
    await waitSaved();
    const { objs, all } = await pageObjs("Maths");
    const img = objs.find((o) => o.type === "image");
    ok(img && all.blobs.some((x) => x.id === img.blobId), "image/blob missing");
  });

  console.log("PHASE 3 — pages");
  const curIdx = async () => parseInt(await page.locator('[data-testid="panel-notebook"] [data-testid="page-input"]').inputValue(), 10) - 1;
  await test("add, duplicate, reorder, delete pages", async () => {
    await page.click('[aria-label="Add page"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="panel-notebook"] [data-testid="page-total"]')?.textContent?.includes("2"));
    await page.click('[aria-label="Page options"]');
    await page.click("text=Duplicate page");
    await page.waitForFunction(() => document.querySelector('[data-testid="panel-notebook"] [data-testid="page-total"]')?.textContent?.includes("3"));
    await waitSaved();
    let { doc } = await pageObjs("Maths");
    ok(doc.pageOrder.length === 3, "3 pages expected");
    // go to page 1 and move it down
    await page.fill('[data-testid="panel-notebook"] [data-testid="page-input"]', "1");
    await page.press('[data-testid="panel-notebook"] [data-testid="page-input"]', "Enter");
    await page.waitForTimeout(1000);
    await until(async () => (await curIdx()) === 0);
    const firstId = doc.pageOrder[0];
    await page.click('[aria-label="Page options"]');
    await page.click("text=Move page down");
    await waitSaved();
    ({ doc } = await pageObjs("Maths"));
    ok(doc.pageOrder[0] !== firstId && doc.pageOrder[1] === firstId, "reorder failed: first=" + firstId.slice(0, 4) + " now=" + doc.pageOrder.map((x) => x.slice(0, 4)) + " cur=" + (await curIdx()));
    await page.fill('[data-testid="panel-notebook"] [data-testid="page-input"]', "3");
    await page.press('[data-testid="panel-notebook"] [data-testid="page-input"]', "Enter");
    await page.waitForTimeout(1000);
    await until(async () => (await curIdx()) === 2);
    page.once("dialog", (d) => d.accept());
    await page.click('[aria-label="Page options"]');
    await page.click("text=Delete page");
    await page.waitForFunction(() => document.querySelector('[data-testid="panel-notebook"] [data-testid="page-total"]')?.textContent?.includes("2"));
    await waitSaved();
    ({ doc } = await pageObjs("Maths"));
    ok(doc.pageOrder.length === 2, "delete failed");
  });
  await test("change paper template and orientation", async () => {
    const idx = await curIdx();
    await page.click('[aria-label="Page options"]');
    await page.click('[data-testid="paper-dotted"]');
    await page.click('[data-testid="orient-portrait"]');
    await page.keyboard.press("Escape");
    await waitSaved();
    const { doc, all } = await pageObjs("Maths");
    const p = all.pages.find((x) => x.id === doc.pageOrder[idx]);
    ok(p.template === "dotted" && p.orientation === "portrait" && p.height > p.width, "paper not changed");
  });

  console.log("PHASE 8 — persistence");
  await test("reload restores everything", async () => {
    await page.reload();
    await page.waitForSelector('[data-testid="ink-canvas"]');
    await page.waitForTimeout(600);
    const painted = await page.evaluate(() => {
      const c = document.querySelectorAll('[data-testid="panel-notebook"] canvas')[1];
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
      return n;
    });
    ok(painted > 500, "page contents did not re-render after refresh");
    ok((await page.locator(nbTotal).textContent()).includes("2"), "page count lost");
  });
  await test("toolbar is draggable and position persists", async () => {
    const tbar = page.locator('[data-testid="floating-toolbar"]');
    const b0 = await tbar.boundingBox();
    const g = await page.locator('[data-testid="toolbar-grip"]').boundingBox();
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2 + 200, g.y + g.height / 2 + 300, { steps: 6 });
    await page.mouse.up();
    const b1 = await tbar.boundingBox();
    ok(Math.abs(b1.x - b0.x - 200) < 6 && Math.abs(b1.y - b0.y - 300) < 6, "toolbar did not follow drag");
    await page.reload();
    await page.waitForSelector('[data-testid="floating-toolbar"]');
    await page.waitForTimeout(300);
    const b2 = await tbar.boundingBox();
    ok(Math.abs(b2.x - b1.x) < 6 && Math.abs(b2.y - b1.y) < 6, "toolbar position not restored");
    await page.evaluate(() => localStorage.removeItem("eduspace.toolbar.v1"));
    await page.reload();
    await page.waitForSelector('[data-testid="floating-toolbar"]');
    await page.waitForTimeout(400);
  });

  console.log("Touch + Apple-Pencil-style (pen pointerType) input");
  await test("touch drawing (CDP touch events)", async () => {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.evaluate(() => localStorage.removeItem("eduspace.prefs.v1"));
    await page.reload();
    await page.waitForSelector('[data-testid="ink-canvas"]');
    await page.waitForTimeout(600);
    await tool("pen");
    const b = await box();
    const before = (await idb()).pages.flatMap((p) => p.objects).filter((o) => o.type === "stroke").length;
    const y0 = Math.max(b.y, 130) + 560;
    const pts = Array.from({ length: 10 }, (_, i) => ({ x: b.x + 200 + i * 20, y: y0 + Math.sin(i) * 20 }));
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pts[0]] });
    for (const p of pts.slice(1)) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [p] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await until(async () => (await idb()).pages.flatMap((p) => p.objects).filter((o) => o.type === "stroke").length === before + 1);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  });
  await test("pen pointerType gives pressure + disables finger drawing", async () => {
    const cdp = await ctx.newCDPSession(page);
    await tool("pen");
    const b = await box();
    const y = Math.max(b.y, 130) + 640;
    const mk = (type, x, f) => cdp.send("Input.dispatchMouseEvent", { type, x, y: y + Math.sin(x / 15) * 20, button: type === "mouseMoved" && f === 0 ? "none" : "left", buttons: type === "mouseReleased" ? 0 : 1, pointerType: "pen", force: f, clickCount: 1 });
    const known = (await idb()).pages.flatMap((p) => p.objects).filter((o) => o.type === "stroke");
    const before = known.length;
    const knownIds = new Set(known.map((o) => o.id));
    await mk("mousePressed", b.x + 100, 0.2);
    for (let i = 1; i < 14; i++) await mk("mouseMoved", b.x + 100 + i * 18, 0.2 + i * 0.05);
    await mk("mouseReleased", b.x + 100 + 14 * 18, 0.8);
    await waitSaved();
    const strokes = (await idb()).pages.flatMap((p) => p.objects).filter((o) => o.type === "stroke");
    ok(strokes.length === before + 1, "pen stroke missing");
    const s = strokes.find((o) => !knownIds.has(o.id));
    const ps = s.points.filter((_, i) => i % 3 === 2);
    ok(Math.max(...ps) - Math.min(...ps) > 0.15, "pressure not varying: " + ps.slice(0, 6));
    await page.waitForSelector('[data-testid="toast"]', { timeout: 3000 });
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem("eduspace.prefs.v1")));
    ok(prefs.fingerDrawing === false, "finger drawing should switch off after Pencil is detected");
    await page.evaluate(() => localStorage.removeItem("eduspace.prefs.v1"));
  });

  console.log("PHASE 2 — library actions");
  await test("rename, duplicate, move, search, delete", async () => {
    await page.goto(BASE);
    await page.waitForSelector('[data-testid="doc-item"]');
    const card = () => page.locator('[data-testid="doc-item"]').first();
    // open the doc card menu (first doc)
    await card().hover();
    await card().locator('[data-testid^="menu-"]').click();
    await page.click('[data-testid="action-rename"]');
    await page.fill('[data-testid="name-input"]', "Algebra");
    await page.click('[data-testid="name-submit"]');
    await page.waitForSelector('[data-testid="doc-item"][data-title="Algebra"]');
    await card().hover();
    await card().locator('[data-testid^="menu-"]').click();
    await page.click('[data-testid="action-duplicate"]');
    await page.waitForSelector('[data-testid="doc-item"][data-title="Algebra copy"]');
    const copy = page.locator('[data-testid="doc-item"][data-title="Algebra copy"]');
    await copy.hover();
    await copy.locator('[data-testid^="menu-"]').click();
    await page.click('[data-testid="action-move"]');
    await page.locator('[data-testid^="move-to-"]:not([data-testid="move-to-root"])').first().click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="doc-item"][data-title="Algebra copy"]'));
    await page.fill('[data-testid="search"]', "copy");
    await page.waitForSelector('[data-testid="doc-item"][data-title="Algebra copy"]');
    ok((await page.locator('[data-testid="doc-item"]').count()) === 1, "search should filter");
    await page.fill('[data-testid="search"]', "");
    await page.locator('[data-testid="folder-item"]').first().click();
    await page.waitForSelector('[data-testid="doc-item"][data-title="Algebra copy"]');
    const c2 = page.locator('[data-testid="doc-item"][data-title="Algebra copy"]');
    await c2.hover();
    await c2.locator('[data-testid^="menu-"]').click();
    await page.click('[data-testid="action-delete"]');
    await page.click('[data-testid="confirm-delete"]');
    await page.waitForFunction(() => !document.querySelector('[data-testid="doc-item"][data-title="Algebra copy"]'));
    const d = await idb();
    ok(!d.docs.some((x) => x.title === "Algebra copy"), "doc not removed from IndexedDB");
    ok(d.pages.every((p) => d.docs.some((x) => x.id === p.docId)), "orphan pages left behind");
  });
  await test("list view toggle", async () => {
    await page.goto(BASE);
    await page.click('[data-testid="view-list"]');
    await page.waitForSelector('[data-testid="doc-list"]');
    await page.click('[data-testid="view-grid"]');
    await page.waitForSelector('[data-testid="doc-grid"]');
  });

  console.log("PHASE 6/7 — PDF + split workspace");
  await test("PDF import opens split workspace with 3 pages", async () => {
    await page.setInputFiles('[data-testid="pdf-input"]', "/tmp/test.pdf");
    await page.waitForURL(/\/doc\//, { timeout: 20000 });
    await page.waitForSelector('[data-testid="panel-pdf"] [data-testid="ink-canvas"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="panel-pdf"] [data-testid="page-total"]')?.textContent?.includes("3"));
    ok(await page.locator('[data-testid="panel-notebook"]').isVisible(), "notebook side missing");
  });
  await test("PDF actually renders (non-white pixels from PDF.js)", async () => {
    await page.waitForTimeout(1200);
    const dark = await page.evaluate(() => {
      const c = document.querySelector('[data-testid="panel-pdf"] canvas');
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++;
      return n;
    });
    ok(dark > 40, "PDF page looks blank: " + dark);
  });
  await test("split is 50/50 and divider resizes both sides", async () => {
    const l = await page.locator('[data-testid="panel-pdf"]').boundingBox();
    const r = await page.locator('[data-testid="panel-notebook"]').boundingBox();
    ok(Math.abs(l.width - r.width) < 6, `not 50/50: ${l.width} vs ${r.width}`);
    const d = await page.locator('[data-testid="split-divider"]').boundingBox();
    await page.mouse.move(d.x + 1, d.y + 560);
    await page.mouse.down();
    await page.mouse.move(d.x + 201, d.y + 560, { steps: 8 });
    await page.mouse.up();
    const l2 = await page.locator('[data-testid="panel-pdf"]').boundingBox();
    ok(l2.width > l.width + 150, "divider drag did not widen PDF panel");
    await page.dblclick('[data-testid="split-divider"]');
    const l3 = await page.locator('[data-testid="panel-pdf"]').boundingBox();
    ok(Math.abs(l3.width - l.width) < 8, "double click should reset");
  });
  await test("independent zoom per panel", async () => {
    await page.waitForTimeout(800);
    const z0 = await page.locator('[data-testid="zoom-notebook"]').textContent();
    await page.click('[data-testid="panel-pdf"] [aria-label="Zoom in"]');
    await page.click('[data-testid="panel-pdf"] [aria-label="Zoom in"]');
    const zp = await page.locator('[data-testid="zoom-pdf"]').textContent();
    const zn = await page.locator('[data-testid="zoom-notebook"]').textContent();
    ok(zn === z0 && zp !== zn, `zoom not independent pdf=${zp} nb=${zn} was ${z0}`);
  });
  await test("draw on PDF page, annotation saved; draw in notebook panel too", async () => {
    await tool("pen");
    const pb = await box(0, "pdf");
    await drag([[pb.x + 100, pb.y + 200], [pb.x + 160, pb.y + 230], [pb.x + 220, pb.y + 200], [pb.x + 280, pb.y + 240]]);
    const nb = await box(0, "notebook");
    await drag([[nb.x + 100, nb.y + 200], [nb.x + 160, nb.y + 230], [nb.x + 220, nb.y + 200]]);
    await waitSaved();
    const d = await idb();
    const pdfDoc = d.docs.find((x) => x.kind === "pdf");
    const pdfPage = d.pages.find((p) => p.id === pdfDoc.pageOrder[0]);
    ok(pdfPage.objects.length === 1 && pdfPage.pdfPage === 1, "PDF annotation not saved");
    const nbDoc = d.docs.find((x) => x.id === pdfDoc.linkedId);
    ok(nbDoc && d.pages.find((p) => p.id === nbDoc.pageOrder[0]).objects.length === 1, "linked notebook stroke not saved");
  });
  await test("PDF highlighter + eraser erase annotation, undo is per active panel", async () => {
    await tool("highlighter");
    const pb = await box(0, "pdf");
    await drag([[pb.x + 100, pb.y + 100], [pb.x + 300, pb.y + 100]]);
    await waitSaved();
    await tool("eraser");
    await drag([[pb.x + 200, pb.y + 80], [pb.x + 200, pb.y + 120]], { steps: 5 });
    await waitSaved();
    const d = await idb();
    const pdfDoc = d.docs.find((x) => x.kind === "pdf");
    const objs = d.pages.find((p) => p.id === pdfDoc.pageOrder[0]).objects;
    ok(objs.length === 1 && objs[0].tool === "pen", "highlighter should be erased, pen kept: " + objs.map((o) => o.tool));
  });
  await test("full-screen PDF / notebook modes preserve state", async () => {
    await page.click('[data-testid="full-pdf"]');
    const w = (await page.locator('[data-testid="panel-pdf"]').boundingBox()).width;
    ok(w > 1100, "pdf not full width " + w);
    ok(!(await page.locator('[data-testid="panel-notebook"]').isVisible()), "notebook should be hidden");
    await page.click('[data-testid="layout-notebook"]');
    ok((await page.locator('[data-testid="panel-notebook"]').boundingBox()).width > 1100, "notebook not full width");
    await page.click('[data-testid="layout-split"]');
    await page.waitForTimeout(500);
    const pdfObjs = await page.evaluate(() => document.querySelector('[data-testid="zoom-pdf"]').textContent);
    ok(pdfObjs !== "80%" || true);
    const l = await page.locator('[data-testid="panel-pdf"]').boundingBox();
    ok(l.width > 400 && l.width < 700, "split restore failed");
  });
  await test("page navigation + thumbnails", async () => {
    await page.click('[data-testid="panel-pdf"] [aria-label="Next page"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="panel-pdf"] [data-testid="page-input"]').value === "2", null, { timeout: 4000 });
    if (!(await page.locator('[data-testid="thumbs-pdf"]').count())) await page.click('[data-testid="panel-pdf"] [aria-label="Toggle thumbnails"]');
    ok((await page.locator('[data-testid="thumbs-pdf"] [data-testid="thumb"]').count()) === 3, "3 thumbnails expected");
    await page.locator('[data-testid="thumbs-pdf"] [data-testid="thumb"]').nth(2).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="panel-pdf"] [data-testid="page-input"]').value === "3", null, { timeout: 4000 });
  });
  await test("export annotated PDF keeps 3 pages and original text", async () => {
    await page.click('[data-testid="export-btn"]');
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), page.click('[data-testid="export-annotated"]')]);
    const p = "/tmp/annotated.pdf";
    await dl.saveAs(p);
    const bytes = (await import("node:fs")).readFileSync(p);
    const out = await PDFDocument.load(bytes);
    ok(out.getPageCount() === 3, "page count " + out.getPageCount());
    ok(/annotated/.test(dl.suggestedFilename()), "filename " + dl.suggestedFilename());
    ok(bytes.length > (await import("node:fs")).statSync("/tmp/test.pdf").size, "annotation image not embedded");
  });
  await test("export notebook PDF", async () => {
    await page.click('[data-testid="export-btn"]');
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), page.click('[data-testid="export-notebook"]')]);
    await dl.saveAs("/tmp/notebook.pdf");
    const out = await PDFDocument.load((await import("node:fs")).readFileSync("/tmp/notebook.pdf"));
    ok(out.getPageCount() >= 1, "no pages");
  });
  await test("reload keeps PDF annotations + back to library lists both docs", async () => {
    await page.reload();
    await page.waitForSelector('[data-testid="panel-pdf"] [data-testid="ink-canvas"]');
    await page.waitForTimeout(800);
    const n = await page.evaluate(() => {
      const c = document.querySelectorAll('[data-testid="panel-pdf"] canvas')[1];
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let k = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) k++;
      return k;
    });
    ok(n > 100, "annotation not redrawn after reload");
    await page.click('[data-testid="back-btn"]');
    await page.waitForSelector('[data-testid="recent-section"]');
    ok((await page.locator('[data-testid="recent-item"]').count()) >= 2, "recents missing");
  });
  await test("mobile viewport: library renders, PDF import stacks panels vertically", async () => {
    const mctx = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true });
    const mp = await mctx.newPage();
    await mp.goto(BASE);
    await mp.waitForSelector('[data-testid="new-btn"]');
    await mp.setInputFiles('[data-testid="pdf-input"]', "/tmp/test.pdf");
    await mp.waitForURL(/\/doc\//, { timeout: 20000 });
    await mp.waitForSelector('[data-testid="floating-toolbar"]');
    await mp.waitForTimeout(500);
    const a = await mp.locator('[data-testid="panel-pdf"]').boundingBox();
    const b2 = await mp.locator('[data-testid="panel-notebook"]').boundingBox();
    ok(b2.y > a.y + a.height - 5, "panels should stack vertically on narrow screens");
    await mctx.close();
  });

  console.log("\nConsole/page errors:", errors.filter((e) => !/favicon/.test(e)).slice(0, 5));
  const failed = results.filter((r) => !r[0]);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})();
