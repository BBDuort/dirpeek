import { describe, expect, it } from "vitest";
import {
  DEFAULT_WORKSPACE_NAME,
  HEADER_DIRPEEK_ASSIGNED_WORKSPACE,
  HEADER_DIRPEEK_WORKSPACE,
  HEADER_DIRPEEK_WORKSPACE_EXPLICIT,
  HEADER_DIRPEEK_WORKSPACE_KEY,
  MAX_WORKSPACE_NAME_LENGTH,
  normalizeWorkspaceLookupKey,
  sanitizeWorkspaceName,
  TOOL_ARG_WORKSPACE,
  TOOL_NAME_WORKSPACES,
  validateWorkspaceName,
  WS_CLOSE_WORKSPACE_NAME_CONFLICT,
} from "../src/index.js";

const EXPECTED_CONFLICT_CODE = 4002;
const FULL_NAME = "a".repeat(MAX_WORKSPACE_NAME_LENGTH);

describe("workspace contracts", () => {
  it("exposes the relay tool, selector and handshake names", () => {
    expect(TOOL_NAME_WORKSPACES).toBe("workspaces");
    expect(TOOL_ARG_WORKSPACE).toBe("workspace");
    expect(HEADER_DIRPEEK_WORKSPACE).toBe("X-Dirpeek-Workspace");
    expect(HEADER_DIRPEEK_WORKSPACE_KEY).toBe("X-Dirpeek-Workspace-Key");
    expect(HEADER_DIRPEEK_WORKSPACE_EXPLICIT).toBe("X-Dirpeek-Workspace-Explicit");
    expect(HEADER_DIRPEEK_ASSIGNED_WORKSPACE).toBe("X-Dirpeek-Assigned-Workspace");
    expect(WS_CLOSE_WORKSPACE_NAME_CONFLICT).toBe(EXPECTED_CONFLICT_CODE);
    expect(DEFAULT_WORKSPACE_NAME).toBe("default");
  });

  it.each(["A", "App_2026.dev-3", ".config", "_", "-", FULL_NAME])(
    "preserves valid display name %s",
    (name) => {
      expect(validateWorkspaceName(name)).toBe(true);
      expect(sanitizeWorkspaceName(name)).toBe(name);
    },
  );

  it("rejects invalid selectors without trimming, coercion or truncation", () => {
    for (const raw of [
      undefined, null, false, {}, ["app"], "", " ", " app", "app ", "a b",
      "app\n", "a\tb", "a\0b", "a\u007fb", "café", "a/b", "a\\b", "!_duort", FULL_NAME + "x",
    ]) {
      expect(validateWorkspaceName(raw)).toBe(false);
    }
  });

  it.each([
    ["!_duort", "_duort"],
    ["  My   Project (Test) ", "My-Project-Test"],
    ["UI@#\tKit 😀 v2", "UI-Kit-v2"],
    ["!@#$", DEFAULT_WORKSPACE_NAME],
    ["", DEFAULT_WORKSPACE_NAME],
    [" \n\t ", DEFAULT_WORKSPACE_NAME],
    ["日本語", DEFAULT_WORKSPACE_NAME],
    [FULL_NAME + "-extra", FULL_NAME],
  ])("derives a valid slug for %j", (raw, expected) => {
    const slug = sanitizeWorkspaceName(raw);
    expect(slug).toBe(expected);
    expect(validateWorkspaceName(slug)).toBe(true);
    expect(sanitizeWorkspaceName(slug)).toBe(slug);
  });

  it("normalizes case and surrounding spaces only for lookup", () => {
    expect(normalizeWorkspaceLookupKey("  Foo.Bar_2-A\t")).toBe("foo.bar_2-a");
    expect(normalizeWorkspaceLookupKey(" A B ")).toBe("a b");
    expect(normalizeWorkspaceLookupKey("   ")).toBe("");
  });
});
