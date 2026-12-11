# Lua Editor for Q-SYS

A proof of concept for an alternative Q-SYS Lua editor, built to be faster and more customizable than the built-in Designer script editor.

Instead of replacing native script components, **Lua Editor** acts as a web-based editing proxy for existing **Text Controllers** (`device_controller_script`) and **Control Scripts** (`control_script_2`). Every target component keeps its own controls, wiring, and Lua runtime—this plugin just gives you a faster, modern editor inside Q-SYS Designer.

## How it works

1. **Proxy architecture:** The plugin runs inside Q-SYS Designer emulation and connects to any native Text Controller or Control Script that has a **Code Name** and **Script Access** (`Script` or `All`).
2. **Embedded local web server:** On emulation start, the plugin starts a loopback-only `TcpSocketServer` (`127.0.0.1`) serving a self-contained **CodeMirror 6** web editor bundled directly inside `LuaEditor.qplug`. Everything runs locally with no CDN or external services.
3. **Designer web view:** Clicking **Open in Designer** launches the editor in Designer's built-in web view using a per-session tokenized URL.
4. **Native component bridge:** The plugin reads and writes the target script through standard Q-SYS Named Component controls:
   - `code` — read source, check for external changes via SHA-256 revision fingerprinting, and write applied drafts back with readback verification.
   - `script.status` — stream live controller status into the toolbar.
   - `reload` / `script.stop` — start or stop the script stored in the target component.
   - `log.history`, `log.history.mixed`, `log.history.hex`, `log.clear` — poll and clear debug output in all three native display modes.
5. **Safe, explicit writes:** Edits stay local in the editor until you click **Apply** (`Ctrl+R` or `Ctrl+S`, `Cmd` on Mac). Apply runs a Lua 5.3 syntax check, verifies that the target's `code` control hasn't changed in Designer since you loaded it, writes the source, and confirms readback.
6. **Automatic port management:** The plugin face exposes a runtime **Preferred port** (default `1725`), a read-only **Listening** port, and a **Restart** button. If the preferred port is busy, the plugin automatically tries up to 32 consecutive ports (never exceeding `65535`), allowing multiple instances without port clashes.

## What it does

### Editing & navigation
- **Fast CodeMirror 6 editor** with Lua 5.3 syntax highlighting in light and dark themes (including distinct highlighting for built-ins such as `print`).
- **Right-hand minimap** with clickable and draggable viewport scrolling.
- **Compact Find & Replace** (`Ctrl+F` / `Cmd+F`) docked at the top right.
- **Same-file Go to Definition** (`F12` or right-click) respecting Lua lexical scope and shadowing.
- **Context menu** (right-click or `Shift+F10`) for Go to Definition, Find word, Find & Replace, Go to line, Toggle comment, Indent/Outdent, Undo/Redo, and Select all.
- **Independent zoom** (`Ctrl/Cmd` + `+`/`-`/`0` or `Ctrl/Cmd` + scroll wheel, 8–32 px) for the code editor and debug pane separately.

### Q-SYS-aware autocomplete & snippets
- **Live Lua 5.3 diagnostics** powered by `luaparse`, plus remote compiler error highlighting when a target faults after Apply.
- **Component & control completion:** Suggests `Controls.`, array indices (`Controls.Key[`), `Component.New("...")` code names, and external named-component controls. Text Controllers read their `config` metadata when exposed; Control Scripts use `Component.GetControls`.
- **Constructor & scope inference:** Recognizes `TcpSocket.New()`, `UdpSocket.New()`, `Timer.New()`, and `Component.New(...)` variables to offer matching methods, properties, and `EventHandler` callback signatures (e.g., typing `Socket.Ev` or `Controls.Key[1].Ev`).
- **Declared function argument snippets:** Static analysis detects functions declared in the current script (including anonymous assignments and table methods) and inserts editable argument placeholders while preserving existing parentheses.
- **30 built-in snippets** with Tab/Shift+Tab placeholder navigation, linked repeated names, and code previews:
  - **Lua:** `for pairs`, `for ipairs`, `for numeric`, `if`, `if else`, `if elseif`, `while`, `repeat`, `function`, `callback`, `pcall`, `string match`.
  - **Controls & components:** `control handler`, `control array handlers`, `trigger handler`, `component control`, `component list`, `component controls`.
  - **Timing:** `timer`, `delay`.
  - **Networking:** `tcp client`, `tcp handler`, `tcp read lines`, `udp listener`, `udp handler`, `udp send`, `http get`, `http post`.
  - **JSON:** `json decode`, `json encode`.

### Runtime controls, sync & debug output
- **Slim status toolbar:** Displays the target's live `script.status` with a coloured indicator dot (hover for the full message) alongside **Start**, **Stop**, **Reload**, and **Apply**.
- **External-change detection:** Each debug poll compares the target's source revision against your loaded base and displays **In sync**, **Draft**, **Designer changed — Reload**, or **Sync unavailable** without ever silently overwriting your draft.
- **Chronological debug viewer:** Polls every 1.5 s, reverses Q-SYS's newest-first history into chronological order, adds a separator after each timestamp, and caps snapshots at 128 entries / 64 KiB for smooth performance.
- **Display modes & tools:** Switch between **Text** (`log.history`), **Visible characters** (`log.history.mixed`), and **Hex** (`log.history.hex`), **Copy all** retained output, **Clear** native history (`log.clear`), resize the debug pane with the divider (mouse or keyboard), and use `Ctrl+A` / `Cmd+A` inside the debug area to select only debug text.
- **Persistent selection:** Remembers the selected script in a hidden `SelectedController` control so it restores when you reopen the editor or redeploy a saved design.

## Getting started

1. Install `LuaEditor.qplug` in Q-SYS Designer and add **Developer Tools > Lua Editor** to your design.
2. Give your target Text Controller or Control Script a **Code Name** and set **Script Access** to `Script` or `All`.
3. Start emulation on Windows, open the **Lua Editor** plugin, and click **Open in Designer**.
4. Select a script component from the dropdown, edit with `Ctrl+Space` autocomplete/snippets, and press **Apply** (`Ctrl+R` / `Ctrl+S`) to write changes back.

## Security & limitations

- **Emulation-only:** The HTTP server refuses to start on a Core.
- **Localhost & session auth:** Rejects non-loopback peers, validates `Host` and explicit `Origin` headers, and requires a per-runtime random Bearer token passed in the URL fragment. Do not share the session URL; reopen the editor from the plugin after an emulation or port restart.
- **Source size:** Scripts are limited to 64 KiB.
- **Control array discovery:** Text Controller array shapes come from its `config` property when exposed. Control Scripts and Text Controllers without readable config fall back to `Component.GetControls`, which cannot reliably distinguish array elements from controls with spaces in their names.
- **Debug polling:** Very fast printing may roll past Q-SYS's 128-line history buffer between 1.5 s polls; the pane is a live debug viewer rather than a full log recorder.

## Build & test

```sh
npm ci
npm run build
npm test
```

`npm run build` bundles the CodeMirror editor (`editor/`) and open-source notices into `LuaEditor.qplug` alongside the Lua plugin backend (`src/plugin.lua`). `npm test` runs the Node unit tests (`tests/*.test.js`) and the Lua integration suite (`tests/proxy.lua`) against the local Q-SYS mock.

