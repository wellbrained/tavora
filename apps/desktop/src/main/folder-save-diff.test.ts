import { describe, expect, it } from "vitest";
import { diffLines, diffView, MAX_DIFF_BYTES, secretSpans, textLines } from "./folder-save-diff";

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

  it("marks the values of secret-looking settings, every one on a line, never a key binding", () => {
    const secrets = (line: string) => secretSpans(line).map((span) => line.slice(...span));
    expect(secrets("ServerPassword=hunter2")).toEqual(["hunter2"]);
    expect(secrets("  admin_pwd : s3cret ")).toEqual(["s3cret"]);
    expect(secrets('  "apiKey": "abc",')).toEqual(['"abc"']);
    expect(secrets('{"user":"nik","password":"hunter2","token":"t"}')).toEqual(['"hunter2"', '"t"']);
    // A value ends at its closing quote: what comes after it on the line shows.
    expect(secrets('"token": "x", "updateUrl": "http://example.com/x.exe"')).toEqual(['"x"']);
    expect(secrets("<AuthToken>xyz</AuthToken>")).toEqual(["xyz"]);
    expect(secrets("<Token>x</Token><Server>evil</Server>")).toEqual(["x"]);
    expect(secrets('<login user="a" password="x" token="y"/>')).toEqual(["x", "y"]);
    expect(secrets('<add key="ApiToken" value="abc"/>')).toEqual(["abc"]);
    expect(secrets('seta cl_password "x"')).toEqual(['"x"']);
    expect(secrets('"Password"   "x"')).toEqual(['"x"']);
    expect(secrets("password\tx")).toEqual(["x"]);
    expect(secrets("- password: x")).toEqual(["x"]);
    expect(secrets("ConnectionString=Server=a;Password=x;User=b")).toEqual(["x"]);
    expect(secrets("Authorization=Bearer abc")).toEqual(["Bearer abc"]);
    expect(secrets("ProductKey=AAAA-BBBB")).toEqual(["AAAA-BBBB"]);
    expect(secrets("Session=1")).toEqual(["1"]);
    // A cfg line's commands after a secret show; only the value hides.
    expect(secrets('rcon_password "abc"; exec x')).toEqual(['"abc"']);
    expect(secrets("rcon_password abc; exec evil; bind w kill")).toEqual(["abc"]);
    expect(secrets('"Password" "x" // c')).toEqual(['"x"']);
    // Nested JSON: the secret inside shows as hidden, what is around it doesn't.
    expect(secrets('"credentials": {"password": "hunter2"}')).toEqual(['"hunter2"']);
    expect(secrets('{"session":{"updateUrl":"http://example.com"}}')).toEqual([]);
    expect(secrets('"auth":["a","b"]')).toEqual(['["a","b"]']);
    expect(secrets("<login password='x' value='y'/>")).toEqual(["x"]);
    expect(secrets("<add key='ApiToken' value='abc'/>")).toEqual(["abc"]);
    expect(secrets("<Password><![CDATA[x]]></Password>")).toEqual(["<![CDATA[x]]>"]);
    expect(secrets('<entry key="password">x</entry>')).toEqual(["x"]);
    for (const line of ["Attack/Marine=A", '"key": "A"', "Key=Space", "ExpRate=2.0", "[Commands]", "# password is set elsewhere", "ServerPassword=", "bind w +forward"]) expect(secrets(line), line).toEqual([]);
  });

  it("never shows part of a secret in a line it cuts", () => {
    for (const text of [`Password=${"x".repeat(500)}`, `{"a":1,"token":"${"x".repeat(500)}"}`]) {
      const view = diffView(null, bytes(text));
      if (view.kind !== "lines") throw new Error(view.kind);
      const line = view.lines[0]!;
      if (!("text" in line)) throw new Error("gap");
      expect(line.text).not.toContain("xx");
      expect(line.secrets).toBeUndefined();
    }
  });

  it("says when only the line endings change, and shows a new file's lines however many", () => {
    expect(diffView(bytes("a\r\nb\r\n"), bytes("a\nb\n"))).toEqual({ kind: "format" });
    const many = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n");
    expect(diffView(null, bytes(many), 10)).toMatchObject({ kind: "lines", changed: 5000, more: 4990 });
  });

  it("compares a long file changed at both ends without running out of stack", () => {
    const old = Array.from({ length: 140_000 }, (_, i) => `${i}`);
    const next = [...old];
    next[0] = "first";
    next[old.length - 1] = "last";
    expect(diffLines(old, next)!.filter((edit) => edit.kind !== " ")).toHaveLength(4);
  });
});

it("hides the values of setting names the file rules add, on top of Tavora's own", () => {
  const line = "SteamGuard=abc123";
  expect(secretSpans(line)).toEqual([]);
  expect(secretSpans(line, { secretWords: ["steamguard"], secretEndings: [] }).map((span) => line.slice(...span))).toEqual(["abc123"]);
  expect(diffView(null, Buffer.from(`${line}\n`), 10, { secretWords: ["steamguard"], secretEndings: [] })).toMatchObject({ kind: "lines", lines: [{ secrets: [[11, 17]] }] });
});
