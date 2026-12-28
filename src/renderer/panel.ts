import {
  MODES,
  EFFORTS,
  OUTPUT_STYLES,
  DEFAULT_MODE,
  capabilitiesFor,
  effectiveModels,
  emptyPreset,
  type LaunchSpec,
  type Preset,
  type Settings,
} from "../core/types.js";
import { validatePreset, isValidModelValue, MODEL_VALUE_RULE } from "../core/validate.js";
import { eventToAccelerator } from "../core/accelerator.js";
import { launchFailureMessage } from "../core/launch-error.js";
import { moveId } from "../core/reorder.js";
import { PRESET_DRAG_TYPE, shouldBlockDrop } from "../core/drag-drop.js";
import "./bridge.js";

declare global {
  interface Window {
    launcher: {
      getPresets(): Promise<Preset[]>;
      upsertPreset(p: Preset): Promise<Preset[]>;
      removePreset(id: string): Promise<Preset[]>;
      reorderPresets(ids: string[]): Promise<Preset[]>;
      getSettings(): Promise<Settings>;
      saveSettings(s: Settings): Promise<Settings>;
      launch(spec: LaunchSpec): Promise<void>;
      // Builds the launch string via the same Rust code the `launch` command runs, so the
      // preview can never drift from what actually executes.
      previewLaunchString(spec: LaunchSpec): Promise<string>;
      validateWorkdir(dir: string): Promise<boolean>;
      detectClaude(): Promise<{ found: boolean; path?: string }>;
      detectTerminals(): Promise<string[]>;
      setHotkey(accel: string): Promise<string>;
      addStarterPresets(): Promise<Preset[]>;
      runAutoModeCritique(): Promise<void>;
      setPanelHeight(height: number): Promise<void>;
    };
  }
}

let availableTerminals: string[] = ["Terminal"]; // filled by detection; Terminal always present
let cancelRecording: (() => void) | null = null;

let presets: Preset[] = [];
let settings: Settings = { terminal: "iTerm", wd: "", cmd: "", claudeBinary: "", models: [], hotkey: "", forkSubagent: "" };
// thinkingBudget has no panel control; it is carried from a loaded preset so re-saving or launching it keeps the budget.
const sel = { model: "opus", mode: "auto", effort: "high", outputStyle: "", thinkingBudget: "" };
// Transient composer state (per-launch). wd seeds from the settings default; cmd
// is entered inline before each launch (not persisted).
const composer = { wd: "", cmd: "" };
// True once the user types in the command field; a command loaded from a preset is not an edit.
let cmdEdited = false;

const $ = (id: string): HTMLElement => document.getElementById(id)!;
// No mode selected => manual (ask for everything).
const composed = (): LaunchSpec => ({
  model: sel.model,
  mode: sel.mode || DEFAULT_MODE,
  effort: sel.effort,
  outputStyle: sel.outputStyle,
  thinkingBudget: sel.thinkingBudget,
  wd: composer.wd,
  cmd: composer.cmd,
});

/** The launchable LaunchSpec view of a saved preset (drops its id/name). */
const launchSpecOf = (p: Preset): LaunchSpec => ({
  model: p.model,
  mode: p.mode,
  effort: p.effort,
  outputStyle: p.outputStyle,
  // A budget saved for a model that ignores it is dropped, as the composer does.
  thinkingBudget: capabilitiesFor(p.model).thinkingBudget ? p.thinkingBudget : "",
  wd: p.wd,
  cmd: p.cmd,
});

/** Turn off the webview's text assistance for technical inputs (ids, paths, commands). */
function disableTextAssist(input: HTMLInputElement): void {
  input.setAttribute("autocapitalize", "off");
  input.setAttribute("autocorrect", "off");
  input.setAttribute("autocomplete", "off");
  input.spellcheck = false;
}

function sqBtn(label: string, on: boolean, onclick: () => void, disabled = false): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = "sq" + (on ? " on" : "") + (disabled ? " disabled" : "");
  b.textContent = label;
  if (!disabled) b.onclick = onclick;
  return b;
}

function currentModels(): { value: string; label: string }[] {
  return effectiveModels(settings.models);
}

function renderDials(): void {
  const caps = capabilitiesFor(sel.model);
  if (!caps.effort) sel.effort = "";
  if (caps.blockedModes.includes(sel.mode)) sel.mode = "";
  if (!caps.thinkingBudget) sel.thinkingBudget = "";
  const groups: [string, { value: string; label: string }[], keyof typeof sel][] = [
    ["g-model", currentModels(), "model"],
    ["g-mode", MODES, "mode"],
    ["g-effort", EFFORTS, "effort"],
    ["g-style", OUTPUT_STYLES, "outputStyle"],
  ];
  for (const [elId, options, key] of groups) {
    const host = $(elId);
    host.innerHTML = "";
    for (const o of options) {
      const disabled =
        (key === "effort" && !caps.effort) ||
        (key === "mode" && caps.blockedModes.includes(o.value));
      host.appendChild(
        sqBtn(
          o.label,
          sel[key] === o.value,
          () => {
            sel[key] = sel[key] === o.value ? "" : o.value;
            renderDials();
            renderPreview();
          },
          disabled,
        ),
      );
    }
  }
}

// Guards against a slow/out-of-order previewLaunchString response clobbering a newer one.
let previewToken = 0;
function renderPreview(): void {
  const spec = composed();
  // The preview is built by the same Rust code path `launch` runs, so it can never drift from
  // what actually executes.
  const token = ++previewToken;
  window.launcher
    .previewLaunchString(spec)
    .then((text) => {
      if (token === previewToken) $("preview").textContent = text;
    })
    .catch(() => {
      // previewLaunchString rejects only for a spec that `launch` would also refuse (e.g. an
      // unsafe dial). Clear the preview rather than show a misleading locally-built string.
      if (token === previewToken) $("preview").textContent = "";
    });
}

function presetEl(p: Preset, plain: boolean): HTMLElement {
  const el = document.createElement("div");
  el.className = "preset" + (plain ? " plain" : "");
  const extras = [
    p.outputStyle ? p.outputStyle.toLowerCase() : "",
    p.thinkingBudget === "0" && capabilitiesFor(p.model).thinkingBudget ? "think:off" : "",
  ].filter(Boolean);
  const meta = [p.model || "·", p.mode || "·", p.effort || "·", ...extras].join(" · ");
  const go = document.createElement("div");
  go.className = "go";
  go.innerHTML = `<span class="pname"></span><span class="pmeta"></span>`;
  (go.querySelector(".pname") as HTMLElement).textContent = p.name;
  (go.querySelector(".pmeta") as HTMLElement).textContent = plain ? "defaults" : meta;
  go.onclick = () => launch(launchSpecOf(p), p.name);
  el.appendChild(go);
  if (!plain) {
    makeDraggable(el, p.id);
    const ed = document.createElement("button");
    ed.className = "edit";
    ed.textContent = "✎";
    ed.title = "Load into composer";
    ed.onclick = () => {
      sel.model = p.model;
      sel.mode = p.mode;
      sel.effort = p.effort;
      sel.outputStyle = p.outputStyle;
      sel.thinkingBudget = p.thinkingBudget;
      composer.wd = p.wd;
      composer.cmd = p.cmd;
      cmdEdited = false;
      ($("cmd") as HTMLInputElement).value = p.cmd;
      updateCmdDot();
      renderDials();
      renderPreview();
      toast(`Loaded ${p.name}`);
    };
    el.appendChild(ed);

    const del = document.createElement("button");
    del.className = "del";
    del.textContent = "✕";
    del.title = "Delete preset";
    del.onclick = (e) => {
      e.stopPropagation();
      void deletePreset(p);
    };
    el.appendChild(del);
  }
  return el;
}

// The id of the preset being dragged; null when no drag is under way.
let dragId: string | null = null;

const dragTypes = (e: DragEvent): string[] => Array.from(e.dataTransfer?.types ?? []);

function makeDraggable(el: HTMLElement, id: string): void {
  el.draggable = true;
  el.addEventListener("dragstart", (e) => {
    dragId = id;
    e.dataTransfer!.effectAllowed = "move";
    e.dataTransfer!.setData(PRESET_DRAG_TYPE, id);
    el.classList.add("dragging");
  });
  el.addEventListener("dragend", () => {
    dragId = null;
    el.classList.remove("dragging");
    clearDropTargets();
  });
  el.addEventListener("dragover", (e) => {
    if (!dragTypes(e).includes(PRESET_DRAG_TYPE)) return;
    if (dragId === id) {
      clearDropTargets();
      return;
    }
    e.preventDefault();
    e.dataTransfer!.dropEffect = "move";
    clearDropTargets();
    el.classList.add("drop-target");
  });
  el.addEventListener("dragleave", (e) => {
    // Moving onto a child of this tile also fires dragleave; dragover marks it again at once.
    if (!el.contains(e.relatedTarget as Node | null)) el.classList.remove("drop-target");
  });
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    const from = e.dataTransfer?.getData(PRESET_DRAG_TYPE) ?? "";
    dragId = null;
    clearDropTargets();
    if (from !== "" && from !== id) void reorderPresets(from, id);
  });
}

function clearDropTargets(): void {
  $("presets").querySelectorAll(".drop-target").forEach((t) => t.classList.remove("drop-target"));
}

// Tauri's own drag handler is off (see tauri.conf.json), so without this the webview would
// navigate to a file, link or URL text dropped on the panel and replace its UI. Which drags
// to cancel is decided by shouldBlockDrop.
const EDITABLE_TEXT =
  "input:not([type=checkbox]):not([type=radio]):not([readonly]):not([disabled]), textarea:not([readonly]):not([disabled])";
const overTextField = (e: DragEvent): boolean =>
  e.target instanceof Element && e.target.closest(EDITABLE_TEXT) !== null;
document.addEventListener("dragover", (e) => {
  if (!shouldBlockDrop(dragTypes(e), overTextField(e))) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = "none";
});
document.addEventListener("drop", (e) => {
  if (shouldBlockDrop(dragTypes(e), overTextField(e))) e.preventDefault();
});

// Shows the new order at once, then saves it; a failed save shows what the file holds, or the
// old order if the file can't be read.
async function reorderPresets(fromId: string, toId: string): Promise<void> {
  const before = presets;
  const ids = moveId(before.map((p) => p.id), fromId, toId);
  const byId = new Map(before.map((p) => [p.id, p]));
  presets = ids.map((id) => byId.get(id)!);
  renderPresets();
  try {
    presets = await window.launcher.reorderPresets(ids);
  } catch (err) {
    toast(launchFailureMessage(err, "Couldn't save the new order"), 8000);
    presets = await window.launcher.getPresets().catch(() => before);
  }
  renderPresets();
}

// A refused delete means the file changed under the panel, so it reloads to show what's there.
async function deletePreset(p: Preset): Promise<void> {
  try {
    presets = await window.launcher.removePreset(p.id);
    toast(`Deleted ${p.name}`);
  } catch (err) {
    toast(launchFailureMessage(err, "Couldn't delete the preset"), 8000);
    presets = await window.launcher.getPresets().catch(() => presets);
  }
  renderPresets();
}

function renderPresets(): void {
  const wrap = $("presets");
  wrap.innerHTML = "";
  wrap.appendChild(presetEl({ ...emptyPreset(), name: "Plain claude" }, true));
  for (const p of presets) wrap.appendChild(presetEl(p, false));
}

function renderTerminalSeg(): void {
  const seg = $("seg-terminal");
  seg.innerHTML = "";
  if (!availableTerminals.includes(settings.terminal)) {
    settings.terminal = availableTerminals.includes("Terminal") ? "Terminal" : availableTerminals[0] ?? "Terminal";
  }
  for (const t of availableTerminals) {
    seg.appendChild(
      sqBtn(t, settings.terminal === t, () => {
        settings.terminal = t;
        renderTerminalSeg();
        void window.launcher.saveSettings(settings);
      }),
    );
  }
}

const FORK_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "Default" },
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
];

function renderFork(): void {
  const seg = $("seg-fork");
  seg.innerHTML = "";
  for (const o of FORK_OPTIONS) {
    seg.appendChild(
      sqBtn(o.label, (settings.forkSubagent || "") === o.value, () => {
        settings.forkSubagent = o.value;
        renderFork();
        renderPreview();
        void window.launcher.saveSettings(settings);
      }),
    );
  }
}

function renderModelEditor(): void {
  const host = $("model-editor");
  host.innerHTML = "";
  currentModels().forEach((m, i) => {
    const row = document.createElement("div");
    row.className = "model-row";
    const val = document.createElement("input");
    val.value = m.value;
    val.placeholder = "value (e.g. opus)";
    disableTextAssist(val); // model ids are technical tokens — never autocapitalize/-correct
    const lab = document.createElement("input");
    lab.value = m.label;
    lab.placeholder = "label";
    const rm = document.createElement("button");
    rm.className = "rm";
    rm.textContent = "✕";
    rm.title = "Remove model";
    val.onchange = () => applyModels();
    lab.onchange = () => applyModels();
    rm.onclick = () => {
      const next = currentModels().slice();
      next.splice(i, 1);
      settings.models = next; // may become [] -> effectiveModels falls back to built-ins
      persistModels();
    };
    row.append(val, lab, rm);
    host.appendChild(row);
  });
}

function applyModels(): void {
  const rows = Array.from($("model-editor").querySelectorAll(".model-row"));
  const next: { value: string; label: string }[] = [];
  let bad = false;
  for (const row of rows) {
    const inputs = row.querySelectorAll("input");
    const valEl = inputs[0] as HTMLInputElement;
    const labEl = inputs[1] as HTMLInputElement;
    const value = valEl.value.trim();
    const label = labEl.value.trim() || value;
    const ok = isValidModelValue(value);
    valEl.classList.toggle("invalid", !ok);
    if (!ok) {
      bad = true;
      continue;
    }
    next.push({ value, label });
  }
  if (bad) {
    toast(MODEL_VALUE_RULE);
    return;
  }
  settings.models = next;
  persistModels();
}

function persistModels(): void {
  void window.launcher.saveSettings(settings);
  renderModelEditor();
  renderDials();
  renderPreview();
}

function initHotkeyRecorder(): void {
  const rec = $("hotkey-rec") as HTMLButtonElement;
  const render = (): void => { rec.textContent = settings.hotkey || "Alt+W"; };
  render();
  rec.onclick = () => {
    cancelRecording?.(); // guard re-entrancy: detach any prior in-progress listener
    rec.classList.add("recording");
    rec.textContent = "Press a shortcut…";
    const cleanup = (): void => {
      window.removeEventListener("keydown", onKey, true);
      cancelRecording = null;
      rec.classList.remove("recording");
    };
    const onKey = async (e: KeyboardEvent): Promise<void> => {
      if (e.key === "Escape") { cleanup(); render(); return; }
      e.preventDefault();
      const accel = eventToAccelerator(e);
      if (!accel) return; // wait for a full chord (modifier + key)
      cleanup();
      const active = await window.launcher.setHotkey(accel);
      settings.hotkey = active;
      void window.launcher.saveSettings(settings);
      toast(active === accel
        ? `Hotkey set to ${accel}`
        : (active ? `${accel} unavailable — using ${active}` : `${accel} unavailable — no hotkey active`));
      render();
    };
    cancelRecording = cleanup;
    window.addEventListener("keydown", onKey, true);
  };
  ($("hotkey-reset") as HTMLButtonElement).onclick = async () => {
    const active = await window.launcher.setHotkey("Alt+W");
    settings.hotkey = active === "Alt+W" ? "" : active;
    void window.launcher.saveSettings(settings);
    render();
    toast(active ? `Hotkey reset to ${active}` : "Alt+W unavailable");
  };
  window.addEventListener("blur", () => { cancelRecording?.(); render(); });
  window.addEventListener("focusin", (e) => {
    if (cancelRecording && e.target !== rec) { cancelRecording(); render(); }
  });
}

function closeSettings(): void {
  cancelRecording?.();
  settings.models = settings.models.filter((m) => isValidModelValue(m.value));
  void window.launcher.saveSettings(settings);
  $("backdrop").classList.remove("open");
  fitPanel();
  void refreshClaudeStatus();
}

// The command field and preview collapse together behind the Options button. The state is pure
// UI, so it lives in localStorage rather than settings.json. The window is 640px tall expanded
// (tauri.conf.json); collapsing removes EXTRAS_HEIGHT, sized for a one-line preview so a longer
// one leaves a little empty card space rather than a scrollbar. The Settings sheet is sized for
// 640px, so the window goes back to full height while it is open.
const CMD_COLLAPSED_KEY = "cmdCollapsed";
const PANEL_HEIGHT = 640;
const EXTRAS_HEIGHT = 93;
let extrasCollapsed = false;

function fitPanel(): void {
  const settingsOpen = $("backdrop").classList.contains("open");
  const h = extrasCollapsed && !settingsOpen ? PANEL_HEIGHT - EXTRAS_HEIGHT : PANEL_HEIGHT;
  window.launcher.setPanelHeight(h).catch(() => toast("Couldn't resize the panel"));
}

function initCmdToggle(): void {
  const extras = $("extras");
  const toggle = $("options");
  const apply = (): void => {
    extras.classList.toggle("collapsed", extrasCollapsed);
    toggle.setAttribute("aria-expanded", String(!extrasCollapsed));
    toggle.title = extrasCollapsed ? "Show the command field and preview" : "Hide the command field and preview";
    $("options-chev").textContent = extrasCollapsed ? "▸" : "▾";
    updateCmdDot();
  };
  try { extrasCollapsed = localStorage.getItem(CMD_COLLAPSED_KEY) === "1"; } catch { /* storage unavailable */ }
  apply();
  if (extrasCollapsed) fitPanel();
  toggle.onclick = () => {
    extrasCollapsed = !extrasCollapsed;
    try { localStorage.setItem(CMD_COLLAPSED_KEY, extrasCollapsed ? "1" : "0"); } catch { /* storage unavailable */ }
    apply();
    fitPanel();
  };
}

// A dot on the Options button tells the user a hidden command is still part of the launch.
function updateCmdDot(): void {
  const collapsed = $("extras").classList.contains("collapsed");
  ($("cmd-dot") as HTMLElement).hidden = !(collapsed && composer.cmd.trim() !== "");
}

function syncInputs(): void {
  ($("s-wd") as HTMLInputElement).value = settings.wd;
  ($("s-claude") as HTMLInputElement).value = settings.claudeBinary;
  ($("cmd") as HTMLInputElement).value = composer.cmd;
  updateCmdDot();
}

let toastT: ReturnType<typeof setTimeout>;
function toast(msg: string, ms = 2400): void {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove("show"), ms);
}

function clearCommand(): void {
  composer.cmd = "";
  cmdEdited = false;
  ($("cmd") as HTMLInputElement).value = "";
  updateCmdDot();
  renderPreview();
}

/** Resolves true when the launch went through, so callers can clear the composer only then. */
async function launch(spec: LaunchSpec, name: string): Promise<boolean> {
  toast(`Launching ${name || "session"}…`);
  try {
    await window.launcher.launch(spec);
    return true;
  } catch (err) {
    // A failure reason is a sentence to read, so it stays up longer than a status toast.
    toast(launchFailureMessage(err), 8000);
    return false;
  }
}

function openSaveRow(): void {
  const input = $("save-name") as HTMLInputElement;
  input.value = "";
  $("save-row").classList.add("open");
  input.focus();
}

function closeSaveRow(): void {
  $("save-row").classList.remove("open");
}

async function refreshClaudeStatus(): Promise<void> {
  let found = false;
  try {
    found = (await window.launcher.detectClaude()).found;
  } catch {
    found = false;
  }
  const show = !found && !settings.claudeBinary.trim();
  $("claude-banner").classList.toggle("show", show);
}

async function confirmSave(): Promise<void> {
  const input = $("save-name") as HTMLInputElement;
  const name = input.value.trim();
  const preset: Preset = {
    ...emptyPreset(), name, ...sel,
    wd: composer.wd, cmd: composer.cmd,
  };
  const result = validatePreset(preset);
  if (!result.valid) {
    toast(result.errors.join(" "));
    input.focus();
    return;
  }
  presets = await window.launcher.upsertPreset(preset);
  closeSaveRow();
  if (cmdEdited) clearCommand();
  renderPresets();
  toast(`Saved ${name}`);
}

async function init(): Promise<void> {
  initCmdToggle();
  try {
    [presets, settings] = await Promise.all([window.launcher.getPresets(), window.launcher.getSettings()]);
  } catch {
    presets = [];
    settings = { terminal: "iTerm", wd: "", cmd: "", claudeBinary: "", models: [], hotkey: "", forkSubagent: "" };
    toast("Couldn't load saved config — check presets.json / settings.json");
  }
  composer.wd = settings.wd;
  composer.cmd = "";

  try {
    availableTerminals = await window.launcher.detectTerminals();
    if (availableTerminals.length === 0) availableTerminals = ["Terminal"];
  } catch {
    availableTerminals = ["Terminal"];
  }

  if (!availableTerminals.includes(settings.terminal)) {
    settings.terminal = availableTerminals.includes("Terminal")
      ? "Terminal"
      : (availableTerminals[0] ?? "Terminal");
    void window.launcher.saveSettings(settings);
  }

  $("launch").onclick = async () => {
    if (await launch(composed(), "current")) clearCommand();
  };
  $("save").onclick = () => openSaveRow();
  $("save-confirm").onclick = () => void confirmSave();
  $("save-cancel").onclick = () => closeSaveRow();
  ($("save-name") as HTMLInputElement).onkeydown = (e) => {
    if (e.key === "Enter") void confirmSave();
    else if (e.key === "Escape") closeSaveRow();
  };
  ($("cmd") as HTMLInputElement).oninput = () => {
    composer.cmd = ($("cmd") as HTMLInputElement).value;
    updateCmdDot();
    cmdEdited = true;
    renderPreview();
  };
  $("copy-preview").onclick = async () => {
    const text = $("preview").textContent ?? "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast("Command copied");
    } catch {
      toast("Copy failed — clipboard unavailable");
    }
  };
  $("open-settings").onclick = () => {
    syncInputs();
    renderTerminalSeg();
    renderFork();
    renderModelEditor();
    $("backdrop").classList.add("open");
    fitPanel();
  };
  $("critique-automode").onclick = () => {
    void window.launcher
      .runAutoModeCritique()
      .then(() => toast("Opened auto-mode critique in your terminal"))
      .catch((err) => toast(launchFailureMessage(err, "Couldn't open the terminal"), 8000));
  };
  $("add-starters").onclick = async () => {
    try {
      presets = await window.launcher.addStarterPresets();
      renderPresets();
      toast("Starter presets added");
    } catch {
      toast("Couldn't add starter presets");
    }
  };
  $("close-settings").onclick = () => closeSettings();
  $("backdrop").onclick = (e) => {
    if (e.target === $("backdrop")) closeSettings();
  };
  ($("s-wd") as HTMLInputElement).oninput = () => {
    const v = ($("s-wd") as HTMLInputElement).value;
    settings.wd = v;
    composer.wd = v;
    renderPreview();
  };
  ($("s-claude") as HTMLInputElement).oninput = () => {
    settings.claudeBinary = ($("s-claude") as HTMLInputElement).value;
    renderPreview();
  };
  $("add-model").onclick = () => {
    settings.models = [...currentModels(), { value: "", label: "" }];
    renderModelEditor();
  };

  renderDials();
  renderPreview();
  renderPresets();
  renderTerminalSeg();
  syncInputs();
  void refreshClaudeStatus();
  initHotkeyRecorder();
}

window.addEventListener("DOMContentLoaded", () => {
  init().catch(() => toast("Initialization failed"));
});
