import luaparse from "luaparse";
import { pickedCompletion, snippetCompletion } from "@codemirror/autocomplete";
import { Transaction } from "@codemirror/state";
import { handlerSnippet, snippetOptions } from "./snippets.js";

const keywords = "and break do else elseif end false for function goto if in local nil not or repeat return then true until while".split(" ");
const ident = /^[A-Za-z_][A-Za-z0-9_]*$/;
const members = (entries, type = "function") => Object.entries(entries).map(([label, [detail, info]]) =>
  ({ label, type, detail, info }));
const api = {
  Component: members({
    New: ["(codeName)", "Get a reference to a named component with Script Access."],
    GetComponents: ["()", "List script-accessible components and their properties."],
    GetControls: ["(component)", "Describe the controls of a named component."]
  }),
  Timer: members({
    New: ["()", "Create a reusable timer. Keep it reachable for as long as it is active."],
    CallAfter: ["(callback, seconds)", "Run a function once after a delay."],
    Now: ["()", "Return the current time in seconds."]
  }),
  HttpClient: members({
    Get: ["({ Url, EventHandler, ... })", "Send an asynchronous HTTP GET request."],
    Download: ["({ Url, EventHandler, ... })", "Download a URL asynchronously."],
    Upload: ["({ Url, Method, Data, EventHandler, ... })", "Send a request with a body."],
    CreateUrl: ["(options)", "Build a URL from its parts."],
    EncodeParams: ["(table)", "Encode parameters for use in a request."]
  }),
  TcpSocket: [
    ...members({ New: ["()", "Create a TCP client socket."] }),
    ...members({ Events: ["table", "Event constants passed to a TCP socket handler."] }, "property")
  ],
  UdpSocket: members({ New: ["()", "Create a UDP socket."] }),
  System: members({
    IsEmulating: ["boolean", "True while Q-SYS Designer is emulating the design."],
    Version: ["string", "Q-SYS software version."]
  }, "property"),
  NamedControl: members({
    GetValue: ["(name)", "Read the numeric value of a named control."],
    SetValue: ["(name, value, rampTime?)", "Set the value of a named control."],
    GetString: ["(name)", "Read the string value of a named control."],
    SetString: ["(name, value)", "Set the string value of a named control."],
    Trigger: ["(name)", "Fire a named trigger."]
  }),
  Snapshot: members({
    Load: ["(bank, number, rampTime)", "Recall a snapshot."],
    Save: ["(bank, number)", "Store a snapshot."]
  })
};
const objects = {
  Timer: {
    methods: members({
      Start: ["(seconds)", "Start or restart the timer interval."],
      Stop: ["()", "Stop the timer."],
      IsRunning: ["()", "Check whether the timer is active."]
    }),
    fields: members({ EventHandler: ["function(timer)", "Callback on each timer interval."] }, "property")
  },
  TcpSocket: {
    methods: members({
      Connect: ["(host, port)", "Start connecting to a remote TCP endpoint."],
      Disconnect: ["()", "Close the TCP connection."],
      Write: ["(data)", "Send data over the socket."],
      Read: ["(length)", "Consume bytes from the input buffer."],
      ReadLine: ["(eol)", "Read a complete line from the input buffer."]
    }),
    fields: members({
      EventHandler: ["function(socket, event, error)", "Callback for socket events."],
      BufferLength: ["number", "Bytes available in the input buffer."],
      IsConnected: ["boolean", "Whether the socket is connected."]
    }, "property")
  },
  UdpSocket: {
    methods: members({
      Open: ["(address, port)", "Bind the UDP socket."],
      Close: ["()", "Close the UDP socket."],
      Send: ["(address, port, data)", "Send a UDP datagram."]
    }),
    fields: members({ EventHandler: ["function(socket, packet)", "Callback for received datagrams."] }, "property")
  }
};
const controlFields = members({
  Value: ["number", "Numeric control value."],
  Boolean: ["boolean", "Boolean control state."],
  Position: ["number", "Normalized position from 0 to 1."],
  String: ["string", "Text or formatted value of the control."],
  EventHandler: ["function(control)", "Callback when this control changes."],
  IsDisabled: ["boolean", "Whether the widget is disabled."],
  Legend: ["string", "Label shown by a compatible widget."],
  Choices: ["table", "Available choices for a choice control."],
  RampTime: ["number", "Time in seconds for subsequent value changes."]
}, "property");
const globals = [
  ...Object.keys(api).concat("Controls", "Log", "Network", "Uci", "WebSocket").map((label) => ({ label, type: "namespace" })),
  ..."assert error ipairs next pairs pcall print require select tonumber tostring type xpcall".split(" ").map((label) => ({ label, type: "function" })),
  ..."coroutine math os string table utf8".split(" ").map((label) => ({ label, type: "namespace" })),
  ...keywords.map((label) => ({ label, type: "keyword" }))
];

function luaLiteral(node) {
  if (node?.type !== "StringLiteral") return undefined;
  const raw = node.raw;
  if (raw.startsWith("[")) {
    const open = raw.match(/^\[=*\[/)[0];
    return raw.slice(open.length, -open.length).replace(/^\r?\n/, "");
  }
  return raw.slice(1, -1).replace(/\\(x[\da-f]{2}|\d{1,3}|[\\'"nrt])/gi, (_, escape) => {
    if (escape[0] === "x") return String.fromCharCode(parseInt(escape.slice(1), 16));
    if (/^\d/.test(escape)) return String.fromCharCode(Number(escape));
    return ({ n: "\n", r: "\r", t: "\t" })[escape] ?? escape;
  });
}

export function escapeLua(text, quote = '"') {
  return text.replace(/[\x00-\x1f\x7f\\'"]/g, (char) => {
    if (char === quote || char === "\\") return `\\${char}`;
    return ({ "\n": "\\n", "\r": "\\r", "\t": "\\t" })[char] ??
      (char === "'" || char === '"' ? char : `\\${String(char.charCodeAt(0)).padStart(3, "0")}`);
  });
}

function constructor(value) {
  const callee = value?.base;
  if (value?.type !== "CallExpression" || callee?.type !== "MemberExpression" ||
    callee.indexer !== "." || callee.identifier.name !== "New" || callee.base.type !== "Identifier") return {};
  const kind = callee.base.name;
  if (kind === "Component") return { component: luaLiteral(value.arguments[0]) };
  return Object.hasOwn(objects, kind) ? { object: kind } : {};
}

function indexAst(ast, length) {
  const bindings = [];
  function nameOf(node) {
    if (node?.type === "Identifier") return node.name;
    if (node?.type === "MemberExpression") {
      const base = nameOf(node.base);
      if (base) return `${base}${node.indexer}${node.identifier.name}`;
    }
  }
  function declare(node, end, from, type, value) {
    const label = nameOf(node);
    if (label) {
      const parameters = value?.type === "FunctionDeclaration" ?
        value.parameters.map((param) => param.type === "VarargLiteral" ? "..." : param.name) : undefined;
      bindings.push({
        label, type: parameters ? "function" : type, parameters,
        from, end, definition: node.range[0], ...constructor(value)
      });
    }
  }
  function visit(node, end) {
    if (!node || !node.type) return;
    const last = node.range[1];
    if (node.type === "FunctionDeclaration") {
      declare(node.identifier, end, node.range[0], "function", node);
      for (const param of node.parameters) declare(param, last, param.range[1], "variable");
      for (const child of node.body) visit(child, last);
    } else if (node.type === "AssignmentStatement" || node.type === "LocalStatement") {
      node.variables.forEach((variable, i) => declare(variable, end, last, "variable", node.init[i]));
      for (const value of node.init) visit(value, end);
    } else if (node.type === "IfStatement") {
      for (const clause of node.clauses) visit(clause, clause.range[1]);
    } else if (Array.isArray(node.body)) {
      const bodyEnd = node.type === "Chunk" ? end : last;
      if (node.variable) declare(node.variable, bodyEnd, node.start.range[1], "variable");
      for (const variable of node.variables ?? []) declare(variable, bodyEnd, node.iterators.at(-1).range[1], "variable");
      for (const child of node.body) visit(child, bodyEnd);
    } else {
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach((child) => visit(child, end));
        else if (value?.type) visit(value, end);
      }
    }
  }
  visit(ast, length + 1);
  return bindings;
}

export function analyze(source, cursor) {
  const options = { luaVersion: "5.3", ranges: true, comments: false };
  try {
    return { bindings: indexAst(luaparse.parse(source, options), source.length) };
  } catch (error) {
    const start = cursor === 0 ? 0 : source.lastIndexOf("\n", cursor - 1) + 1;
    const next = source.indexOf("\n", cursor);
    const end = next < 0 ? source.length : next;
    const repaired = source.slice(0, start) + " ".repeat(end - start) + source.slice(end);
    try {
      return { error, bindings: indexAst(luaparse.parse(repaired, options), source.length) };
    } catch {
      return { error, bindings: [] };
    }
  }
}

const variable = "[A-Za-z_][A-Za-z0-9_]*";
const quoted = String.raw`(?:"((?:\\.|[^"\\])*)|'((?:\\.|[^'\\])*))`;
const componentString = new RegExp(`\\bComponent\\.New\\(\\s*${quoted}$`);
const controlString = new RegExp(`\\b(${variable})\\[\\s*${quoted}$`);
const member = new RegExp(`\\b(${variable}(?:\\.${variable})*)([.:])([A-Za-z0-9_]*)$`);
const ownMember = new RegExp(
  String.raw`\bControls(?:\.(${variable})|\[("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\])(?:\[(\d+)\])?\.([A-Za-z0-9_]*)$`
);
const arrayStart = new RegExp(
  String.raw`\bControls(?:\.(${variable})|\[("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')\])\[(\d*)$`
);

function namedOptions(items, quote) {
  return items.map(({ name, type, count }) => ({
    label: name,
    type: "property",
    detail: count > 1 ? `${type ?? "Control"} [${count}]` : type,
    apply: escapeLua(name, quote)
  }));
}

function bindingOption({ label, type, parameters }, name = label) {
  if (!parameters) return { label: name, type };
  const args = parameters.map((param, i) => `\${${i + 1}:${param === "..." ? "args" : param}}`).join(", ");
  const option = snippetCompletion(`${name}(${args})\${0}`, {
    label: name, type: "function", detail: `(${parameters.join(", ")})`
  });
  const insert = option.apply;
  option.apply = (view, completion, from, to) => {
    if (/^\s*\(/.test(view.state.sliceDoc(to, view.state.doc.lineAt(to).to))) {
      view.dispatch({
        changes: { from, to, insert: name }, selection: { anchor: from + name.length },
        annotations: [pickedCompletion.of(completion), Transaction.userEvent.of("input.complete")]
      });
    } else {
      insert(view, completion, from, to);
    }
  };
  return option;
}

export function complete({ before, pos, explicit, bindings, components, controls }) {
  const visible = new Map();
  for (const binding of bindings) {
    if (binding.from <= pos && pos < binding.end) visible.set(binding.label, binding);
  }
  let match = before.match(componentString);
  if (match) {
    const prefix = match[1] ?? match[2];
    return { from: pos - prefix.length, options: namedOptions(components, match[1] === undefined ? "'" : '"') };
  }
  match = before.match(controlString);
  if (match) {
    const prefix = match[2] ?? match[3];
    const quote = match[2] === undefined ? "'" : '"';
    if (match[1] === "Controls") return { from: pos - prefix.length, options: namedOptions(controls, quote) };
    const name = visible.get(match[1])?.component;
    if (name) return { from: pos - prefix.length, component: name, quote };
    return null;
  }
  match = before.match(arrayStart);
  if (match) {
    const name = match[1] ?? luaLiteral({ type: "StringLiteral", raw: match[2] });
    const control = controls.find((item) => item.name === name);
    if (!control?.count || control.count <= 1) return null;
    return {
      from: pos - match[3].length,
      options: Array.from({ length: Math.min(control.count, 128) }, (_, i) => ({ label: String(i + 1), type: "constant" }))
    };
  }
  match = before.match(ownMember);
  if (match) {
    const name = match[1] ?? luaLiteral({ type: "StringLiteral", raw: match[2] });
    const control = controls.find((item) => item.name === name);
    if (!control || (control.count > 1 && !match[3])) return null;
    return { from: pos - match[4].length, options: [...controlFields, handlerSnippet("Control")] };
  }
  match = before.match(member);
  if (match) {
    const from = pos - match[3].length;
    if (match[1] === "Controls" && match[2] === ".") {
      return {
        from,
        options: controls.map(({ name, type, count }) => ({
          label: name, type: "property", detail: count > 1 ? `${type ?? "Control"} [${count}]` : type,
          bracket: !ident.test(name) || keywords.includes(name)
        }))
      };
    }
    const binding = visible.get(match[1]);
    const root = visible.get(match[1].split(".")[0]);
    const prefix = `${match[1]}${match[2]}`;
    const declared = [...visible.values()].filter(({ label, from }) =>
      label.startsWith(prefix) && ident.test(label.slice(prefix.length)) && (!root || root.from <= from)
    ).map((binding) => bindingOption(binding, binding.label.slice(prefix.length)));
    const obj = binding?.object && objects[binding.object];
    if (obj) {
      const standard = match[2] === ":" ? obj.methods : [...obj.fields, handlerSnippet(binding.object)];
      return { from, options: [...declared, ...standard.filter(({ label }) => !declared.some((item) => item.label === label))] };
    }
    if (!binding && match[2] === "." && Object.hasOwn(api, match[1])) return { from, options: api[match[1]] };
    if (declared.length) return { from, options: declared };
    return null;
  }
  const word = before.match(/[A-Za-z_][A-Za-z0-9_]*$/)?.[0];
  if (!word && !explicit) return null;
  return { from: pos - (word?.length ?? 0), options: [
    ...[...visible.values()].filter(({ label }) => ident.test(label)).map((binding) => bindingOption(binding)),
    ...globals.filter(({ label }) => !visible.has(label)),
    ...snippetOptions
  ] };
}

export function resolveExternal(result, controls) {
  return { from: result.from, options: namedOptions(controls, result.quote) };
}

export function symbolAt(source, pos) {
  const start = source.slice(0, pos).match(/[A-Za-z0-9_]*$/)?.[0] ?? "";
  const end = source.slice(pos).match(/^[A-Za-z0-9_]*/)?.[0] ?? "";
  const name = start + end;
  return ident.test(name) ? { name, from: pos - start.length, to: pos + end.length } : null;
}

export function definitionAt(source, pos) {
  const symbol = symbolAt(source, pos);
  if (!symbol || /[.:]\s*$/.test(source.slice(0, symbol.from))) return null;
  const { bindings } = analyze(source, pos);
  return bindings.filter((binding) =>
    binding.label === symbol.name && (
      binding.from <= pos && pos < binding.end ||
      binding.definition <= pos && pos <= binding.definition + binding.label.length
    )
  ).at(-1)?.definition ?? null;
}
