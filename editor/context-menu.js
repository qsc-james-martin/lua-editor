import { EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { indentLess, indentMore, redo, selectAll, toggleComment, undo } from "@codemirror/commands";
import { gotoLine, openSearchPanel, SearchQuery, setSearchQuery } from "@codemirror/search";
import { definitionAt, symbolAt } from "./completion.js";

export function goToDefinition(view, notify) {
  const pos = view.state.selection.main.head;
  const { name } = syntaxTree(view.state).resolveInner(pos, -1);
  const definition = /comment|string/i.test(name) ? null : definitionAt(view.state.doc.toString(), pos);
  if (definition === null) {
    notify("No definition found in this script.", true);
    return true;
  }
  view.dispatch({ selection: { anchor: definition }, effects: EditorView.scrollIntoView(definition, { y: "center" }) });
  view.focus();
  return true;
}

export function installContextMenu(view, notify) {
  const menu = document.querySelector("#editor-menu");
  let returnFocus;
  function close(focus = false) {
    menu.hidden = true;
    if (focus) view.focus();
  }
  function show(x, y) {
    returnFocus = document.activeElement;
    const symbol = symbolAt(view.state.doc.toString(), view.state.selection.main.head);
    const actions = [
      ["Go to definition", () => goToDefinition(view, notify)],
      ["Find word in script", () => {
        view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: symbol.name, wholeWord: true, caseSensitive: true })) });
        openSearchPanel(view);
      }, !symbol],
      ["Find and replace", openSearchPanel],
      ["Go to line", gotoLine],
      ["Toggle comment", toggleComment],
      ["Indent", indentMore],
      ["Outdent", indentLess],
      ["Undo", undo],
      ["Redo", redo],
      ["Select all", selectAll]
    ];
    menu.replaceChildren(...actions.map(([label, run, disabled]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.textContent = label;
      button.disabled = Boolean(disabled);
      button.addEventListener("click", () => { close(true); run(view); });
      return button;
    }));
    menu.hidden = false;
    menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - menu.offsetWidth))}px`;
    menu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - menu.offsetHeight))}px`;
    menu.querySelector("button").focus();
  }
  view.dom.addEventListener("contextmenu", (event) => {
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos !== null) {
      const { from, to } = view.state.selection.main;
      if (pos < from || pos > to) view.dispatch({ selection: { anchor: pos } });
    }
    event.preventDefault();
    show(event.clientX, event.clientY);
  });
  view.dom.addEventListener("keydown", (event) => {
    if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") {
      event.preventDefault();
      const coords = view.coordsAtPos(view.state.selection.main.head);
      show(coords?.left ?? 20, coords?.bottom ?? 60);
    }
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { close(true); event.preventDefault(); }
    const buttons = [...menu.querySelectorAll("button:not(:disabled)")];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const offset = event.key === "ArrowDown" ? 1 : -1;
      const index = buttons.indexOf(document.activeElement);
      buttons[(index + offset + buttons.length) % buttons.length].focus();
      event.preventDefault();
    } else if (event.key === "Tab") {
      close();
      returnFocus?.focus();
    }
  });
  document.addEventListener("pointerdown", (event) => { if (!menu.contains(event.target)) close(); });
}
