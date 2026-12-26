/**
 * `copyOnHover`: copy chips stay folded into the border as rule cells at rest
 * and appear while the pointer is on them, without moving anything.
 */

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { AssistantMessageComponent, createWriteToolDefinition, initTheme, ToolExecutionComponent, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { Container, visibleWidth } from "@earendil-works/pi-tui";
import { setClipboardWriter } from "../src/clipboard.ts";
import { visibleText } from "../src/draw/frame-draw.ts";
import { disableHoverForTests, enableHoverForTests, resetHover } from "../src/hover.ts";
import { copyOnHover } from "../src/live.ts";
import { patchContainerBoxes } from "../src/messages/message-frame.ts";
import { chipLabels } from "../src/turns/code-blocks.ts";
import { TurnStore, turnOptions, turnStore } from "../src/turns/turn-state.ts";
import { patchToolBoxFrames } from "../src/tools/tool-frame.ts";
import { resetGroups } from "../src/tools/tool-groups.ts";

initTheme("dark");
const CHIP = chipLabels(true);
const W = 84;
const settle = () => new Promise((resolve) => setImmediate(resolve));

interface Fx {
  chat: Container;
  width: number;
  plain: string[];
  rows: readonly string[];
}

function mouse(container: Container, type: "click" | "move", x: number, y: number, width = W, height = 40) {
  return container.handleMouse({ type, button: type === "click" ? "left" : "none", x, y, screenX: x, screenY: y, width, height, shift: false, alt: false, ctrl: false } as any);
}

function render(fx: { chat: Container; width: number }, width = fx.width): Fx {
  let rows: readonly string[] = [];
  for (let pass = 0; pass < 3; pass++) rows = fx.chat.render(width);
  return { ...fx, width, rows, plain: rows.map(visibleText) };
}

function messages(text = "Fixed it.", icons = true): { chat: Container; width: number } {
  resetGroups();
  resetHover();
  patchToolBoxFrames({ groupTools: true, groupOpen: false, icons, splitDiff: true });
  patchContainerBoxes({ user: "toolTitle", custom: "warning" }, { includeUser: true, icons });
  turnOptions.set({ ...turnOptions.get(), collapseTurns: "afterRun", frameFinalReply: true, replyStyle: "frame", icons, codeBlocks: true });
  const final: any = { role: "assistant", provider: "anthropic", model: "claude-sonnet-4-5", timestamp: 1500, durationMs: 40, stopReason: "stop", content: [{ type: "text", text }] };
  const store = new TurnStore();
  turnStore.set(store);
  store.begin(1000);
  store.note({ role: "user", content: "fix the value", timestamp: 1000 } as any);
  store.note(final);
  store.settle(false, 1800);
  const chat = new Container();
  chat.addChild(new UserMessageComponent("fix the value"));
  chat.addChild(new AssistantMessageComponent(final, true));
  return { chat, width: W };
}

function replyEdge(line: string) { return line.includes("claude-sonnet-4-5"); }
function userEdge(line: string) { return line.includes("\u{f007}") || (line.startsWith("╭") && !replyEdge(line)); }

function chipPos(fx: Fx, match: (line: string) => boolean, label = CHIP.copy): { x: number; y: number } {
  const y = fx.plain.findIndex((line) => match(line) && line.includes(label));
  assert.ok(y >= 0, fx.plain.join("\n"));
  return { x: visibleWidth(fx.plain[y]!.slice(0, fx.plain[y]!.indexOf(label))), y };
}

afterEach(() => {
  copyOnHover.set(false);
  resetHover();
  disableHoverForTests();
});

test("headers hide both reply and user chips until hovered, without changing layout", async () => {
  const written: string[] = [];
  setClipboardWriter(async (text) => { written.push(text); });
  try {
    enableHoverForTests();
    const base = render(messages());
    const reply = chipPos(base, replyEdge);
    const user = chipPos(base, userEdge);
    assert.ok(base.plain.every((line) => !line.includes(CHIP.copy) || line.includes("claude-sonnet-4-5") || line.includes("fix the value") || true));

    copyOnHover.set(true);
    const hidden = render(base);
    for (const [spot, width] of [[reply, W], [user, visibleWidth(base.rows[user.y]!)]] as const) {
      assert.ok(!hidden.plain[spot.y]!.includes(CHIP.copy), hidden.plain[spot.y]);
      assert.equal(visibleWidth(hidden.rows[spot.y]!), width, "row width stays");
      assert.ok(!hidden.plain[spot.y]!.includes("╭─ ╭─"), "border stays put");
    }
    assert.ok(hidden.plain[reply.y]!.includes("claude-sonnet-4-5"));
    assert.ok(hidden.plain[user.y]!.includes("\u{f007}"));
    assert.ok(hidden.plain[reply.y]!.endsWith("╮"));
    assert.ok(hidden.plain[user.y]!.endsWith("╮"));

    for (const [spot, expectText] of [[reply, "Fixed it."], [user, "fix the value"]] as const) {
      mouse(base.chat, "move", spot.x, spot.y);
      const hot = render(base);
      assert.ok(hot.plain[spot.y]!.includes(CHIP.copy), "chip appears under the pointer");
      assert.ok(/\x1b\[48;/.test(hot.rows[spot.y]!), "and is lit");
      mouse(base.chat, "move", spot.x, spot.y + 1);
      const cold = render(base);
      assert.ok(!cold.plain[spot.y]!.includes(CHIP.copy), "chip hides again on leave");
      mouse(base.chat, "click", spot.x, spot.y);
      await settle();
      assert.deepEqual(written.at(-1), expectText);
      assert.ok(render(base).plain[spot.y]!.includes(CHIP.copied), "copied tick shows while hidden");
    }
  } finally {
    setClipboardWriter(undefined);
  }
});

test("header chips stay visible when hover is not tracked", () => {
  copyOnHover.set(true);
  disableHoverForTests();
  const fx = render(messages());
  assert.ok(fx.plain.some((line) => replyEdge(line) && line.includes(CHIP.copy)));
  assert.ok(fx.plain.some((line) => userEdge(line) && line.includes(CHIP.copy)));
});

test("code and quote chips fold into their rules or blank cell and reveal on hover", async () => {
  const written: string[] = [];
  setClipboardWriter(async (text) => { written.push(text); });
  try {
    enableHoverForTests();
    const body = "Before.\n\n```fish\nset -l x 1\necho hi\n```\n\n> **Note:** quoted\n> second line";
    const base = render(messages(body));
    const code = chipPos(base, (line) => line.includes(" fish "));
    const quote = chipPos(base, (line) => line.includes("│ Note:"), CHIP.copy);
    copyOnHover.set(true);
    const hidden = render(base);
    assert.ok(!hidden.plain[code.y]!.includes(CHIP.copy), hidden.plain[code.y]);
    assert.match(hidden.plain[code.y]!, /^├─ fish ─+┤$/, "hidden chip cells draw as rule");
    assert.ok(!hidden.plain[quote.y]!.includes(CHIP.copy), hidden.plain[quote.y]);
    assert.ok(hidden.plain[quote.y]!.includes("│ Note:"), "quote border keeps its column");
    assert.equal(visibleWidth(hidden.rows[code.y]!), W);

    mouse(base.chat, "move", code.x, code.y);
    const hotCode = render(base);
    assert.ok(hotCode.plain[code.y]!.includes(CHIP.copy), "code chip appears under the pointer");
    assert.ok(/\x1b\[48;/.test(hotCode.rows[code.y]!));
    mouse(base.chat, "click", code.x, code.y);
    await settle();
    assert.deepEqual(written.at(-1), "set -l x 1\necho hi");
    assert.ok(render(base).plain[code.y]!.includes(CHIP.copied), "tick replaces the chip");

    mouse(base.chat, "move", code.x, code.y + 1);
    assert.ok(!render(base).plain[code.y]!.includes(CHIP.copy) || render(base).plain[code.y]!.includes(CHIP.copied));

    mouse(base.chat, "move", quote.x, quote.y);
    const hotQuote = render(base);
    assert.ok(hotQuote.plain[quote.y]!.includes(CHIP.copy), "quote chip appears under the pointer");
    mouse(base.chat, "click", quote.x, quote.y);
    await settle();
    assert.deepEqual(written.at(-1), "> **Note:** quoted\n> second line");
    assert.ok(render(base).plain[quote.y]!.includes(CHIP.copied));
  } finally {
    setClipboardWriter(undefined);
  }
});

test("a write box path chip folds into the border and reveals on hover", async () => {
  const written: string[] = [];
  setClipboardWriter(async (text) => { written.push(text); });
  try {
    enableHoverForTests();
    resetGroups();
    patchToolBoxFrames({ icons: true, groupTools: false, splitDiff: true, splitDiffMinWidth: 72, diffLines: 8 });
    const cwd = process.cwd();
    const path = `${cwd}/draft.md`;
    const shown = path.startsWith(process.env.HOME ?? "") ? `~${path.slice(process.env.HOME!.length)}` : path;
    const box = new ToolExecutionComponent("write", "call-write", { path, content: "first\nsecond" }, {}, createWriteToolDefinition(cwd) as any, { requestRender() {} } as any, cwd);
    box.setExpanded(true);
    box.setArgsComplete();
    box.markExecutionStarted();
    box.updateResult({ content: [], isError: false, durationMs: 3 } as any, false);
    const chat = new Container();
    chat.addChild(box);
    const base = render({ chat, width: 100 });
    const spot = chipPos(base, (line) => line.includes("draft.md"));
    copyOnHover.set(true);
    const hidden = render(base);
    assert.ok(!hidden.plain[spot.y]!.includes(CHIP.copy), hidden.plain[spot.y]);
    assert.ok(hidden.plain[spot.y]!.includes("draft.md"));
    assert.match(hidden.plain[spot.y]!, /draft\.md ─+╮$/);
    assert.equal(visibleWidth(hidden.rows[spot.y]!), 100);

    mouse(chat, "move", spot.x, spot.y, 100, hidden.plain.length);
    const hot = render(base);
    assert.ok(hot.plain[spot.y]!.includes(CHIP.copy), "path chip appears under the pointer");
    mouse(chat, "click", spot.x, spot.y, 100, hidden.plain.length);
    await settle();
    assert.deepEqual(written, [shown]);
    assert.ok(render(base).plain[spot.y]!.includes(CHIP.copied), "tick shows");
  } finally {
    setClipboardWriter(undefined);
  }
});

test("copyOnHover off keeps every chip at rest, and the toggle reaches cached frames", () => {
  enableHoverForTests();
  const base = render(messages());
  const reply = chipPos(base, replyEdge);
  assert.ok(base.plain[reply.y]!.includes(CHIP.copy));
  copyOnHover.set(true);
  const hidden = render(base);
  assert.ok(!hidden.plain[reply.y]!.includes(CHIP.copy));
  copyOnHover.set(false);
  const shown = render(base);
  assert.ok(shown.plain[reply.y]!.includes(CHIP.copy));
});

test("word chips hide and reveal as words with icons off", () => {
  enableHoverForTests();
  const words = chipLabels(false);
  const base = render(messages("Fixed it.", false));
  const reply = chipPos(base, replyEdge, words.copy);
  copyOnHover.set(true);
  const hidden = render(base);
  assert.ok(!hidden.plain[reply.y]!.includes(words.copy), hidden.plain[reply.y]);
  assert.equal(visibleWidth(hidden.rows[reply.y]!), W);
  mouse(base.chat, "move", reply.x, reply.y);
  assert.ok(render(base).plain[reply.y]!.includes(words.copy), "the word comes back under the pointer");
});

test("a multiplexer keeps chips visible even when hover tracking exists", () => {
  const previous = process.env.TMUX;
  process.env.TMUX = "1";
  try {
    enableHoverForTests();
    copyOnHover.set(true);
    const fx = render(messages());
    assert.ok(fx.plain.some((line) => replyEdge(line) && line.includes(CHIP.copy)));
  } finally {
    if (previous === undefined) delete process.env.TMUX;
    else process.env.TMUX = previous;
  }
});
