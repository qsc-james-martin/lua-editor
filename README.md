# Lua Editor for Q-SYS — spike

A web editor for native **Text Controllers** (`device_controller_script`) and **Control Scripts** (`control_script_2`). Each component still owns its controls, wiring and Lua runtime.

1. Install `LuaEditor.qplug` in Q-SYS Designer and add **Developer Tools > Lua Editor** to a test design.
2. Set the target script component's **Code Name** and enable **Script Access** (`Script` or `All`).
3. Emulate the design on Windows. Open the plugin and click **Open in Designer**.
4. Choose a controller. Use **Ctrl+Space** for suggestions and **Apply** (**Ctrl+R** or **Ctrl+S**, also Command on Mac) to write your draft back. Edits are not sent as you type. **Reload** rereads the controller and discards a draft only after confirmation.

The selection is stored in the plugin's hidden `SelectedController` text control and restored when the editor opens. Save the design in Designer to retain the selected component with the design. Choosing **Select a script** clears it. An unavailable saved component is reported without replacing it.

The plugin face has a **Preferred port** field (default `1725`) and a read-only **Listening** port. If binding fails, it tries the next port automatically: at most 32 consecutive ports, never exceeding `65535`. Multiple instances can share the same preferred port and choose separate listening ports. If the whole range fails, change the preferred port or press **Restart** to retry. Bind errors are logged.

Editing the preferred port or pressing **Restart** closes existing editor connections, restarts the server and updates **Open in Designer**. Reopen the editor afterward; first copy any unapplied draft you want to keep. Invalid port edits report an error without stopping an already-listening server. Valid ports are whole numbers from `1024` to `65535`. Save the design to retain the preferred-port control value. The former **Editor Port** design property has been removed; upgraded instances initially use the new default unless a preferred-port control value is already saved.

Try `Controls.`, `Controls.Key[` (if `Key` is an array), `Component.New("`, `Timer.`, and `sock:` after `sock = TcpSocket.New()`. Text Controller completion reads its config when available; Control Scripts use the names reported by `Component.GetControls`. Without a readable Text Controller config, completion may not know an array's shape. Source is limited to 64 KiB.

## Code snippets

Type a prefix, choose a snippet with the arrow keys, and press **Enter** to insert the whole block. **Tab** and **Shift+Tab** move between editable placeholders. Repeated names are selected together, and inserted lines follow the surrounding indentation. Snippets show a code preview in the completion menu.

- **Lua:** `for pairs`, `for ipairs`, `for numeric`, `if`, `if else`, `if elseif`, `while`, `repeat`, `function`, `callback`, `pcall`, `string match`.
- **Controls and components:** `control handler`, `control array handlers`, `trigger handler`, `component control`, `component list`, `component controls`.
- **Timing:** `timer`, `delay`.
- **Networking:** `tcp client`, `tcp handler`, `tcp read lines`, `udp listener`, `udp handler`, `udp send`, `http get`, `http post`.
- **JSON:** `json decode`, `json encode`.

For an existing socket or timer, type `Socket.Ev`, `Udp.Ev`, or `PollTimer.Ev` and choose **EventHandler (snippet)**. The editor uses the matching callback signature when it recognizes the variable's constructor. The same shortcut works on controls such as `Controls.Key[1].Ev`. Replace sample control names, addresses, ports and callback bodies before applying.

Functions declared in the current script, including anonymous function assignments and simple table methods, offer call snippets with their argument names. Tab moves between those arguments. Existing parentheses are preserved. This uses static Lua analysis, not AI.

## Editor and runtime

- The compact top toolbar shows the downstream script component's live `script.status`, with a coloured status dot. Hover for the full message if it is shortened; this is separate from the editor's draft/sync indicator.
- Click or drag the highlighted viewport in the right-hand minimap to scroll. **Tab** indents and **Shift+Tab** outdents outside an active snippet.
- Right-click the source for **Go to definition** (also **F12**, within the same script), **Find and replace**, **Go to line**, and editing commands.
- **Debug output** polls every 1.5 seconds, displaying oldest to newest with a separator after each timestamp. Snapshots replace rather than accumulate: at most 128 native history entries and 64 KiB are retained, dropping older entries first. An oversized individual message is shortened with a visible limit notice. Very fast printing may roll out of Q-SYS history between polls; this is a debug viewer, not a complete log recorder.
- **Text**, **Visible characters**, and **Hex** read `log.history`, `log.history.mixed`, and `log.history.hex` respectively. **Copy all** copies the entire retained display in the selected mode. **Clear** triggers native `log.clear` (also clearing the history visible in Designer). Missing controls and access failures are reported.
- Drag the divider above Debug, or focus it and use the arrow keys, to resize. Click in the debug text and **Ctrl+A / Command+A** selects only that text.
- **Ctrl/Command + plus/minus** or **Ctrl/Command + scroll** zooms whichever pane you use, independently. **Ctrl/Command+0** resets that pane's font size. Zoom is limited to 8–32 px.
- **Ctrl+F / Command+F** opens CodeMirror's compact find/replace panel at the top right. Standard Lua built-ins such as `print`, strings, comments, numbers and keywords use the existing Lua highlighter with light/dark palettes.
- The sync indicator checks the native source fingerprint on each debug poll. **Designer changed — Reload** indicates an external edit; **Draft** indicates local edits and **Sync unavailable** means the last check failed. It never silently reloads or overwrites your draft.
- **Start** fires `reload`; **Stop** fires `script.stop`. Both operate on the source already in the controller, not your draft.

Both supported types use the named-component `code` control. Debug, status and runtime actions depend on the component exposing the corresponding controls; missing diagnostics are reported and unavailable actions are disabled.

Apply checks syntax and refuses to overwrite a source that has changed since loading. It writes only the native `code` control; it doesn't fire a separate script trigger. Verify the reload behavior and that source survives saving and reopening the design on your Designer version.

This spike is **emulation-only**, rejects non-loopback connections, and uses a session URL for API access. Don't share that URL. Each running instance needs its own listening port on the Windows PC; automatic port fallback handles clashes with other instances or applications. A single editor instance can select different supported scripts, so multiple instances are optional. The editor and completions run locally; no CDN, external API, or Qanvas code is used.

After an emulation restart, reopen the editor from the plugin to get the new session URL.

## Diagnostic build

This testing revision prints a `[debug probe]` block in the **Lua Editor plugin's own Debug Output** after selecting a controller. It reports control access errors, value types, string sizes, array keys and the selected reader without printing source, session tokens or target log contents. `[debug result]` summaries print only when the reader, sizes or availability change.

To collect a report, open the plugin's Debug Output, reopen the web editor and select the target controller. Let its existing script print a message, then wait a few seconds. Copy the `[debug probe]` block and `[debug result]` lines. Use **Reload** in the web editor to repeat the probe; this rereads source and may prompt before discarding a draft, but does not fire the script's start trigger.

## Build and test

```sh
npm ci
npm run build
npm test
```

The build packages the assets and open-source notices into `LuaEditor.qplug`. The Lua scenario uses the Q-SYS plugin skill's local mock at `~/.copilot/skills/qsys-plugin/scripts/qsys_mock.lua`.
