import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { indentUnit } from "@codemirror/language";
import { nextSnippetField, prevSnippetField } from "@codemirror/autocomplete";
import luaparse from "luaparse";
import { analyze, complete, definitionAt, resolveExternal } from "../editor/completion.js";
import { snippetOptions } from "../editor/snippets.js";

const components = [{ name: 'Room "A" Gain', type: "gain" }];
const controls = [{ name: "Key", type: "Button", count: 3 }, { name: "Big Button", type: "Button" }];
function suggest(source) {
  const pos = source.length;
  return complete({
    before: source.split("\n").at(-1), pos, explicit: false,
    bindings: analyze(source, pos).bindings, components, controls
  });
}
const labels = (result) => result.options.map(({ label }) => label);

test("offers native controls, bracket syntax and indexes", () => {
  assert.deepEqual(labels(suggest("Controls.")), ["Key", "Big Button"]);
  assert.equal(suggest("Controls.").options[1].bracket, true);
  assert.equal(suggest("Controls[\"Big").options[1].apply, "Big Button");
  assert.deepEqual(labels(suggest("Controls.Key[")), ["1", "2", "3"]);
  assert.ok(labels(suggest("Controls.Key[2].")).includes("EventHandler"));
  assert.equal(suggest("Controls.Key."), null);
});

test("resolves named components and sockets despite an incomplete line", () => {
  assert.equal(suggest('Component.New("Room').options[0].apply, 'Room \\"A\\" Gain');
  const result = suggest('local gain = Component.New("Room \\"A\\" Gain")\ngain["');
  assert.equal(result.component, 'Room "A" Gain');
  assert.equal(resolveExternal(result, [{ name: "mute" }]).options[0].apply, "mute");
  assert.ok(labels(suggest("local sock = TcpSocket.New()\nsock:")).includes("Connect"));
});

test("honors local scope and constructor shadowing", () => {
  assert.equal(suggest("do\n local sock = TcpSocket.New()\nend\nsock:"), null);
  assert.equal(suggest("local sock = TcpSocket.New()\nlocal sock = 42\nsock:"), null);
  assert.ok(labels(suggest("local mainGain = 1\nmain")).includes("mainGain"));
});

test("shows library signatures and diagnoses bad Lua 5.3", () => {
  const timer = suggest("Timer.").options.find(({ label }) => label === "CallAfter");
  assert.equal(timer.detail, "(callback, seconds)");
  assert.equal(analyze("local x = 8 // 2 | 1", 20).error, undefined);
  assert.equal(analyze("local = 2", 9).error.line, 1);
});

function insertSnippet(option, doc = "", from = 0, to = doc.length) {
  let state = EditorState.create({
    doc, selection: { anchor: to },
    extensions: [indentUnit.of("  "), EditorState.allowMultipleSelections.of(true)]
  });
  const editor = {
    get state() { return state; },
    dispatch(transaction) { state = transaction.state ?? state.update(transaction).state; }
  };
  option.apply(editor, option, from, to);
  return editor;
}

test("all snippet expansions produce Lua 5.3 code without leftover placeholders", () => {
  for (const option of snippetOptions) {
    const source = insertSnippet(option).state.doc.toString();
    assert.doesNotThrow(() => luaparse.parse(source, { luaVersion: "5.3" }), option.label);
    assert.doesNotMatch(source, /\$\{\d/);
  }
});

test("for pairs replaces the prefix and tabs through editable fields in an indented block", () => {
  const option = suggest("for").options.find(({ label }) => label === "for pairs");
  assert.equal(option.type, "snippet");
  const editor = insertSnippet(option, "if true then\n  for", 15);
  const selected = () => editor.state.selection.ranges.map(({ from, to }) => editor.state.sliceDoc(from, to));
  assert.equal(editor.state.doc.toString(), "if true then\n  for key, value in pairs(items) do\n    -- code\n  end");
  assert.deepEqual(selected(), ["key"]);
  assert.equal(nextSnippetField(editor), true);
  assert.deepEqual(selected(), ["value"]);
  assert.equal(nextSnippetField(editor), true);
  assert.deepEqual(selected(), ["items"]);
  assert.equal(prevSnippetField(editor), true);
  assert.deepEqual(selected(), ["value"]);
});

test("TCP snippets select repeated socket names together and include failure branches", () => {
  const option = suggest("tcp").options.find(({ label }) => label === "tcp client");
  const editor = insertSnippet(option);
  assert.deepEqual(editor.state.selection.ranges.map(({ from, to }) => editor.state.sliceDoc(from, to)),
    ["Socket", "Socket", "Socket", "Socket"]);
  assert.match(editor.state.doc.toString(), /TcpSocket.Events.Data/);
  assert.match(editor.state.doc.toString(), /TcpSocket.Events.Error/);
});

test("offers callback blocks on existing sockets, timers and controls without replacing the receiver", () => {
  for (const [source, expected] of [
    ["Socket = TcpSocket.New()\nSocket.Ev", "function(socket, event, err)"],
    ["Udp = UdpSocket.New()\nUdp.Ev", "function(socket, packet)"],
    ["Poll = Timer.New()\nPoll.Ev", "function(timer)"],
    ["Controls.Key[1].Ev", "function(ctl)"]
  ]) {
    const result = suggest(source);
    const option = result.options.find(({ type }) => type === "snippet");
    const editor = insertSnippet(option, source, result.from);
    assert.ok(editor.state.doc.toString().startsWith(source.slice(0, result.from)));
    assert.ok(editor.state.doc.toString().includes(`EventHandler = ${expected}`));
    assert.doesNotThrow(() => luaparse.parse(editor.state.doc.toString(), { luaVersion: "5.3" }));
  }
  assert.equal(suggest('Component.New("').options.some(({ type }) => type === "snippet"), false);
  assert.equal(suggest("Socket = TcpSocket.New()\nSocket:").options.some(({ type }) => type === "snippet"), false);
});

test("go to definition respects shadowing and ignores member names", () => {
  const source = "local value = 1\ndo\n  local value = 2\n  print(value)\nend\nprint(value)\nprint(obj.value)";
  assert.equal(definitionAt(source, source.indexOf("print(value)") + 7), source.indexOf("value = 2"));
  assert.equal(definitionAt(source, source.lastIndexOf("print(value)") + 7), source.indexOf("value = 1"));
  assert.equal(definitionAt(source, source.lastIndexOf("value") + 2), null);
});

test("declared function completions insert named arguments as editable snippet fields", () => {
  for (const [declaration, prefix, call, args] of [
    ["function SetLevel(zone, level)\nend", "Set", "SetLevel(zone, level)", ["zone", "level"]],
    ["local SetLevel = function(zone, level)\nend", "Set", "SetLevel(zone, level)", ["zone", "level"]],
    ["function Device:Send(command, data)\nend", "Device:Se", "Device:Send(command, data)", ["command", "data"]],
    ["Device.Send = function(command, data)\nend", "Device.Se", "Device.Send(command, data)", ["command", "data"]],
    ["function Refresh()\nend", "Ref", "Refresh()", []]
  ]) {
    const source = `${declaration}\n${prefix}`;
    const result = suggest(source);
    const name = call.slice(0, call.indexOf("(")).split(/[.:]/).at(-1);
    const option = result.options.find(({ label }) => label === name);
    assert.ok(option, declaration);
    assert.equal(option.detail, `(${args.join(", ")})`);
    const editor = insertSnippet(option, source, result.from);
    assert.equal(editor.state.doc.toString(), `${declaration}\n${call}`);
    for (const arg of args) {
      const { from, to } = editor.state.selection.main;
      assert.equal(editor.state.sliceDoc(from, to), arg);
      nextSnippetField(editor);
    }
  }
});

test("function argument completions respect scope, shadowing and existing parentheses", () => {
  assert.equal(labels(suggest("do\n local function Hidden(arg) end\nend\nHid")).includes("Hidden"), false);
  const source = "function Action(first) end\ndo\n local Action = function(second) end\n Act\nend";
  const pos = source.indexOf(" Act\n") + 4;
  const result = complete({
    before: " Act", pos, explicit: true, bindings: analyze(source, pos).bindings, components, controls
  });
  const option = result.options.find(({ label }) => label === "Action");
  assert.equal(option.detail, "(second)");
  const editor = insertSnippet(option, "Act(existing)", 0, 3);
  assert.equal(editor.state.doc.toString(), "Action(existing)");
});
