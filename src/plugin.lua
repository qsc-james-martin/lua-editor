PluginInfo = {
  Name = "Developer Tools~Lua Editor",
  Version = "0.1.9",
  Id = "229f03f4-4195-48de-96f1-4396949b387c",
  Author = "James Martin",
  Description = "Web editor for native Text Controllers and Control Scripts in emulation."
}

function GetPrettyName()
  return "Lua Editor v" .. PluginInfo.Version
end

function GetProperties()
  return {}
end

function GetControls()
  return {
    { Name = "OpenEditor", ControlType = "Button", ButtonType = "Trigger", Count = 1, UserPin = false },
    { Name = "Status", ControlType = "Indicator", IndicatorType = "Status", Count = 1, UserPin = false },
    { Name = "PreferredPort", ControlType = "Text", Count = 1, UserPin = false },
    { Name = "ListeningPort", ControlType = "Text", Count = 1, UserPin = false },
    { Name = "RestartEditor", ControlType = "Button", ButtonType = "Trigger", Count = 1, UserPin = false },
    { Name = "SelectedController", ControlType = "Text", Count = 1, UserPin = false }
  }
end

function GetControlLayout()
  return {
    OpenEditor = { Style = "Button", ButtonStyle = "URLButton", Legend = "Open in Designer",
      Position = { 4, 4 }, Size = { 120, 16 }, FontSize = 9 },
    Status = { Style = "Status", Position = { 128, 4 }, Size = { 204, 16 }, FontSize = 11 },
    PreferredPort = { Style = "Text", Position = { 84, 24 }, Size = { 54, 16 }, FontSize = 11 },
    ListeningPort = { Style = "Text", Position = { 196, 24 }, Size = { 54, 16 }, FontSize = 11, IsReadOnly = true },
    RestartEditor = { Style = "Button", Legend = "Restart", Position = { 256, 24 }, Size = { 76, 16 }, FontSize = 9 }
  }, {
    { Type = "Label", Text = "Preferred port", Position = { 4, 24 }, Size = { 78, 16 }, FontSize = 11 },
    { Type = "Label", Text = "Listening", Position = { 146, 24 }, Size = { 48, 16 }, FontSize = 11 }
  }
end

if Controls then
  LuaEditor = {
    clients = {}, pending = {}, count = 0, maxClients = 16,
    maxHeaders = 8192, maxBody = 1024 * 1024, maxSource = 64 * 1024,
    reasons = {
      [200] = "OK", [400] = "Bad Request", [403] = "Forbidden", [404] = "Not Found",
      [405] = "Method Not Allowed", [409] = "Conflict", [413] = "Content Too Large",
      [415] = "Unsupported Media Type", [422] = "Unprocessable Content",
      [500] = "Internal Server Error", [503] = "Service Unavailable"
    },
    internal = {
      code = true, Disable = true, reload = true, magic_number = true, ["magic.number"] = true,
      script_status = true, script_error_count = true, script_memory = true, script_info = true,
      script_load = true, script_start = true, script_stop = true, script_blockly_code = true,
      log_clear = true, log_history = true, log_history_hex = true, log_history_mixed = true,
      ["script.status"] = true, ["script.start"] = true, ["script.stop"] = true,
      ["script.error.count"] = true, ["script.info"] = true, ["script.load"] = true, ["script.memory"] = true,
      ["log.history"] = true, ["log.history.hex"] = true, ["log.history.mixed"] = true,
      ["script.blockly.code"] = true, ["log.clear"] = true, ["log.entry"] = true,
      ["log.entry.hex"] = true, ["log.entry.mixed"] = true
    }
  }

  function LuaEditor.Log(message)
    print("Lua Editor: " .. message)
  end

  function LuaEditor.SourceRevision(source)
    return (Crypto.Digest("sha256", source):gsub(".", function(char)
      return string.format("%02x", char:byte())
    end))
  end

  function LuaEditor.Close(sock)
    local client = LuaEditor.clients[sock]
    if not client then return end
    LuaEditor.clients[sock] = nil
    LuaEditor.count = LuaEditor.count - 1
    client.timer:Stop()
    sock.EventHandler = function() end
    local ok = pcall(sock.Disconnect, sock)
    if not ok then LuaEditor.Log("Socket disconnect failed") end
  end

  function LuaEditor.Send(sock, status, kind, body)
    local client = LuaEditor.clients[sock]
    client.done = true
    client.buffer = ""
    client.timer:Stop()
    local headers = table.concat({
      "HTTP/1.1 " .. status .. " " .. LuaEditor.reasons[status], "Content-Type: " .. kind,
      "Content-Length: " .. #body, "Connection: close", "Cache-Control: no-store",
      "Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
      "Referrer-Policy: no-referrer", "X-Content-Type-Options: nosniff", "", ""
    }, "\r\n")
    local ok = pcall(function()
      sock:Write(headers)
      for start = 1, #body, 16384 do
        sock:Write(body:sub(start, start + 16383))
      end
    end)
    if not ok then
      LuaEditor.Log("Socket response write failed")
      return LuaEditor.Close(sock)
    end
    if LuaEditor.clients[sock] then client.timer:Start(0.5) end
  end

  function LuaEditor.Json(sock, status, payload)
    local ok, body = pcall(LuaEditor.json.encode, payload)
    if not ok or type(body) ~= "string" then
      LuaEditor.Log("JSON response encoding failed")
      return LuaEditor.Send(sock, 500, "application/json", '{"error":"Response encoding failed"}')
    end
    LuaEditor.Send(sock, status, "application/json", body)
  end

  function LuaEditor.Fail(sock, status, message)
    if status >= 500 then LuaEditor.Log(message) end
    LuaEditor.Json(sock, status, { error = message })
  end

  function LuaEditor.IsScriptType(kind)
    kind = kind:lower()
    return kind == "device_controller_script" or kind == "control_script_2"
  end

  function LuaEditor.Discover()
    local items = Component.GetComponents()
    if type(items) ~= "table" then error("Component discovery returned no list") end
    local result, byName = {}, {}
    for _, item in ipairs(items) do
      if type(item.Name) == "string" and type(item.Type) == "string" then
        local record = {
          name = item.Name, type = item.Type, editable = LuaEditor.IsScriptType(item.Type)
        }
        result[#result + 1], byName[item.Name] = record, item
      end
    end
    table.sort(result, function(a, b) return a.name:lower() < b.name:lower() end)
    LuaEditor.items, LuaEditor.byName = result, byName
    return { components = result, selected = Controls.SelectedController.String }
  end

  function LuaEditor.CustomControls(item)
    for key, property in pairs(item.Properties or {}) do
      local raw
      if type(property) == "table" and property.Name == "config" then raw = property.Value
      elseif key == "config" then raw = type(property) == "table" and property.Value or property end
      if type(raw) == "string" then
        local ok, config = pcall(LuaEditor.json.decode, raw)
        if not ok or type(config) ~= "table" or type(config.ControlSpecs) ~= "table" then
          return nil, "Text Controller config is not readable; array names are unverified."
        end
        local result = {}
        for _, spec in ipairs(config.ControlSpecs) do
          if type(spec.Name) == "string" and spec.Name ~= "" then
            result[#result + 1] = { name = spec.Name, type = spec.ControlType, count = tonumber(spec.Count) or 1 }
          end
        end
        return result
      end
    end
    return nil, "Text Controller config is not exposed; array names are unverified."
  end

  function LuaEditor.ListControls(item, own)
    local note
    if own and item.Type:lower() == "device_controller_script" then
      local result
      result, note = LuaEditor.CustomControls(item)
      if result then return { controls = result } end
    end
    local ok, list = pcall(Component.GetControls, item.Name)
    if not ok or type(list) ~= "table" then
      return { controls = {}, note = "Control discovery failed for " .. item.Name .. "." }
    end
    local result = {}
    for _, control in ipairs(list) do
      if type(control.Name) == "string" and not LuaEditor.internal[control.Name] then
        result[#result + 1] = { name = control.Name, type = control.Type }
      end
    end
    return { controls = result, note = note }
  end

  function LuaEditor.ScriptStatus(component)
    local control = LuaEditor.ScriptControl(component, "script.status")
    local ok, value = pcall(function() if control then return control.String end end)
    if ok and type(value) == "string" and value ~= "" then return value end
  end

  function LuaEditor.ScriptControl(component, name)
    local ok, control = pcall(function() return component[name] end)
    if ok then return control end
  end

  function LuaEditor.DescribeDebugValue(value)
    if type(value) == "string" then
      return "string bytes=" .. #value .. " blank=" .. tostring(value:match("^%s*$") ~= nil)
    end
    if type(value) == "table" then
      local keys, count = {}, 0
      for key, entry in pairs(value) do
        count = count + 1
        if #keys < 8 then
          local label = type(key) == "number" and tostring(key) or "<" .. type(key) .. " key>"
          keys[#keys + 1] = label .. ":" .. type(entry)
        end
      end
      return "table length=" .. #value .. " entries=" .. count .. " keys={" .. table.concat(keys, ",") .. "}"
    end
    return type(value)
  end

  function LuaEditor.ProbeDebugRead(label, read)
    local ok, value = pcall(read)
    if ok then
      LuaEditor.Log("[debug probe] " .. label .. " -> " .. LuaEditor.DescribeDebugValue(value))
      return value
    end
    LuaEditor.Log("[debug probe] " .. label .. " ERROR: " .. tostring(value):sub(1, 400))
  end

  function LuaEditor.ProbeDebug(component)
    LuaEditor.Log("[debug probe] BEGIN version=" .. PluginInfo.Version .. " target=" .. tostring(LuaEditor.targetName))
    for _, name in ipairs({ "script.status", "script.error.count", "log.history", "log.history.hex", "log.history.mixed" }) do
      local control = LuaEditor.ProbeDebugRead(name, function() return component[name] end)
      if control ~= nil then
        LuaEditor.ProbeDebugRead(name .. ".String", function() return control.String end)
        LuaEditor.ProbeDebugRead(name .. ".Strings", function() return control.Strings end)
        if name == "log.history" then
          for _, index in ipairs({ 0, 1, 2, 128 }) do
            LuaEditor.ProbeDebugRead(name .. "[" .. index .. "]", function() return control[index] end)
            LuaEditor.ProbeDebugRead(name .. "[" .. index .. "].String", function() return control[index].String end)
          end
        end
      end
    end
    local ok, list = pcall(Component.GetControls, LuaEditor.targetName)
    if not ok or type(list) ~= "table" then
      LuaEditor.Log("[debug probe] Component.GetControls failed: " .. tostring(list):sub(1, 400))
    else
      LuaEditor.Log("[debug probe] Component.GetControls returned " .. #list .. " descriptors")
      for _, descriptor in ipairs(list) do
        local name = descriptor.Name
        if type(name) == "string" and (name:match("^log%.") or name:match("^script%.") or name == "reload") then
          LuaEditor.Log("[debug probe] descriptor name=" .. name .. " type=" .. tostring(descriptor.Type) ..
            " direction=" .. tostring(descriptor.Direction))
        end
      end
    end
    LuaEditor.Log("[debug probe] END (values omitted; only types and sizes logged)")
  end

  function LuaEditor.DebugOutput(component, mode)
    local control = LuaEditor.ScriptControl(component, "log.history" .. (({ mixed = ".mixed", hex = ".hex" })[mode] or ""))
    if not control then return nil, "Debug history is not exposed through named-component access.", "missing control" end
    local ok, values = pcall(function() return control.Strings end)
    local lines, size, limited = LuaEditor.json.array(), 0, false
    local function append(value)
      if type(value) ~= "string" then return false end
      if not value:find("%S") then return true end
      local available = 65536 - size - 1
      if #value > available then
        limited = true
        if #lines > 0 then return false end
        local ending = math.max(0, available - 3)
        -- Do not split a UTF-8 code point at the display boundary.
        while ending > 0 and value:byte(ending + 1) and value:byte(ending + 1) >= 128 and value:byte(ending + 1) < 192 do
          ending = ending - 1
        end
        value = value:sub(1, ending) .. "..."
      end
      size = size + #value + 1
      lines[#lines + 1] = value
      return true
    end
    local function result(reader)
      local chronological = LuaEditor.json.array()
      for i = #lines, 1, -1 do chronological[#chronological + 1] = lines[i] end
      return chronological, limited and "Display limited to the newest 64 KiB of history." or nil, reader
    end
    if ok and type(values) == "table" then
      for i = 1, math.min(#values, 128) do
        if not append(values[i]) then break end
      end
      return result(".Strings")
    end
    for i = 1, 128 do
      local read, line = pcall(function()
        local entry = control[i]
        if entry then return entry.String end
      end)
      if not read or not append(line) then break end
    end
    if #lines > 0 then return result("[index].String") end
    ok, values = pcall(function() return control.String end)
    if ok and type(values) == "string" then
      append(values)
      return result(".String")
    end
    return nil, "The debug history control exists but its contents are not readable.", "unreadable"
  end

  function LuaEditor.Diagnostics(component, mode, source)
    if LuaEditor.probeTarget ~= LuaEditor.targetName then
      LuaEditor.probeTarget = LuaEditor.targetName
      LuaEditor.ProbeDebug(component)
    end
    local lines, note, reader = LuaEditor.DebugOutput(component, mode)
    local result = {
      status = LuaEditor.ScriptStatus(component), logs = lines, note = note,
      revision = LuaEditor.SourceRevision(source),
      canStart = LuaEditor.ScriptControl(component, "reload") ~= nil,
      canStop = LuaEditor.ScriptControl(component, "script.stop") ~= nil,
      canClear = LuaEditor.ScriptControl(component, "log.clear") ~= nil
    }
    local bytes, nonblank = 0, 0
    for _, line in ipairs(lines or {}) do
      bytes = bytes + #line
      if line:find("%S") then nonblank = nonblank + 1 end
    end
    local summary = "target=" .. tostring(LuaEditor.targetName) .. " mode=" .. mode .. " reader=" .. reader ..
      " lines=" .. #(lines or {}) .. " nonblank=" .. nonblank .. " bytes=" .. bytes ..
      " status=" .. LuaEditor.DescribeDebugValue(result.status) ..
      " start=" .. tostring(result.canStart) .. " stop=" .. tostring(result.canStop) ..
      " note=" .. tostring(note)
    if LuaEditor.lastDebugSummary ~= summary then
      LuaEditor.lastDebugSummary = summary
      LuaEditor.Log("[debug result] " .. summary)
    end
    return result
  end

  function LuaEditor.VerifyWrite(sock, name, code, source, checked, attempts)
    local ok, actual = pcall(function() return code.String end)
    if ok and actual ~= source and attempts > 0 then
      Timer.CallAfter(function() LuaEditor.VerifyWrite(sock, name, code, source, checked, attempts - 1) end, 0.05)
      return
    end
    LuaEditor.pending[name] = nil
    if not LuaEditor.clients[sock] or LuaEditor.clients[sock].done then return end
    if not ok or actual ~= source then
      return LuaEditor.Fail(sock, 503, "Write could not be verified. Check the native editor before retrying.")
    end
    LuaEditor.Log("Applied source to " .. name)
    LuaEditor.Json(sock, 200, { checked = checked, revision = LuaEditor.SourceRevision(actual) })
  end

  function LuaEditor.Api(sock, path, payload)
    if path == "/api/design" then
      return LuaEditor.Json(sock, 200, LuaEditor.Discover())
    end
    if path == "/api/script" and payload.name == "" then
      Controls.SelectedController.String = ""
      return LuaEditor.Json(sock, 200, { selected = "" })
    end
    if not LuaEditor.byName then LuaEditor.Discover() end
    local item = type(payload.name) == "string" and LuaEditor.byName[payload.name]
    if not item then return LuaEditor.Fail(sock, 404, "Component not found. Check its Code Name and Script Access.") end
    if path == "/api/controls" then
      local result = LuaEditor.ListControls(item, false)
      if result.note then return LuaEditor.Fail(sock, 503, result.note) end
      return LuaEditor.Json(sock, 200, result)
    end
    if not LuaEditor.IsScriptType(item.Type) then
      return LuaEditor.Fail(sock, 403, "Select a native Text Controller or Control Script.")
    end
    local component = LuaEditor.target
    if not component or LuaEditor.targetName ~= item.Name then
      LuaEditor.target = Component.New(item.Name)
      LuaEditor.targetName = item.Name
      component = LuaEditor.target
    end
    local code = component and component["code"]
    if not code then return LuaEditor.Fail(sock, 404, "The code control is unavailable. Check Script Access.") end
    if path == "/api/status" then
      return LuaEditor.Json(sock, 200, { status = LuaEditor.ScriptStatus(component) })
    end
    if path == "/api/debug" then
      local mode = payload.mode or "text"
      if mode ~= "text" and mode ~= "mixed" and mode ~= "hex" then
        return LuaEditor.Fail(sock, 400, "Debug mode must be text, mixed or hex.")
      end
      local source = code.String
      if type(source) ~= "string" then return LuaEditor.Fail(sock, 503, "Could not read the code control.") end
      return LuaEditor.Json(sock, 200, LuaEditor.Diagnostics(component, mode, source))
    end
    if path == "/api/action" then
      local action = payload.action
      if action ~= "start" and action ~= "stop" and action ~= "clear" then
        return LuaEditor.Fail(sock, 400, "Action must be start, stop or clear.")
      end
      if LuaEditor.pending[item.Name] then return LuaEditor.Fail(sock, 409, "Wait for Apply to finish.") end
      local control = LuaEditor.ScriptControl(component, ({ start = "reload", stop = "script.stop", clear = "log.clear" })[action])
      if not control then return LuaEditor.Fail(sock, 503, "The script " .. action .. " control is unavailable.") end
      control:Trigger()
      LuaEditor.Log("Requested " .. action .. " for " .. item.Name)
      return LuaEditor.Json(sock, 200, { requested = action })
    end
    local source = code.String
    if type(source) ~= "string" then return LuaEditor.Fail(sock, 503, "Could not read the code control.") end
    if path == "/api/script" then
      LuaEditor.probeTarget, LuaEditor.lastDebugSummary = nil, nil
      LuaEditor.Log("[debug probe] Controller selected; waiting for browser debug poll")
      local result = LuaEditor.ListControls(item, true)
      result.source, result.status = source, LuaEditor.ScriptStatus(component)
      result.revision = LuaEditor.SourceRevision(source)
      Controls.SelectedController.String = item.Name
      return LuaEditor.Json(sock, 200, result)
    end
    if type(payload.source) ~= "string" or type(payload.base) ~= "string" then
      return LuaEditor.Fail(sock, 400, "Source and base must be strings.")
    end
    if #payload.source > LuaEditor.maxSource then
      return LuaEditor.Fail(sock, 413, "Source exceeds the 64 KiB spike limit.")
    end
    if LuaEditor.pending[item.Name] then
      return LuaEditor.Fail(sock, 409, "Another draft is being applied. Reload before retrying.")
    end
    if source ~= payload.base then
      return LuaEditor.Fail(sock, 409, "Source changed in Designer. Keep a copy of your draft before reloading.")
    end
    local checked = type(load) == "function"
    if checked then
      local chunk, why = load(payload.source, "@Script", "t")
      if not chunk then return LuaEditor.Fail(sock, 422, why) end
    end
    if payload.source == source then
      return LuaEditor.Json(sock, 200, { checked = checked, revision = LuaEditor.SourceRevision(source) })
    end
    LuaEditor.pending[item.Name] = true
    local ok, why = pcall(function() code.String = payload.source end)
    if not ok then
      LuaEditor.pending[item.Name] = nil
      LuaEditor.Log(tostring(why))
      return LuaEditor.Fail(sock, 503, "Write failed. Check the native editor before retrying.")
    end
    LuaEditor.VerifyWrite(sock, item.Name, code, payload.source, checked, 4)
  end

  function LuaEditor.ParseHead(head)
    local request, rest = head:match("^([^\r\n]+)\r\n(.*)$")
    if not request then return end
    local method, target = request:match("^([A-Z]+) (/[^ %c]*) HTTP/1%.[01]$")
    if not method then return end
    local headers = {}
    for line in (rest .. "\r\n"):gmatch("(.-)\r\n") do
      local key, value = line:match("^([%w%-]+):[ \t]*([^\r\n]-)[ \t]*$")
      if not key then return end
      key = key:lower()
      if headers[key] or value:find("[%z\1-\8\11\12\14-\31\127]") then return end
      headers[key] = value
    end
    return method, target:match("^[^?]+"), headers
  end

  function LuaEditor.Pump(sock, client)
    local state = client.request
    if not state then
      local ending = client.buffer:find("\r\n\r\n", 1, true)
      if not ending and #client.buffer <= LuaEditor.maxHeaders then return end
      if not ending or ending > LuaEditor.maxHeaders then
        return LuaEditor.Fail(sock, 413, "Request headers are too large.")
      end
      local method, path, headers = LuaEditor.ParseHead(client.buffer:sub(1, ending - 1))
      if not headers or headers["transfer-encoding"] or
        (headers["content-length"] and not headers["content-length"]:match("^%d+$")) then
        return LuaEditor.Fail(sock, 400, "Invalid request framing.")
      end
      local length = tonumber(headers["content-length"] or "0")
      if length > LuaEditor.maxBody then return LuaEditor.Fail(sock, 413, "Request body is too large.") end
      if headers.host ~= LuaEditor.host or (headers.origin and headers.origin ~= LuaEditor.origin) then
        return LuaEditor.Fail(sock, 403, "Open this editor from the Lua Editor plugin.")
      end
      state = { method = method, path = path, headers = headers, length = length }
      client.request, client.buffer = state, client.buffer:sub(ending + 4)
    end
    if #client.buffer < state.length then return end
    if #client.buffer > state.length then return LuaEditor.Fail(sock, 400, "Unexpected bytes after request body.") end
    local asset = LuaEditor.assets[state.path]
    if asset and state.method == "GET" and state.length == 0 then
      return LuaEditor.Send(sock, 200, asset[1], asset[2])
    end
    local verb = LuaEditor.routes[state.path]
    if not verb then return LuaEditor.Fail(sock, 404, "Route not found.") end
    if state.method ~= verb then return LuaEditor.Fail(sock, 405, "Method not allowed.") end
    -- Designer can omit Origin; the header check above still rejects explicit foreign origins.
    if state.headers.authorization ~= "Bearer " .. LuaEditor.token then
      return LuaEditor.Fail(sock, 403, "Reopen the editor from this plugin instance.")
    end
    local payload
    if verb == "POST" then
      if state.headers["content-type"] ~= "application/json" then
        return LuaEditor.Fail(sock, 415, "Expected application/json.")
      end
      local ok
      ok, payload = pcall(LuaEditor.json.decode, client.buffer)
      if not ok or type(payload) ~= "table" then return LuaEditor.Fail(sock, 400, "Invalid JSON request.") end
    end
    client.dispatched = true
    local ok, why = pcall(LuaEditor.Api, sock, state.path, payload)
    if not ok and LuaEditor.clients[sock] and not client.done then
      LuaEditor.Log(tostring(why))
      LuaEditor.Fail(sock, 503, "Q-SYS component access failed. Check the target and Script Access.")
    end
  end

  function LuaEditor.OnSocket(sock, event)
    local client = LuaEditor.clients[sock]
    if not client then return end
    if event == TcpSocket.Events.Data and not client.done then
      if client.dispatched then return LuaEditor.Fail(sock, 400, "Unexpected data after request.") end
      local length = sock.BufferLength
      if length < 1 then return end
      if #client.buffer + length > LuaEditor.maxHeaders + LuaEditor.maxBody then
        return LuaEditor.Fail(sock, 413, "Request is too large.")
      end
      local ok, chunk = pcall(sock.Read, sock, length)
      if not ok or type(chunk) ~= "string" or #chunk == 0 then
        LuaEditor.Log("Socket request read failed")
        return LuaEditor.Close(sock)
      end
      client.buffer = client.buffer .. chunk
      LuaEditor.Pump(sock, client)
    elseif event == TcpSocket.Events.Closed or event == TcpSocket.Events.Error or event == TcpSocket.Events.Timeout then
      LuaEditor.Close(sock)
    end
  end

  function LuaEditor.Accept(sock)
    local peer = sock.PeerAddress
    if (peer ~= "127.0.0.1" and peer ~= "::ffff:127.0.0.1") or LuaEditor.count >= LuaEditor.maxClients then
      sock:Disconnect()
      return
    end
    local client = { buffer = "", timer = Timer.New() }
    LuaEditor.clients[sock], LuaEditor.count = client, LuaEditor.count + 1
    client.timer.EventHandler = function() LuaEditor.Close(sock) end
    client.timer:Start(5)
    sock.EventHandler = LuaEditor.OnSocket
    if sock.BufferLength > 0 then LuaEditor.OnSocket(sock, TcpSocket.Events.Data) end
  end

  function LuaEditor.CloseListener()
    if not LuaEditor.listener then return true end
    LuaEditor.listener.EventHandler = function(sock) sock:Disconnect() end
    local ok, why = pcall(LuaEditor.listener.Close, LuaEditor.listener)
    if not ok or why == false then
      LuaEditor.Log("Listener cleanup failed: " .. (ok and "Close returned false" or tostring(why)))
      return false
    end
    LuaEditor.listener = nil
    return true
  end

  function LuaEditor.Stop()
    LuaEditor.portTimer:Stop()
    Controls.OpenEditor.IsDisabled = true
    Controls.OpenEditor.Url = ""
    Controls.ListeningPort.String = ""
    LuaEditor.token, LuaEditor.host, LuaEditor.origin = nil, nil, nil
    for sock in pairs(LuaEditor.clients) do LuaEditor.Close(sock) end
    return LuaEditor.CloseListener()
  end

  function LuaEditor.TryPort()
    LuaEditor.portTimer:Stop()
    local port = LuaEditor.nextPort
    Controls.Status.String = "Initializing - Trying port " .. port
    local ok, result = pcall(function()
      LuaEditor.listener = TcpSocketServer.New()
      LuaEditor.listener.EventHandler = LuaEditor.Accept
      return LuaEditor.listener:Listen(port)
    end)
    if not ok or result == false then
      LuaEditor.Log("Port " .. port .. " listen failed: " .. (ok and "Listen returned false" or tostring(result)))
      if not LuaEditor.CloseListener() then
        Controls.Status.String = "Fault - Could not close listener"
        return
      end
      if port < LuaEditor.lastPort then
        LuaEditor.nextPort = port + 1
        LuaEditor.portTimer:Start(0.05)
      else
        Controls.Status.String = "Fault - No available port " .. LuaEditor.preferredPort .. "-" .. LuaEditor.lastPort
        LuaEditor.Log("Port search exhausted; change Preferred port or press Restart to retry")
      end
      return
    end
    LuaEditor.host = "127.0.0.1:" .. port
    LuaEditor.origin = "http://" .. LuaEditor.host
    Controls.ListeningPort.String = tostring(port)
    Controls.OpenEditor.Url = LuaEditor.origin .. "/?designer_web_view=Lua%20Editor#" .. LuaEditor.token
    Controls.OpenEditor.IsDisabled = false
    Controls.Status.String = "OK - Listening on " .. port
    LuaEditor.Log("Editor ready on port " .. port .. " (preferred " .. LuaEditor.preferredPort .. "); reopen the editor after a restart")
  end

  function LuaEditor.Start()
    local raw = Controls.PreferredPort.String
    local port = type(raw) == "string" and tonumber(raw:match("^%s*(%d+)%s*$"))
    if not port or port < 1024 or port > 65535 then
      LuaEditor.portTimer:Stop()
      Controls.Status.String = (LuaEditor.host and "Compromised" or "Fault") .. " - Preferred port must be 1024-65535"
      LuaEditor.Log("Invalid preferred port; enter a whole number from 1024 to 65535")
      return
    end
    if not LuaEditor.Stop() then
      Controls.Status.String = "Fault - Could not close listener"
      return
    end
    if not System or System.IsEmulating ~= true then
      Controls.Status.String = "Not Present - Emulation only"
      return
    end
    local ok, why = pcall(function()
      LuaEditor.json = require("rapidjson")
      local secret = Crypto.GetRandomBytes(24)
      assert(type(secret) == "string" and #secret >= 24, "Could not create a session key")
      LuaEditor.token = (secret:gsub(".", function(byte) return ("%02x"):format(byte:byte()) end))
      LuaEditor.routes = {
        ["/api/design"] = "GET", ["/api/script"] = "POST", ["/api/controls"] = "POST",
        ["/api/apply"] = "POST", ["/api/status"] = "POST", ["/api/debug"] = "POST", ["/api/action"] = "POST"
      }
    end)
    if not ok then
      Controls.Status.String = "Fault - Editor could not start"
      LuaEditor.Log(tostring(why))
      return
    end
    LuaEditor.preferredPort, LuaEditor.nextPort, LuaEditor.lastPort = port, port, math.min(port + 31, 65535)
    LuaEditor.TryPort()
    LuaEditor.Log("Diagnostic build " .. PluginInfo.Version .. " initialized; select a script component to probe debug history")
  end

  LuaEditor.portTimer = Timer.New()
  LuaEditor.portTimer.EventHandler = LuaEditor.TryPort
  if Controls.PreferredPort.String == "" then Controls.PreferredPort.String = "1725" end
  Controls.PreferredPort.EventHandler = LuaEditor.Start
  Controls.RestartEditor.EventHandler = LuaEditor.Start
end
