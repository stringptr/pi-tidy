/**
 * A copy chip set into a top edge: a reply's, your message's.
 *
 * The chip is painted at rest into the edge's label, so the rows a cache keeps are
 * what the edge looks like with nobody pointing at it. Each frame it is found again
 * on the rows the component displays (`measureChip`): those are the rows a pointer
 * reports columns on, after any indent or rail in front. Lit and `copied` states are
 * painted over a copy of the rows only while they show (`paintChip`), so an idle
 * edge costs one row scan.
 */

import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import { copyText } from "../clipboard.ts";
import { claimHover, isRowHovered, noteHoverEvent, requestHoverRender, type HoverRow } from "../hover.ts";
import type { ThemeLike } from "../theme-access.ts";
import { COPIED_MS, chipLabels, repaintChip, RULE_GLYPH } from "../turns/code-blocks.ts";
import { replaceColumns, visibleText } from "./frame-draw.ts";
import { paint } from "./paint.ts";

/** Where a chip sits on the displayed rows, and what a click on it copies. */
export interface ChipSpot {
  row: number;
  x: number;
  end: number;
  text: string;
}

/** A component's chip: where it is this frame, and until when it reads `copied`. */
export interface ChipState {
  spot?: ChipSpot;
  flashUntil?: number;
  /** The rows and row the spot was looked for on: a cached frame hands back the same array. */
  measured?: readonly string[];
  measuredRow?: number;
}

/** The hover kind a top-edge chip claims on its component. */
const CHIP_HOVER: HoverRow = "title";

/** Find the resting chip on one row of what the component displays. */
export function measureChip(state: ChipState, rows: readonly string[], row: number, icons: boolean, text: string): void {
  // Every frame passes here, once per message on screen and off it. Reading a row back
  // is what costs, and the rows only change when the component drew them anew.
  if (state.measured === rows && state.measuredRow === row) return;
  state.measured = rows;
  state.measuredRow = row;
  state.spot = undefined;
  const line = rows[row];
  if (line === undefined) return;
  const label = chipLabels(icons).copy;
  const plain = visibleText(line);
  const at = plain.lastIndexOf(label);
  if (at < 0) return;
  const x = visibleWidth(plain.slice(0, at));
  state.spot = { row, x, end: x + visibleWidth(label), text };
}

/** Replace a chip's cells (and the spaces around it) with border rules, keeping the row width. */
export function hideChipRows(rows: readonly string[], place: { row: number; x: number; end: number }, theme: ThemeLike, color: string): string[] {
  const out = [...rows];
  const row = out[place.row];
  if (row === undefined) return out;
  const width = visibleWidth(row);
  const start = place.x;
  let end = place.end;
  if (end < width && visibleText(sliceByColumn(row, end, 1)) === " ") end++;
  out[place.row] = replaceColumns(
    row,
    start,
    end,
    paint(theme, color, RULE_GLYPH.repeat(Math.max(0, end - start))),
  );
  return out;
}

/** The rows with the chip hidden at rest, lit under the pointer, or reading `copied` after a click. */
export function paintChip(
  owner: object,
  state: ChipState,
  rows: readonly string[],
  theme: ThemeLike,
  icons: boolean,
  hide?: { hidden: boolean; color: string },
): readonly string[] {
  const spot = state.spot;
  if (!spot) return rows;
  const copied = state.flashUntil !== undefined && Date.now() < state.flashUntil;
  const hot = isRowHovered(owner, CHIP_HOVER);
  if (!copied && !hot) return hide?.hidden ? hideChipRows(rows, spot, theme, hide.color) : rows;
  const labels = chipLabels(icons);
  return repaintChip(rows, { row: spot.row, index: 0, x: spot.x, end: spot.end }, theme, copied ? labels.copied : labels.copy, hot);
}

/**
 * The pointer on a chip: a move over it takes the hand, a left click copies. Anything
 * else is not the chip's, and gets `undefined` so the component's own handler runs.
 */
export function chipMouse(owner: object, state: ChipState, event: any): { handled: true; render?: true } | undefined {
  noteHoverEvent(event);
  const spot = state.spot;
  if (!spot || typeof event?.x !== "number" || typeof event?.y !== "number") return undefined;
  const over = event.y === spot.row && event.x >= spot.x && event.x < spot.end;
  if (event.type === "move") {
    if (!over && !isRowHovered(owner, CHIP_HOVER)) return undefined;
    if (claimHover(owner, over ? CHIP_HOVER : null)) requestHoverRender();
    return over ? { handled: true } : undefined;
  }
  if (!over || event.type !== "click" || (event.button !== "left" && event.button !== 0)) return undefined;
  const until = Date.now() + COPIED_MS;
  state.flashUntil = until;
  void copyText(spot.text).catch(() => {
    if (state.flashUntil === until) state.flashUntil = undefined;
  });
  setTimeout(() => {
    if (state.flashUntil !== until) return;
    state.flashUntil = undefined;
    requestHoverRender();
  }, COPIED_MS).unref?.();
  return { handled: true, render: true };
}
