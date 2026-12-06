// Saved sign-ins are sealed by the system through Electron's safeStorage. Tavora moved from the sync calls to the async
// ones; what an older Tavora sealed must open now, and what this one seals must open in the older one. Run against the
// real safeStorage in Electron's main process, so the run on Windows proves both ways (macOS and Linux are inferred).
import { createServer } from "node:http";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launch } from "./harness";

test("what the sync calls seal opens with the async ones, and the other way round", async () => {
  const { app } = await launch();
  try {
    const result = await app.evaluate(async ({ safeStorage }) => {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) return null;
      const text = JSON.stringify({ token: "abc", n: "ünï" });
      const sealedBefore = safeStorage.encryptString(text);
      const sealedNow = await safeStorage.encryptStringAsync(text);
      const openedNow = await safeStorage.decryptStringAsync(sealedBefore);
      return { openedNow, openedBefore: safeStorage.decryptString(sealedNow), text };
    });
    // A PC with no key store (a bare Linux runner) has nothing to prove.
    test.skip(result === null, "no system key store on this PC");
    expect(result!.openedNow.result).toBe(result!.text);
    expect(result!.openedBefore).toBe(result!.text);
  } finally {
    await app.close();
  }
});

test("a sign-in an older Tavora sealed with the sync call is still there after an update", async () => {
  // The service only has to exist: the saved sign-in is read from account.json, not from the service.
  const server = createServer((request, response) => {
    request.resume();
    response.writeHead(503, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "Not now." }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const env = { TAVORA_API_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
  const account = { token: "abcdefghijklmnopqrstuvwxyz012345", email: "older@example.com", discord: null, createdAt: "2026-10-01T12:00:00.000Z" };
  const first = await launch(undefined, [], { env });
  const { userData } = first;
  try {
    // What the older Tavora wrote: its way of sealing (the sync call), in the file it kept (account.json, version 1).
    const sealed = await first.app.evaluate(async ({ safeStorage }, text) => ((await safeStorage.isAsyncEncryptionAvailable()) ? safeStorage.encryptString(text).toString("base64") : null), JSON.stringify(account));
    test.skip(sealed === null, "no system key store on this PC");
    await first.app.close();
    await writeFile(path.join(userData, "account.json"), JSON.stringify({ v: 1, data: sealed }));
    const second = await launch(userData, [], { env });
    try {
      await second.page.getByTestId("rail-profile").click();
      await second.page.getByTestId("profile-nav-account").click();
      await expect(second.page.getByTestId("account")).toContainText("older@example.com");
    } finally {
      await second.app.close();
    }
  } finally {
    await first.app.close().catch(() => undefined);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
