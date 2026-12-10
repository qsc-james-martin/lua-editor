import { ViewPlugin } from "@codemirror/view";

export const minimap = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view;
    this.host = document.querySelector("#minimap");
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("aria-hidden", "true");
    this.marker = document.createElement("div");
    this.marker.className = "minimap-viewport";
    this.host.replaceChildren(this.canvas, this.marker);
    this.host.setAttribute("role", "slider");
    this.host.setAttribute("aria-label", "Code minimap");
    this.host.setAttribute("aria-valuemin", "0");
    this.host.setAttribute("aria-valuemax", "100");
    this.host.tabIndex = 0;
    this.scroll = () => this.updatePosition(true);
    this.pointer = (event) => {
      if (event.type === "pointerdown") {
        this.host.setPointerCapture(event.pointerId);
        this.dragging = true;
      } else if (!this.dragging) return;
      const top = event.clientY - this.host.getBoundingClientRect().top + this.host.scrollTop;
      const fraction = Math.max(0, Math.min(1, top / this.height));
      const scroller = this.view.scrollDOM;
      scroller.scrollTop = fraction * scroller.scrollHeight - scroller.clientHeight / 2;
      event.preventDefault();
    };
    this.release = () => { this.dragging = false; };
    this.key = (event) => {
      const scroller = this.view.scrollDOM;
      const distance = {
        ArrowDown: 40, ArrowUp: -40, PageDown: scroller.clientHeight, PageUp: -scroller.clientHeight,
        Home: -scroller.scrollHeight, End: scroller.scrollHeight
      }[event.key];
      if (distance !== undefined) { scroller.scrollTop += distance; event.preventDefault(); }
    };
    view.scrollDOM.addEventListener("scroll", this.scroll);
    this.host.addEventListener("pointerdown", this.pointer);
    this.host.addEventListener("pointermove", this.pointer);
    this.host.addEventListener("pointerup", this.release);
    this.host.addEventListener("lostpointercapture", this.release);
    this.host.addEventListener("keydown", this.key);
    this.resize = new ResizeObserver(() => this.draw());
    this.resize.observe(view.scrollDOM);
    this.schedule();
  }

  schedule() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  update(update) {
    if (update.docChanged || update.geometryChanged) this.schedule();
    else if (update.viewportChanged) this.updatePosition(true);
  }

  draw() {
    const doc = this.view.state.doc;
    this.height = Math.min(7580, Math.max(30, doc.lines * 3));
    const width = this.host.clientWidth || 120;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.canvas.style.height = `${this.height}px`;
    const ctx = this.canvas.getContext("2d");
    ctx.scale(ratio, ratio);
    ctx.fillStyle = getComputedStyle(this.host).color;
    ctx.font = "2px monospace";
    const pitch = this.height / doc.lines;
    for (let i = 1; i <= doc.lines; i++) {
      ctx.fillText(doc.line(i).text.slice(0, 120), 3, (i - 1) * pitch + Math.min(2, pitch));
    }
    this.updatePosition(false);
  }

  updatePosition(follow) {
    if (!this.height) return;
    const scroller = this.view.scrollDOM;
    const total = Math.max(1, scroller.scrollHeight);
    const top = scroller.scrollTop / total * this.height;
    const height = Math.min(this.height, Math.max(6, scroller.clientHeight / total * this.height));
    this.marker.style.top = `${Math.min(top, this.height - height)}px`;
    this.marker.style.height = `${height}px`;
    this.host.setAttribute("aria-valuenow", String(Math.round(scroller.scrollTop / Math.max(1, total - scroller.clientHeight) * 100)));
    if (follow && !this.dragging) {
      if (top < this.host.scrollTop) this.host.scrollTop = top;
      else if (top + height > this.host.scrollTop + this.host.clientHeight) this.host.scrollTop = top + height - this.host.clientHeight;
    }
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.view.scrollDOM.removeEventListener("scroll", this.scroll);
    this.host.removeEventListener("pointerdown", this.pointer);
    this.host.removeEventListener("pointermove", this.pointer);
    this.host.removeEventListener("pointerup", this.release);
    this.host.removeEventListener("lostpointercapture", this.release);
    this.host.removeEventListener("keydown", this.key);
  }
});
