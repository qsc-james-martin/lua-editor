package.path = os.getenv("HOME") .. "/.copilot/skills/qsys-plugin/scripts/?.lua;" .. package.path
local Q = require("qsys_mock")
local json = require("rapidjson")
json.array = function() return {} end
local listener, listenFailure
local portFailures, attempts, listeners = {}, {}, {}
TcpSocketServer = { New = function()
  listener = { Listen = function(self, port)
    self.port = port
    attempts[#attempts + 1] = port
    if portFailures[port] == "throw" then error("Address already in use") end
    if listenFailure or portFailures[port] then return false end
  end, Close = function(self) self.closed = true end }
  listeners[#listeners + 1] = listener
  return listener
end }
local nonce = 0
Crypto.GetRandomBytes = function(n)
  nonce = nonce + 1
  return string.rep(string.char(nonce), n)
end
Crypto.Digest = function(_, data) return data end
local controller = Q.component("Test Controller", "device_controller_script", {
  { "code", "Text", "-- test" }, { "script.status", "Text", "OK" }, { "Key 1", "Boolean", false },
  { "reload", "Trigger" }, { "script.stop", "Trigger" }, { "log.clear", "Trigger" },
  { "log.history", "String" }, { "log.history.mixed", "String" }, { "log.history.hex", "String" }
})
local controlScript = Q.component("Control Script", "control_script_2", {
  { "code", "Text", "-- control script" }, { "script.status", "Text", "OK" },
  { "reload", "Trigger" }, { "script.stop", "Trigger" }, { "log.clear", "Trigger" }, { "log.history", "String" }
})
local gain = Q.component("Room Gain", "gain", { { "mute", "Boolean", false }, { "code", "Text", "not a script" } })
Q.components["Test Controller"].Properties = { { Name = "config", Value = json.encode({
  ControlSpecs = { { Name = "Key", Count = 3, ControlType = "Button" } }
}) } }
local discover = Component.GetComponents
function Component.GetComponents()
  local items = discover()
  for _, item in ipairs(items) do item.Properties = Q.components[item.Name].Properties or {} end
  return items
end
local props = Q.loadDesign("LuaEditor.qplug")
System.IsEmulating = false
Q.startRuntime(props)
Q.check(not listener and Controls.OpenEditor.Url == "", "does not start a listener on a Core")
System.IsEmulating = true
Q.startRuntime(props)
local host = "127.0.0.1:1725"
local origin = "http://" .. host
Q.check(listener and listener.port == 1725 and Controls.OpenEditor.Url:match("%?designer_web_view=.*#[%da-f]+$"),
  "emulation advertises a tokenized Designer URL")

local function request(path, payload, options)
  options = options or {}
  local sock = { PeerAddress = options.peer or "127.0.0.1", BufferLength = 0, result = "" }
  function sock:Read() return self.input end
  function sock:Write(data) self.result = self.result .. data end
  function sock:Disconnect() self.closed = true end
  listener.EventHandler(sock)
  if sock.closed then return nil, nil, sock end
  local body = payload and json.encode(payload) or ""
  local originHeader = options.omitOrigin and "" or ("Origin: " .. (options.origin or origin) .. "\r\n")
  local request = table.concat({
    (payload and "POST" or "GET") .. " " .. path .. " HTTP/1.1", "Host: " .. (options.host or host),
    "Authorization: Bearer " .. (options.token or LuaEditor.token),
    "Content-Type: application/json", "Content-Length: " .. #body,
    originHeader .. (options.extra or "")
  }, "\r\n") .. "\r\n" .. body
  local function deliver(chunk)
    sock.input, sock.BufferLength = chunk, #chunk
    sock.EventHandler(sock, TcpSocket.Events.Data)
  end
  if options.split then
    deliver(request:sub(1, #request - 2))
    assert(sock.result == "", "responded before receiving the body")
    deliver(request:sub(-2))
  else
    deliver(request)
  end
  if options.wait then Q.advance(options.wait) end
  local code = tonumber(sock.result:match("^HTTP/1.1 (%d+)"))
  local response = sock.result:match("\r\n\r\n(.*)") or ""
  assert(tonumber(sock.result:match("Content%-Length: (%d+)")) == #response, "invalid response length")
  sock.EventHandler(sock, TcpSocket.Events.Closed)
  return code, json.decode(response), sock
end

local code, data = request("/api/design")
local found = {}
for _, item in ipairs(data.components or {}) do found[item.name] = item end
Q.check(code == 200 and #data.components == 3 and found["Test Controller"].editable and found["Control Script"].editable and
  not found["Room Gain"].editable, "offers both supported script types while keeping other components read-only")
code, data = request("/api/script", { name = "Test Controller" }, { omitOrigin = true })
Q.check(code == 200 and data.source == "-- test" and data.controls[1].name == "Key" and
  data.controls[1].count == 3 and data.status == "OK", "loads the controller with a valid token and no Origin header")
Q.check(Controls.SelectedController.String == "Test Controller", "stores the selection in the hidden internal text control")
dofile("LuaEditor.qplug")
code, data = request("/api/design")
Q.check(code == 200 and data.selected == "Test Controller",
  "restores selection after restarting the runtime with retained control values")
request("/api/script", { name = "Missing Controller" })
Q.check(Controls.SelectedController.String == "Test Controller", "a failed selection does not erase the saved controller")
request("/api/script", { name = "" }, { token = "invalid" })
Q.check(Controls.SelectedController.String == "Test Controller", "clearing selection requires authentication")
Q.check(request("/api/script", { name = "" }) == 200 and Controls.SelectedController.String == "",
  "explicit deselection clears the remembered controller")
request("/api/script", { name = "Test Controller" })
code, data = request("/api/controls", { name = "Room Gain" })
Q.check(code == 200 and data.controls[1].name == "mute", "lists controls on a named component")

code, data = request("/api/script", { name = "Control Script" })
Q.check(code == 200 and data.source == "-- control script" and not data.note and
  Controls.SelectedController.String == "Control Script",
  "loads and remembers a Control Script without requiring Text Controller config")
local controlDraft = { name = "Control Script", base = "-- control script", source = "print('control script')" }
Q.check(request("/api/apply", controlDraft) == 200 and controlScript.code.String == controlDraft.source,
  "applies and verifies a Control Script draft")
Q.check(request("/api/apply", controlDraft) == 409, "Control Scripts retain stale-base overwrite protection")
controlScript["log.history"].Strings = { "latest output", "first output" }
code, data = request("/api/debug", { name = "Control Script" })
Q.check(code == 200 and data.status == "OK" and data.logs[1] == "first output" and data.logs[2] == "latest output" and
  data.revision == LuaEditor.SourceRevision(controlDraft.source), "reads Control Script diagnostics and source revisions")
for _, action in ipairs({ "start", "stop", "clear" }) do
  local trigger = ({ start = "reload", stop = "script.stop", clear = "log.clear" })[action]
  Q.check(request("/api/action", { name = "Control Script", action = action }) == 200 and
    Q.writes[#Q.writes] == "Control Script " .. trigger .. ".Trigger", "supports Control Script " .. action)
end

controlScript["reload"], controlScript["script.stop"], controlScript["log.clear"], controlScript["log.history"] = nil, nil, nil, nil
code, data = request("/api/debug", { name = "Control Script" })
Q.check(code == 200 and data.note and not data.canStart and not data.canStop and not data.canClear,
  "reports missing Control Script history and disables unavailable actions")
request("/api/script", { name = "Test Controller" })

local name = "Test Controller"
controller["log.history"].Strings = { "Waiting for input", "Started" }
code, data = request("/api/debug", { name = name })
Q.check(code == 200 and data.status == "OK" and data.canStart and data.canStop and data.canClear and
  data.logs[1] == "Started" and data.logs[2] == "Waiting for input",
  "returns native newest-first history in chronological order")
local prints = #Q.prints
request("/api/debug", { name = name })
Q.check(#Q.prints == prints, "unchanged debug polls do not repeat the probe or summary")
local diagnosticText = table.concat(Q.prints, "\n")
Q.check(diagnosticText:find("[debug probe] log.history.Strings -> table length=2 entries=2", 1, true) and
  diagnosticText:find("reader=.Strings lines=2 nonblank=2", 1, true) and
  not diagnosticText:find("Waiting for input", 1, true) and
  not diagnosticText:find("-- test", 1, true) and not diagnosticText:find(LuaEditor.token, 1, true),
  "diagnostics identify data shape and reader without logging source, tokens or history contents")
local padded = {}
for i = 1, 128 do padded[i] = "" end
padded[1], padded[2], padded[64] = "first message", "second message", " \t"
controller["log.history"].Strings = padded
code, data = request("/api/debug", { name = name })
Q.check(code == 200 and #data.logs == 2 and data.logs[1] == "second message" and data.logs[2] == "first message",
  "removes unused trailing history slots without scrolling past real output")
padded[1], padded[2], padded[127], padded[128] = "", "", "same message", "same message"
code, data = request("/api/debug", { name = name })
Q.check(code == 200 and #data.logs == 2 and data.logs[1] == "same message" and data.logs[2] == "same message",
  "keeps late history entries and legitimate duplicates in returned order")
padded[127], padded[128] = "", ""
code, data = request("/api/debug", { name = name })
Q.check(code == 200 and type(data.logs) == "table" and #data.logs == 0,
  "returns an empty log list for a cleared history")
controller["log.history"].Strings, controller["log.history"].String = nil, "first\nsecond"
code, data = request("/api/debug", { name = name })
Q.check(code == 200 and data.logs[1] == "first\nsecond", "reads a scalar log history string")
local history = controller["log.history"]
controller["log.history"] = setmetatable({}, { __index = function(_, key)
  if key == "String" then return "private diagnostic sample" end
  error("probe fixture denied " .. tostring(key))
end })
request("/api/script", { name = name })
code, data = request("/api/debug", { name = name })
diagnosticText = table.concat(Q.prints, "\n")
Q.check(code == 200 and data.logs[1] == "private diagnostic sample" and
  diagnosticText:find("[debug probe] log.history.Strings ERROR:", 1, true) and
  diagnosticText:find("probe fixture denied Strings", 1, true) and
  diagnosticText:find("reader=.String", 1, true) and
  not diagnosticText:find("private diagnostic sample", 1, true),
  "reloading repeats the read-only probe and surfaces property access errors with a scalar fallback")
controller["log.history"] = history
controller["log.history.mixed"].Strings = { "Tick" .. utf8.char(0x2420) .. "2", "Tick" .. utf8.char(0x2420) .. "1" }
controller["log.history.hex"].Strings = { "54 69 63 6b 20 32", "54 69 63 6b 20 31" }
code, data = request("/api/debug", { name = name, mode = "mixed" })
Q.check(code == 200 and data.logs[2] == "Tick" .. utf8.char(0x2420) .. "2",
  "uses the native mixed history without converting or losing visible characters")
code, data = request("/api/debug", { name = name, mode = "hex" })
Q.check(code == 200 and data.logs[2] == "54 69 63 6b 20 32", "uses native hex history")
Q.check(request("/api/debug", { name = name, mode = "unknown" }) == 400, "rejects an invalid debug display mode")
local mixed = controller["log.history.mixed"]
controller["log.history.mixed"] = nil
code, data = request("/api/debug", { name = name, mode = "mixed" })
Q.check(code == 200 and data.note and not data.logs, "reports an unavailable log mode without pretending text is mixed output")
controller["log.history.mixed"] = mixed
local huge = {}
for i = 1, 128 do huge[i] = string.format("entry %03d ", 129 - i) .. string.rep("x", 1000) end
controller["log.history"].Strings = huge
code, data = request("/api/debug", { name = name })
Q.check(code == 200 and #table.concat(data.logs, "\n") <= 65536 and #data.logs < 128 and data.note and
  data.logs[#data.logs]:match("^entry 128") and not table.concat(data.logs):find("entry 001"),
  "caps each snapshot at 64 KiB, discards oldest records and keeps the newest in order")
controller["log.history"].Strings = { string.rep(utf8.char(0x20ac), 30000) }
code, data = request("/api/debug", { name = name })
Q.check(code == 200 and data.note and #data.logs[1] <= 65536 and utf8.len(data.logs[1]) ~= nil,
  "bounds an oversized individual message without splitting UTF-8")
controller["log.history"].Strings = { "Waiting for input", "Started" }
code, data = request("/api/script", { name = name })
local revision = data.revision
controller.code.String = "-- changed outside the editor"
code, data = request("/api/debug", { name = name })
Q.check(code == 200 and data.revision ~= revision, "debug polling detects an external source change")
controller.code.String = "-- test"
code, data = request("/api/debug", { name = name })
Q.check(code == 200 and data.revision == revision, "a reverted external change returns to the original source revision")
Q.check(request("/api/action", { name = name, action = "clear" }, { token = "invalid" }) == 403,
  "debug clear requires authentication")
Q.check(request("/api/action", { name = "Room Gain", action = "clear" }) == 403,
  "debug clear cannot target another component type")
Q.check(request("/api/action", { name = name, action = "clear" }) == 200 and Q.writes[#Q.writes] == name .. " log.clear.Trigger",
  "clear triggers the native Text Controller history clear")
local clear = controller["log.clear"]
controller["log.clear"] = nil
Q.check(request("/api/action", { name = name, action = "clear" }) == 503, "an unavailable clear trigger is reported")
controller["log.clear"] = clear
Q.check(request("/api/action", { name = name, action = "start" }) == 200 and Q.writes[#Q.writes] == name .. " reload.Trigger",
  "starts via reload")
Q.check(request("/api/action", { name = name, action = "stop" }) == 200 and Q.writes[#Q.writes] == name .. " script.stop.Trigger",
  "stops via script.stop")
local writes = #Q.writes
Q.check(request("/api/action", { name = name, action = "log.clear" }) == 400 and
  request("/api/action", { name = "Room Gain", action = "start" }) == 403 and
  request("/api/action", { name = name, action = "stop" }, { token = "invalid" }) == 403 and #Q.writes == writes,
  "only allows authenticated start and stop on supported script components")
controller["log.history"], controller["reload"] = nil, nil
code, data = request("/api/debug", { name = name })
Q.check(code == 200 and data.note and not data.canStart and data.canStop, "reports unavailable diagnostics and triggers")
Q.check(request("/api/action", { name = name, action = "start" }) == 503, "rejects an unavailable trigger")

local payload = { name = "Test Controller", base = "-- test", source = "print('hello')" }
local _, _, refused = request("/api/apply", payload, { peer = "192.0.2.10" })
Q.check(refused.closed and refused.result == "", "rejects non-loopback peers before processing requests")
Q.check(request("/api/apply", payload, { token = "invalid" }) == 403, "rejects missing session authority")
Q.check(request("/api/apply", payload, { omitOrigin = true, token = "invalid" }) == 403,
  "omitting Origin does not bypass session authorization")
Q.check(request("/api/apply", payload, { origin = "https://example.invalid" }) == 403, "rejects foreign origins")
Q.check(request("/api/apply", payload, { origin = "null" }) == 403, "rejects an explicit opaque origin")
Q.check(request("/api/apply", payload, { host = "example.invalid" }) == 403, "rejects unexpected Host")
Q.check(request("/api/apply", payload, { extra = "Content-Length: 0\r\n" }) == 400, "rejects duplicate framing")
Q.check(request("/api/apply", { name = "Room Gain", base = gain.code.String, source = payload.source }) == 403,
  "never writes source on unrelated components")
Q.check(request("/api/apply", { name = payload.name, base = payload.base, source = "local =" }) == 422
  and controller.code.String == payload.base, "rejects invalid syntax without changing the native source")
Q.check(request("/api/apply", payload, { split = true, omitOrigin = true }) == 200 and controller.code.String == payload.source,
  "applies and verifies an authenticated draft across socket fragments without Origin")
code, data = request("/api/debug", { name = name })
Q.check(data.revision == LuaEditor.SourceRevision(payload.source), "a verified apply is reflected in the next sync check")
Q.check(request("/api/apply", payload) == 409, "refuses to overwrite an out-of-date base")
local value = controller.code.String
controller.code = setmetatable({}, {
  __index = function(_, key) if key == "String" then return value end end,
  __newindex = function(_, _, nextValue) Timer.CallAfter(function() value = nextValue end, 0.09) end
})
local delayed = { name = payload.name, base = value, source = "-- delayed readback" }
Q.check(request("/api/apply", delayed, { wait = 0.15 }) == 200 and value == delayed.source,
  "allows the native control value time to settle before verifying the write")
Q.check(LuaEditor.count == 0, "releases clients after response")
local oldListener, oldToken = listener, LuaEditor.token
local idle = { PeerAddress = "127.0.0.1", BufferLength = 0, Disconnect = function(self) self.closed = true end }
listener.EventHandler(idle)
local previousAttempts = #attempts
portFailures[1725], portFailures[1726] = "false", "throw"
Q.set(Controls.PreferredPort, "String", "1725")
Q.check(oldListener.closed and idle.closed and LuaEditor.count == 0 and Controls.OpenEditor.IsDisabled,
  "runtime port changes close the old listener and clients before searching")
Q.advance(0.11)
Q.check(#attempts == previousAttempts + 3 and attempts[#attempts - 2] == 1725 and attempts[#attempts - 1] == 1726 and
  attempts[#attempts] == 1727 and listeners[#listeners - 2].closed and listeners[#listeners - 1].closed,
  "tries consecutive ports after both false-return and thrown bind failures, closing failed listeners")
Q.check(Controls.ListeningPort.String == "1727" and Controls.PreferredPort.String == "1725" and
  Controls.OpenEditor.Url:find("127.0.0.1:1727/", 1, true) and not Controls.OpenEditor.IsDisabled and
  LuaEditor.host == "127.0.0.1:1727" and LuaEditor.token ~= oldToken and Controls.SelectedController.String == name,
  "advertises only the chosen port, rotates session authority and keeps the preferred port and target")
host, origin = LuaEditor.host, LuaEditor.origin
Q.check(request("/api/design") == 200 and request("/api/design", nil, { host = "127.0.0.1:1725" }) == 403,
  "HTTP authority checks use the actual listening port after fallback")
Q.check(request("/api/design", nil, { token = oldToken }) == 403, "a restarted editor rejects the previous session token")

local activeListener, activeUrl = listener, Controls.OpenEditor.Url
previousAttempts = #attempts
local invalidPortsWork = true
for _, bad in ipairs({ "", "abc", "1023", "65536", "1725.5" }) do
  Q.set(Controls.PreferredPort, "String", bad)
  invalidPortsWork = invalidPortsWork and #attempts == previousAttempts and listener == activeListener and
    not activeListener.closed and Controls.OpenEditor.Url == activeUrl and Controls.ListeningPort.String == "1727" and
    Controls.Status.String:match("^Compromised") ~= nil
end
Q.check(invalidPortsWork, "invalid port edits report an error without interrupting an active server")

listenFailure = true
previousAttempts = #attempts
Q.set(Controls.PreferredPort, "String", "1725")
Q.advance(2)
Q.check(#attempts == previousAttempts + 32 and attempts[#attempts] == 1756 and
  Controls.OpenEditor.IsDisabled and Controls.OpenEditor.Url == "" and Controls.ListeningPort.String == "" and
  Controls.Status.String == "Fault - No available port 1725-1756" and not LuaEditor.portTimer:IsRunning(),
  "stops after exactly 32 unsuccessful attempts with no launch URL or misleading active port")
previousAttempts = #attempts
Q.set(Controls.PreferredPort, "String", "65534")
Q.advance(0.11)
Q.check(#attempts == previousAttempts + 2 and attempts[#attempts] == 65535 and
  Controls.Status.String == "Fault - No available port 65534-65535",
  "stops at 65535 rather than wrapping around or probing invalid ports")

listenFailure = false
previousAttempts = #attempts
portFailures[2000] = "false"
Q.set(Controls.PreferredPort, "String", "2000")
Q.set(Controls.PreferredPort, "String", "3000")
Q.advance(2)
Q.check(#attempts == previousAttempts + 2 and Controls.ListeningPort.String == "3000" and not LuaEditor.portTimer:IsRunning(),
  "changing the preferred port cancels the previous search without stray later retries")
oldListener, oldToken = listener, LuaEditor.token
Controls.RestartEditor:Trigger()
Q.check(oldListener.closed and Controls.ListeningPort.String == "3000" and LuaEditor.token ~= oldToken,
  "Restart retries the same preferred port with a fresh session")
Q.set(Controls.PreferredPort, "String", "3100")
dofile("LuaEditor.qplug")
Q.check(Controls.PreferredPort.String == "3100" and Controls.ListeningPort.String == "3100",
  "runtime initialization retains a saved preferred-port control value")
Q.done()
