// What the kernel says, copied by known keys and cut to a size, so that a
// row from outside never carries more than the contract's own fields.

import { MAX_ID, MAX_LINE, MAX_NAME, MAX_REQUEST_NOTES, REQUEST_RISKS, type RequestInfo, type SessionRow } from "../contract/index";

/** Sessions shown at once. */
export const MAX_SESSIONS = 64;

const STATES: readonly SessionRow["state"][] = ["working", "needs-you", "done", "failed", "idle"];

type Box = { readonly [key: string]: unknown };

const box = (value: unknown): Box | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Box) : null);
const text = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");

const COLOR = /^#[0-9A-Fa-f]{6}$/;

export const readSession = (value: unknown): SessionRow | null => {
  const row = box(value);
  if (row === null) return null;
  const id = text(row["id"], MAX_ID);
  if (id === "") return null;
  const agent = box(row["agent"]) ?? {};
  const color = text(agent["color"], 7);
  const state = STATES.find((one) => one === row["state"]) ?? "idle";
  const detail = text(row["detail"], MAX_LINE);
  return {
    id,
    title: text(row["title"], MAX_NAME),
    agent: { id: text(agent["id"], MAX_ID), name: text(agent["name"], MAX_NAME), color: COLOR.test(color) ? color : "#888888" },
    state,
    ...(detail === "" ? {} : { detail }),
  };
};

export const readRequest = (value: unknown): RequestInfo | null => {
  const row = box(value);
  if (row === null) return null;
  const id = text(row["id"], MAX_ID);
  if (id === "") return null;
  const risk = REQUEST_RISKS.find((one) => one === row["risk"]);
  const scope = text(row["scope"], MAX_LINE);
  return {
    id,
    sessionId: text(row["sessionId"], MAX_ID),
    from: text(row["from"], MAX_NAME),
    summary: text(row["summary"], MAX_LINE),
    ...(risk === undefined ? {} : { risk }),
    ...(scope === "" ? {} : { scope }),
    ...(row["canNote"] === true ? { canNote: true } : {}),
  };
};

const list = <T extends { readonly id: string }>(value: unknown, max: number, read: (one: unknown) => T | null): T[] => {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  const seen = new Set<string>();
  for (const one of value) {
    const row = read(one);
    if (row === null || seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
    if (out.length >= max) break;
  }
  return out;
};

export const readSessions = (value: unknown): SessionRow[] => list(value, MAX_SESSIONS, readSession);
export const readRequests = (value: unknown): RequestInfo[] => list(value, MAX_REQUEST_NOTES, readRequest);

/** A payload's revision, or null when it is not a table at all. */
export const revisionOf = (payload: unknown): number | null => {
  const table = box(payload);
  const revision = table?.["revision"];
  return typeof revision === "number" && Number.isFinite(revision) ? revision : null;
};

/** What the table holds: its list, or null when it is not a list. */
export const tableOf = (payload: unknown, key: "sessions" | "requests"): unknown => box(payload)?.[key] ?? null;
