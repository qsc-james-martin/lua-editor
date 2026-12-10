import { EditorView, basicSetup } from "codemirror";
import { autocompletion, pickedCompletion } from "@codemirror/autocomplete";
import { HighlightStyle, indentUnit, StreamLanguage, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { linter, setDiagnostics } from "@codemirror/lint";
import { Compartment, EditorState, Transaction } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { indentWithTab } from "@codemirror/commands";
import { openSearchPanel, search } from "@codemirror/search";
import { analyze, complete, escapeLua, resolveExternal } from "./completion.js";
import { goToDefinition, installContextMenu } from "./context-menu.js";
import { minimap } from "./minimap.js";
import { installDebugPane, installZoom } from "./panels.js";

const target = document.querySelector("#target");
const reload = document.querySelector("#reload");
const apply = document.querySelector("#apply");
const status = document.querySelector("#status");
const indicator = document.querySelector("#dirty");
const controllerStatus = document.querySelector("#controller-status");
const startButton = document.querySelector("#script-start");
const stopButton = document.querySelector("#script-stop");
const debugState = document.querySelector("#debug-state");
const debugMode = document.querySelector("#debug-mode");
const clearButton = document.querySelector("#debug-clear");
const token = window.location.hash.slice(1);
const readOnly = new Compartment();
const dark = EditorView.theme({
  "&": { backgroundColor: "#202222", color: "#eee" },
  ".cm-content": { caretColor: "#eee" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#eee" },
  ".cm-gutters": { backgroundColor: "#272929", color: "#aaaeae", borderColor: "#393d3d" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#303434" },
  ".cm-tooltip": { backgroundColor: "#303434", borderColor: "#555" }
}, { dark: true });
const darkSyntax = HighlightStyle.define([
  { tag: tags.keyword, color: "#c9a6ee" },
  { tag: [tags.string, tags.special(tags.string)], color: "#a9cf8f" },
  { tag: [tags.number, tags.bool, tags.null], color: "#efb180" },
  { tag: tags.comment, color: "#b0b3a8" },
  { tag: tags.standard(tags.variableName), color: "#dcdcaa" },
  { tag: [tags.definition(tags.variableName), tags.function(tags.variableName)], color: "#93cde1" }
]);
const lightSyntax = HighlightStyle.define([
  { tag: tags.keyword, color: "#7b28a5" },
  { tag: [tags.string, tags.special(tags.string)], color: "#247137" },
  { tag: [tags.number, tags.bool, tags.null], color: "#9b4500" },
  { tag: tags.comment, color: "#66715d" },
  { tag: tags.standard(tags.variableName), color: "#795e26" },
  { tag: [tags.definition(tags.variableName), tags.function(tags.variableName)], color: "#006b87" }
]);

let components = [];
let current;
let busy = false;
let parsed;
let remoteDiagnostic;
let statusCheck;
let debugGeneration = 0;
let debugTimer;
let actionBusy = false;
const otherControls = new Map();

function show(message, error = false) {
  status.textContent = message;
  status.toggleAttribute("data-error", error);
}

function showControllerStatus(value, detail) {
  const text = value || "Unavailable";
  controllerStatus.textContent = text;
  controllerStatus.title = detail || text;
  controllerStatus.dataset.state = !value ? "unknown" :
    /^OK\b/i.test(value) ? "ok" : /^(Fault|Error)\b/i.test(value) ? "fault" : "warning";
}

async function api(path, payload) {
  const headers = { Authorization: `Bearer ${token}` };
  const options = { headers, signal: AbortSignal.timeout(6500) };
  if (payload !== undefined) {
    headers["Content-Type"] = "application/json";
    options.method = "POST";
    options.body = JSON.stringify(payload);
  }
  const response = await fetch(`/api/${path}`, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status})`);
  return result;
}

function analysis(state, pos) {
  if (parsed?.doc !== state.doc || parsed.pos !== pos) {
    const result = analyze(state.doc.toString(), pos);
    parsed = { ...result, doc: state.doc, pos };
  }
  return parsed;
}

function diagnostic(doc, line, column, message) {
  const row = doc.line(Math.min(doc.lines, Math.max(1, line)));
  const from = column === undefined ? row.from : Math.min(row.to, row.from + Math.max(0, column));
  return { from, to: column === undefined ? row.to : Math.min(row.to, from + 1), severity: "error", message };
}

function diagnostics(view) {
  if (!current || view.state.doc.length > 64 * 1024) return [];
  if (remoteDiagnostic?.doc === view.state.doc) return [remoteDiagnostic.marker];
  const { error } = analysis(view.state, view.state.selection.main.head);
  return error ? [diagnostic(view.state.doc, error.line || 1, error.column, error.message)] : [];
}

function markRemote(view, message) {
  const match = message.match(/(?:^|\D)(\d+):\s/);
  if (!match) return;
  const marker = diagnostic(view.state.doc, Number(match[1]), undefined, message);
  remoteDiagnostic = { doc: view.state.doc, marker };
  view.dispatch(setDiagnostics(view.state, [marker]));
}

function bracketApply(view, completion, from, to) {
  const insert = `["${escapeLua(completion.label)}"]`;
  view.dispatch({
    changes: { from: from - 1, to, insert },
    selection: { anchor: from - 1 + insert.length },
    annotations: [pickedCompletion.of(completion), Transaction.userEvent.of("input.complete")]
  });
}

async function suggest(context) {
  if (!current || context.state.doc.length > 64 * 1024) return null;
  const node = syntaxTree(context.state).resolveInner(context.pos, -1);
  if (/comment/i.test(node.name)) return null;
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const result = complete({
    before, pos: context.pos, explicit: context.explicit, bindings: analysis(context.state, context.pos).bindings,
    components, controls: current.controls
  });
  if (!result) return null;
  if (result.component) {
    const name = result.component;
    if (!otherControls.has(name)) {
      otherControls.set(name, api("controls", { name }).then((result) => result.controls ?? []).catch((error) => {
        otherControls.delete(name);
        throw error;
      }));
    }
    try {
      return resolveExternal(result, await otherControls.get(name));
    } catch (error) {
      if (!context.aborted) show(error.message, true);
      return null;
    }
  }
  if (/string/i.test(node.name) && !result.options.some((option) => typeof option.apply === "string")) return null;
  return { from: result.from, options: result.options.map((option) =>
    option.bracket ? { ...option, apply: bracketApply } : option) };
}

function normalized(text) {
  return text.replace(/\r\n?/g, "\n");
}

function dirty() {
  return current && view.state.doc.toString() !== normalized(current.base);
}

function updateToolbar() {
  const changed = dirty();
  target.disabled = busy || actionBusy || !components.some((component) => component.editable);
  reload.disabled = busy || actionBusy || !current;
  apply.disabled = busy || actionBusy || !changed;
  startButton.disabled = busy || actionBusy || !current?.canStart;
  stopButton.disabled = busy || actionBusy || !current?.canStop;
  clearButton.disabled = busy || actionBusy || !current?.canClear;
  debugMode.disabled = busy || actionBusy || !current;
  indicator.dataset.state = !current?.syncKnown ? "unknown" : current.remoteChanged ? "remote" : "local";
  indicator.textContent = current ? [
    !current.syncKnown ? "Sync unavailable" : current.remoteChanged ? "Designer changed — Reload" : "",
    changed ? "Draft" : current.syncKnown && !current.remoteChanged ? "In sync" : ""
  ].filter(Boolean).join(" · ") : "";
  indicator.title = indicator.textContent;
}

function editorState(doc, locked) {
  return EditorState.create({
    doc,
    extensions: [
      keymap.of([
        { key: "Mod-s", run: () => { if (!apply.disabled) void applyDraft(); return true; } },
        { key: "Ctrl-f", run: openSearchPanel, scope: "editor search-panel" },
        { key: "F12", run: (view) => goToDefinition(view, show) },
        indentWithTab
      ]),
      basicSetup,
      search({ top: true }),
      indentUnit.of("  "),
      StreamLanguage.define(lua),
      autocompletion({ override: [suggest] }),
      linter(diagnostics, { delay: 350 }),
      EditorView.contentAttributes.of({ "aria-label": "Script Lua source", spellcheck: "false" }),
      readOnly.of(EditorState.readOnly.of(locked)),
      minimap,
      ...(window.matchMedia("(prefers-color-scheme: dark)").matches ?
        [dark, syntaxHighlighting(darkSyntax)] : [syntaxHighlighting(lightSyntax)]),
      EditorView.updateListener.of((update) => { if (update.docChanged) updateToolbar(); })
    ]
  });
}

const view = new EditorView({ state: editorState("", true), parent: document.querySelector("#editor") });
installContextMenu(view, show);
installZoom(view.dom, 14, () => view.requestMeasure());
const debug = installDebugPane(show);

function stopDebug() {
  debugGeneration++;
  clearTimeout(debugTimer);
}

async function pollDebug(generation) {
  if (!current || generation !== debugGeneration) return;
  const { name } = current;
  const revision = current.revision;
  try {
    const result = await api("debug", { name, mode: debugMode.value });
    if (generation !== debugGeneration || current?.name !== name) return;
    current.canStart = result.canStart === true;
    current.canStop = result.canStop === true;
    current.canClear = result.canClear === true;
    showControllerStatus(result.status);
    if (!busy && current.revision === revision) {
      current.remoteChanged = result.revision !== current.revision;
      current.syncKnown = true;
    }
    debugState.textContent = [result.status, result.note].filter(Boolean).join(" · ") || "Status unavailable.";
    debug.render(result.logs ?? []);
  } catch (error) {
    if (generation !== debugGeneration) return;
    debugState.textContent = `Debug unavailable: ${error.message}`;
    showControllerStatus(undefined, `Controller status unavailable: ${error.message}`);
    current.canStart = current.canStop = current.canClear = false;
    current.syncKnown = false;
  }
  if (generation === debugGeneration) {
    updateToolbar();
    debugTimer = setTimeout(() => void pollDebug(generation), 1500);
  }
}

async function scriptAction(action) {
  if (!current || busy || actionBusy) return;
  const { name } = current;
  actionBusy = true;
  if (action === "clear") stopDebug();
  updateToolbar();
  try {
    await api("action", { name, action });
    if (current?.name === name) {
      if (action === "clear") {
        debug.render([]);
        show("Debug history cleared.");
      } else {
        show(`${action === "start" ? "Start" : "Stop"} requested for the stored script.${dirty() ? " Draft not applied." : ""}`);
      }
    }
  } catch (error) {
    show(error.message, true);
  } finally {
    actionBusy = false;
    updateToolbar();
    if (action === "clear" && current) {
      const generation = debugGeneration;
      debugTimer = setTimeout(() => void pollDebug(generation), 150);
    }
  }
}

async function loadTarget(name) {
  const old = current?.name ?? "";
  if (dirty() && !window.confirm("Discard the unapplied draft?")) {
    target.value = old;
    return;
  }
  busy = true;
  stopDebug();
  updateToolbar();
  view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(true)) });
  try {
    if (name) {
      show(`Loading ${name}...`);
      const data = await api("script", { name });
      if (typeof data.source !== "string") throw new Error("The script component returned no source.");
      current = { name, base: data.source, revision: data.revision, syncKnown: true, controls: data.controls ?? [] };
      showControllerStatus(data.status);
      debug.render([]);
      debugState.textContent = "Reading controller diagnostics...";
      view.setState(editorState(normalized(data.source), false));
      show([data.status, data.note].filter(Boolean).join(" · ") || `Opened ${name}`);
    } else {
      await api("script", { name: "" });
      current = undefined;
      showControllerStatus(undefined, "No controller selected");
      controllerStatus.textContent = "No controller";
      debug.render([]);
      debugState.textContent = "Select a controller.";
      view.setState(editorState("", true));
      show("Select a script component.");
    }
    parsed = remoteDiagnostic = statusCheck = undefined;
  } catch (error) {
    target.value = old;
    view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(!current)) });
    show(error.message, true);
  } finally {
    busy = false;
    updateToolbar();
    if (current) void pollDebug(debugGeneration);
  }
}

async function readStatus(name, appliedDoc, checked) {
  const check = {};
  statusCheck = check;
  await new Promise((resolve) => setTimeout(resolve, 400));
  if (statusCheck !== check || current?.name !== name) return;
  const syntaxNote = checked ? "" : " Native preflight unavailable.";
  try {
    const result = await api("status", { name });
    if (statusCheck !== check || current?.name !== name) return;
    showControllerStatus(result.status);
    const resultText = result.status ? ` Controller: ${result.status}` : " Controller status unavailable.";
    const fault = /^Fault\b/i.test(result.status ?? "");
    show(`Source written.${syntaxNote}${resultText}`, fault);
    if (fault && view.state.doc === appliedDoc) markRemote(view, result.status);
  } catch (error) {
    if (statusCheck === check) show(`Source written.${syntaxNote} Status read failed: ${error.message}`, true);
  }
}

async function applyDraft() {
  if (busy || actionBusy || !dirty()) return;
  const appliedDoc = view.state.doc;
  const text = appliedDoc.toString();
  const ending = current.base.includes("\r\n") ? "\r\n" : current.base.includes("\r") && !current.base.includes("\n") ? "\r" : "\n";
  const source = text.replace(/\n/g, ending);
  if (new TextEncoder().encode(source).length > 64 * 1024) {
    show("Source exceeds the 64 KiB spike limit.", true);
    return;
  }
  const { error } = analyze(text, view.state.selection.main.head);
  if (error) {
    show(error.message, true);
    return;
  }
  const { name, base } = current;
  busy = true;
  statusCheck = undefined;
  updateToolbar();
  show(`Applying to ${name}...`);
  try {
    const result = await api("apply", { name, base, source });
    current.base = source;
    current.revision = result.revision;
    current.remoteChanged = false;
    current.syncKnown = true;
    show("Source written. Checking controller status...");
    void readStatus(name, appliedDoc, result.checked);
  } catch (error) {
    show(error.message, true);
    if (view.state.doc === appliedDoc) markRemote(view, error.message);
  } finally {
    busy = false;
    updateToolbar();
  }
}

target.addEventListener("change", () => void loadTarget(target.value));
reload.addEventListener("click", () => { if (current) void loadTarget(current.name); });
apply.addEventListener("click", () => void applyDraft());
startButton.addEventListener("click", () => void scriptAction("start"));
stopButton.addEventListener("click", () => void scriptAction("stop"));
clearButton.addEventListener("click", () => void scriptAction("clear"));
debugMode.addEventListener("change", () => {
  stopDebug();
  if (current && !busy && !actionBusy) void pollDebug(debugGeneration);
});
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "r") {
    event.preventDefault();
    if (!apply.disabled) void applyDraft();
  }
}, true);
window.addEventListener("beforeunload", (event) => { if (dirty()) event.preventDefault(); });

async function connect() {
  try {
    const result = await api("design");
    components = result.components ?? [];
    const options = components.filter((item) => item.editable);
    for (const { name } of options) target.add(new Option(name, name));
    show(options.length ? "Select a script component." : "No supported script components found. Enable Script Access in Designer.");
    updateToolbar();
    if (result.selected) {
      if (options.some(({ name }) => name === result.selected)) {
        target.value = result.selected;
        await loadTarget(result.selected);
      } else {
        show(`Saved script component "${result.selected}" is unavailable. Check its Code Name and Script Access.`, true);
      }
    }
  } catch (error) {
    show(error.message, true);
  }
}

void connect();
