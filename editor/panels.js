export function debugText(logs) {
  return logs.map((entry) => entry.replace(
    /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3})(?=\S)/,
    "$1\t"
  )).join("\n");
}

export function installZoom(element, initialSize, changed = () => {}) {
  let size = initialSize;
  const setSize = (next) => {
    size = Math.max(8, Math.min(32, next));
    element.style.fontSize = `${size}px`;
    changed();
  };
  element.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (["+", "=", "-", "0"].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      setSize(event.key === "0" ? initialSize : size + (event.key === "-" ? -1 : 1));
    }
  }, true);
  element.addEventListener("wheel", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0) return;
    event.preventDefault();
    setSize(size + (event.deltaY < 0 ? 1 : -1));
  }, { passive: false });
  setSize(size);
}

export function installDebugPane(notify) {
  const panel = document.querySelector("#debug-panel");
  const log = document.querySelector("#debug-log");
  const splitter = document.querySelector("#debug-resize");
  const copy = document.querySelector("#debug-copy");
  const workspace = document.querySelector("#workspace");
  let pointer;
  log.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      event.stopPropagation();
      log.select();
    }
  });
  const maximum = () => Math.max(80, panel.clientHeight + workspace.clientHeight - 80);
  const resize = (height) => {
    const max = maximum();
    const next = Math.max(80, Math.min(max, height));
    panel.style.height = `${next}px`;
    splitter.setAttribute("aria-valuenow", Math.round(next));
    splitter.setAttribute("aria-valuemax", Math.round(max));
  };
  splitter.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    pointer = { id: event.pointerId, y: event.clientY, height: panel.getBoundingClientRect().height };
    splitter.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  splitter.addEventListener("pointermove", (event) => {
    if (pointer?.id === event.pointerId) resize(pointer.height + pointer.y - event.clientY);
  });
  splitter.addEventListener("lostpointercapture", () => { pointer = undefined; });
  splitter.addEventListener("pointerup", (event) => {
    if (splitter.hasPointerCapture(event.pointerId)) splitter.releasePointerCapture(event.pointerId);
  });
  splitter.addEventListener("keydown", (event) => {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    resize(event.key === "Home" ? 80 : event.key === "End" ? maximum() :
      panel.clientHeight + (event.key === "ArrowUp" ? 20 : -20));
  });
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(log.value);
      notify("Debug output copied.");
    } catch (error) {
      log.focus();
      log.select();
      notify(`Clipboard unavailable (${error.message}). Debug selected; press Ctrl+C or Command+C.`, true);
    }
  });
  installZoom(log, 12);
  return {
    render(logs) {
      const text = debugText(logs);
      if (text === log.value) return;
      const atEnd = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
      const top = log.scrollTop;
      const start = log.selectionStart;
      const end = log.selectionEnd;
      log.value = text;
      if (document.activeElement === log) log.setSelectionRange(start, end);
      log.scrollTop = atEnd ? log.scrollHeight : top;
    }
  };
}
