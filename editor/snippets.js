import { snippetCompletion } from "@codemirror/autocomplete";

const tcpHandler = [
  "EventHandler = function(socket, event, err)",
  "\tif event == TcpSocket.Events.Connected then",
  '\t\tprint("TCP connected")',
  "\telseif event == TcpSocket.Events.Data then",
  "\t\tlocal data = socket:Read(socket.BufferLength)",
  "\t\t${0:print(data)}",
  "\telseif event == TcpSocket.Events.Closed or event == TcpSocket.Events.Error or event == TcpSocket.Events.Timeout then",
  '\t\tprint("TCP " .. tostring(event) .. ": " .. tostring(err))',
  "\tend",
  "end"
].join("\n");
const udpHandler = [
  "EventHandler = function(socket, packet)",
  "\t${0:print(packet.Address, packet.Port, packet.Data)}",
  "end"
].join("\n");
const timerHandler = "EventHandler = function(timer)\n\t${0:print(\"Timer tick\")}\nend";
const controlHandler = "EventHandler = function(ctl)\n\t${0:print(ctl.String)}\nend";

export const snippetDefinitions = [
  {
    label: "for pairs", detail: "Loop over table keys and values",
    template: "for ${1:key}, ${2:value} in pairs(${3:items}) do\n\t${0:-- code}\nend"
  },
  {
    label: "for ipairs", detail: "Loop over an ordered array",
    template: "for ${1:index}, ${2:value} in ipairs(${3:items}) do\n\t${0:-- code}\nend"
  },
  {
    label: "for numeric", detail: "Count from start to finish",
    template: "for ${1:i} = ${2:1}, ${3:10}, ${4:1} do\n\t${0:-- code}\nend"
  },
  {
    label: "if", detail: "Conditional block",
    template: "if ${1:condition} then\n\t${0:-- code}\nend"
  },
  {
    label: "if else", detail: "Two-branch conditional",
    template: "if ${1:condition} then\n\t${2:-- true branch}\nelse\n\t${0:-- false branch}\nend"
  },
  {
    label: "if elseif", detail: "Three-branch conditional",
    template: "if ${1:condition} then\n\t${2:-- first branch}\nelseif ${3:otherCondition} then\n\t${4:-- second branch}\nelse\n\t${0:-- fallback}\nend"
  },
  {
    label: "while", detail: "While loop; do not block Q-SYS waiting for I/O",
    template: "while ${1:condition} do\n\t${0:break}\nend"
  },
  {
    label: "repeat", detail: "Repeat until a condition; do not block waiting for I/O",
    template: "repeat\n\t${1:-- code}\nuntil ${0:true}"
  },
  {
    label: "function", detail: "Named function",
    template: "function ${1:HandleEvent}(${2:value})\n\t${0:-- code}\nend"
  },
  {
    label: "callback", detail: "Anonymous callback assignment",
    template: "${1:Callback} = function(${2:value})\n\t${0:-- code}\nend"
  },
  {
    label: "pcall", detail: "Protected call with explicit error reporting",
    template: "do\n\tlocal ok, result = pcall(function()\n\t\t${1:return true}\n\tend)\n\tif not ok then\n\t\tprint(\"Operation failed: \" .. tostring(result))\n\telse\n\t\t${0:-- use result}\n\tend\nend"
  },
  {
    label: "control handler", detail: "Handle a control change",
    template: 'Controls["${1:ControlName}"].' + controlHandler
  },
  {
    label: "control array handlers", detail: "Attach a handler to every control in an array",
    template: 'for index, control in ipairs(Controls["${1:ControlArray}"]) do\n\tcontrol.EventHandler = function(ctl)\n\t\t${0:print(index, ctl.String)}\n\tend\nend'
  },
  {
    label: "trigger handler", detail: "Handle a trigger once without a Boolean gate",
    template: 'Controls["${1:TriggerName}"].EventHandler = function()\n\t${0:print("Triggered")}\nend'
  },
  {
    label: "timer", detail: "Repeating timer with a retained reference",
    template: '${1:PollTimer} = Timer.New()\n${1:PollTimer}.' + timerHandler + '\n${1:PollTimer}:Start(${2:1})'
  },
  {
    label: "delay", detail: "Nonblocking one-shot callback",
    template: 'Timer.CallAfter(function()\n\t${0:print("Delay finished")}\nend, ${1:1})'
  },
  {
    label: "tcp client", detail: "TCP socket, event handler and connection",
    template: '${1:Socket} = TcpSocket.New()\n${1:Socket}.ReconnectTimeout = ${2:5}\n${1:Socket}.' +
      tcpHandler + '\n${1:Socket}:Connect("${3:192.0.2.1}", ${4:23})'
  },
  {
    label: "tcp handler", detail: "Connected, Data, Closed, Error and Timeout branches",
    template: "${1:Socket}." + tcpHandler
  },
  {
    label: "tcp read lines", detail: "Consume complete CRLF lines; keep partial data buffered",
    template: 'while true do\n\tlocal line = ${1:socket}:ReadLine(TcpSocket.EOL.CrLf)\n\tif not line then break end\n\t${0:print(line)}\nend'
  },
  {
    label: "udp listener", detail: "UDP socket, receive callback and local port",
    template: '${1:Udp} = UdpSocket.New()\n${1:Udp}.' + udpHandler + '\n${1:Udp}:Open("", ${2:5000})'
  },
  {
    label: "udp handler", detail: "Receive a UDP packet",
    template: "${1:Udp}." + udpHandler
  },
  {
    label: "udp send", detail: "UDP sender with a retained socket",
    template: '${1:Udp} = UdpSocket.New()\n${1:Udp}:Open()\n${1:Udp}:Send("${2:192.0.2.1}", ${3:5000}, "${0:message}")'
  },
  {
    label: "component control", detail: "Bind a named component and check a control before use",
    template: '${1:Target} = Component.New("${2:ComponentName}")\nif ${1:Target} and ${1:Target}["${3:ControlName}"] then\n\t${0:-- use the control}\nelse\n\tprint("Component or control unavailable; check Code Name and Script Access")\nend'
  },
  {
    label: "component list", detail: "List script-accessible component names and types",
    template: 'for _, component in ipairs(Component.GetComponents()) do\n\t${0:print(component.Name, component.Type)}\nend'
  },
  {
    label: "component controls", detail: "List a named component's controls",
    template: 'for _, control in ipairs(Component.GetControls("${1:ComponentName}")) do\n\t${0:print(control.Name, control.Type)}\nend'
  },
  {
    label: "http get", detail: "HTTP download with error and response handling",
    template: 'HttpClient.Download {\n\tUrl = "${1:https://example.com/}",\n\tTimeout = ${2:10},\n\tEventHandler = function(request, code, data, err, headers)\n\t\tif err or code < 200 or code >= 300 then\n\t\t\tprint("HTTP request failed: " .. tostring(code) .. " " .. tostring(err))\n\t\t\treturn\n\t\tend\n\t\t${0:print(data)}\n\tend\n}'
  },
  {
    label: "http post", detail: "HTTP JSON upload with error and response handling",
    template: 'HttpClient.Upload {\n\tUrl = "${1:https://example.com/}",\n\tMethod = "POST",\n\tHeaders = { ["Content-Type"] = "application/json" },\n\tData = "${2:null}",\n\tTimeout = ${3:10},\n\tEventHandler = function(request, code, data, err, headers)\n\t\tif err or code < 200 or code >= 300 then\n\t\t\tprint("HTTP request failed: " .. tostring(code) .. " " .. tostring(err))\n\t\t\treturn\n\t\tend\n\t\t${0:print(data)}\n\tend\n}'
  },
  {
    label: "json decode", detail: "Decode JSON with rapidjson and report failures",
    template: 'Json = require("rapidjson")\ndo\n\tlocal value, err = Json.decode(${1:jsonText})\n\tif value == nil then\n\t\tprint("JSON decode failed: " .. tostring(err))\n\telse\n\t\t${0:-- use value}\n\tend\nend'
  },
  {
    label: "json encode", detail: "Encode JSON with rapidjson and report failures",
    template: 'Json = require("rapidjson")\ndo\n\tlocal text, err = Json.encode(${1:items})\n\tif not text then\n\t\tprint("JSON encode failed: " .. tostring(err))\n\telse\n\t\t${0:print(text)}\n\tend\nend'
  },
  {
    label: "string match", detail: "Parse a response using a Lua pattern",
    template: 'do\n\tlocal value = string.match(${1:response}, "${2:(%d+)}")\n\tif value then\n\t\t${0:print(value)}\n\telse\n\t\tprint("Response did not match the expected pattern")\n\tend\nend'
  }
];

function completion({ label, detail, template }) {
  return snippetCompletion(template, {
    label, detail, type: "snippet", boost: 5,
    info: template.replace(/\$\{\d+:([^{}]*)\}/g, "$1").replace(/\t/g, "  ")
  });
}

export const snippetOptions = snippetDefinitions.map(completion);

export function handlerSnippet(kind) {
  const template = { TcpSocket: tcpHandler, UdpSocket: udpHandler, Timer: timerHandler, Control: controlHandler }[kind];
  return completion({ label: "EventHandler (snippet)", detail: `${kind} callback block`, template });
}
