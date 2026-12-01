import { describe, expect, it } from "vitest";
import { diffLines, diffView, MAX_DIFF_BYTES, secretSpan, textLines } from "./folder-save-diff";

const bytes = (text: string) => Buffer.from(text, "utf8");
const apply = (a: string[], b: string[]) => {
  const edits = diffLines(a, b)!;
  expect(edits.filter((edit) => edit.kind !== "+").map((edit) => a[edit.old])).toEqual(a);
  expect(edits.filter((edit) => edit.kind !== "-").map((edit) => b[edit.new])).toEqual(b);
  return edits.filter((edit) => edit.kind !== " ").length;
};

describe("the changes Tavora shows before it saves", () => {
  it("finds the lines that changed, and no more", () => {
    expect(apply(["a", "b", "c"], ["a", "b", "c"])).toBe(0);
    expect(apply(["a", "b", "c"], ["a", "x", "c"])).toBe(2);
    expect(apply([], ["a", "b"])).toBe(2);
    expect(apply(["a", "b"], [])).toBe(2);
    expect(apply(["a", "b", "c", "d", "e"], ["b", "c", "x", "e", "f"])).toBe(4);
    const long = Array.from({ length: 5000 }, (_, i) => `line ${i}`);
    const changed = [...long];
    changed[10] = "x";
    changed[4000] = "y";
    expect(apply(long, changed)).toBe(4);
  });

  it("gives up past its limit, so a file that changed a lot shows only its sizes", () => {
    const a = Array.from({ length: 50 }, (_, i) => `a${i}`);
    const b = Array.from({ length: 50 }, (_, i) => `b${i}`);
    expect(diffLines(a, b, 10)).toBeNull();
    expect(diffView(bytes(a.join("\n")), bytes(b.join("\n")))).toMatchObject({ kind: "lines", changed: 100 });
  });

  it("shows changed lines with two around them, and counts the rest", () => {
    const old = Array.from({ length: 30 }, (_, i) => `Key${i}=A`);
    const next = [...old];
    next[3] = "Key3=B";
    next[25] = "Key25=C";
    const view = diffView(bytes(old.join("\r\n")), bytes(next.join("\n")));
    if (view.kind !== "lines") throw new Error(view.kind);
    expect(view.changed).toBe(4);
    expect(view.lines.map((line) => ("gap" in line ? `…${line.gap}` : `${line.kind}${line.text}`))).toEqual([
      "…1", " Key1=A", " Key2=A", "-Key3=A", "+Key3=B", " Key4=A", " Key5=A", "…17", " Key23=A", " Key24=A", "-Key25=A", "+Key25=C", " Key26=A", " Key27=A", "…2",
    ]);
    expect(diffView(bytes(old.join("\n")), bytes(next.join("\n")), 3)).toMatchObject({ kind: "lines", more: 3 });
  });

  it("tells a new file, the same file, a file that isn't text and one too big apart", () => {
    expect(diffView(null, bytes("a\nb\n"))).toMatchObject({ kind: "lines", changed: 2 });
    expect(diffView(bytes("a"), bytes("a"))).toEqual({ kind: "same" });
    expect(diffView(Buffer.from([0, 1, 2]), Buffer.from([0, 1, 3]))).toEqual({ kind: "binary" });
    expect(diffView(bytes("a"), Buffer.from([0xff, 0xfe, 0x41]))).toEqual({ kind: "binary" });
    expect(diffView(bytes("a"), Buffer.alloc(MAX_DIFF_BYTES + 1, 0x41))).toEqual({ kind: "too-big" });
    expect(textLines(bytes("﻿a\r\nb"))).toEqual(["a", "b"]);
  });

  it("marks the values of secret-looking settings, never a key binding", () => {
    const secret = (line: string) => ((span) => (span ? line.slice(...span) : null))(secretSpan(line));
    expect(secret("ServerPassword=hunter2")).toBe("hunter2");
    expect(secret("  admin_pwd : s3cret ")).toBe("s3cret");
    expect(secret('  "apiKey": "abc",')).toBe('"abc"');
    expect(secret("<AuthToken>xyz</AuthToken>")).toBe("xyz");
    expect(secret('<server name="x" password="pw"/>')).toBe("pw");
    expect(secret("Session=1")).toBe("1");
    for (const line of ["Attack/Marine=A", '"key": "A"', "Key=Space", "ExpRate=2.0", "[Commands]", "# password is set elsewhere", "ServerPassword="]) expect(secret(line), line).toBeNull();
  });

  it("never shows part of a secret in a line it cuts", () => {
    const view = diffView(null, bytes(`Password=${"x".repeat(500)}`));
    if (view.kind !== "lines") throw new Error(view.kind);
    const line = view.lines[0]!;
    expect("text" in line && line.text).toBe("Password=…");
    expect("text" in line && line.secret).toBeUndefined();
  });
});
