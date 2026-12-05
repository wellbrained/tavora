import http from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { LIMITS } from "@tavora/sdk/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HostError } from "./errors";
import type { Authorization } from "./accounts";
import { checkTarget, hideIn, isPublicAddress, moduleFetch, parseNetworkRequest, parseTestHosts, type AccountSigner, type FetchPolicy } from "./network";
import { holdOwnPort, isOwnPort, releaseOwnPort, trackOwnServer } from "./own-ports";

/** What the test server saw of the last request. */
let seen: { method?: string | undefined; url?: string | undefined; host?: string | undefined; headers: http.IncomingHttpHeaders; body: string } = { headers: {}, body: "" };
let server: http.Server;
let port: number;

beforeAll(async () => {
  server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    request.on("end", () => {
      seen = { method: request.method, url: request.url, host: request.headers.host, headers: request.headers, body };
      const url = new URL(request.url ?? "/", "http://x");
      const host = request.headers.host?.split(":")[0];
      switch (url.pathname) {
        case "/text":
          response.writeHead(200, { "content-type": "text/plain", "set-cookie": "a=1", "x-extra": "yes" });
          return response.end("hello ü");
        case "/echo":
          response.writeHead(200, { "content-type": "application/json" });
          return response.end(JSON.stringify({ method: request.method, body, host }));
        case "/png":
          response.writeHead(200, { "content-type": "image/png" });
          return response.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        case "/missing":
          response.writeHead(404);
          return response.end("nope");
        case "/to-local":
          response.writeHead(302, { location: `http://localhost:${port}/echo` });
          return response.end();
        case "/to-granted":
          response.writeHead(302, { location: `http://cdn.tavora.test:${port}/echo` });
          return response.end();
        case "/to-ungranted":
          response.writeHead(302, { location: `http://evil.tavora.test:${port}/echo` });
          return response.end();
        case "/to-https-port":
          response.writeHead(307, { location: "https://cdn.tavora.test:8443/echo" });
          return response.end();
        case "/see-other":
          response.writeHead(303, { location: "/echo" });
          return response.end();
        case "/keep-method":
          response.writeHead(307, { location: "/echo" });
          return response.end();
        case "/loop":
          response.writeHead(302, { location: "/loop" });
          return response.end();
        case "/big-declared":
          response.writeHead(200, { "content-length": String(LIMITS.maxNetworkResponseBytes + 1) });
          return response.end();
        case "/big-streamed": {
          response.writeHead(200);
          const chunk = Buffer.alloc(1024 * 1024, 97);
          for (let i = 0; i < 6; i++) response.write(chunk);
          return response.end();
        }
        case "/bomb":
          response.writeHead(200, { "content-encoding": "gzip" });
          return response.end(gzipSync(Buffer.alloc(LIMITS.maxNetworkResponseBytes + 1024, 0)));
        case "/gzip":
          response.writeHead(200, { "content-encoding": "gzip" });
          return response.end(gzipSync(Buffer.from("packed")));
        case "/slow":
          return; // never answers
        // For requests with an account: the sign-in comes back, as a service that echoes it might.
        case "/leaky":
          response.writeHead(200, { "content-type": "application/json", "x-token": String(request.headers.authorization ?? ""), "x-key": url.searchParams.get("key") ?? "" });
          return response.end(JSON.stringify({ auth: request.headers.authorization ?? null, clientId: request.headers["client-id"] ?? null, key: url.searchParams.get("key"), url: request.url }));
        case "/fresh-only":
          if (request.headers.authorization !== "Bearer fresh") {
            response.writeHead(401, { "www-authenticate": `Bearer error="invalid_token" token="${String(request.headers.authorization ?? "")}"` });
            return response.end();
          }
          response.writeHead(200);
          return response.end("ok");
        case "/always-401":
          response.writeHead(401);
          return response.end();
        default:
          response.writeHead(500);
          response.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const TEST_HOSTS = parseTestHosts("api.tavora.test=127.0.0.1, cdn.tavora.test=127.0.0.1, evil.tavora.test=127.0.0.1");

function policy(hosts = ["api.tavora.test", "cdn.tavora.test"], extra: Partial<FetchPolicy> = {}): FetchPolicy {
  const allowed = new Set(hosts);
  return { allowedHosts: () => allowed, userAgent: "Tavora/0.0.0-test (module community.someone.tracker)", testHosts: TEST_HOSTS, ...extra };
}

const at = (path: string, host = "api.tavora.test") => `http://${host}:${port}${path}`;

async function failure(promise: Promise<unknown>): Promise<HostError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HostError) return error;
    throw error;
  }
  throw new Error("expected a HostError");
}

describe("moduleFetch", () => {
  it("answers with the status, final address, headers without cookies, and the body as text", async () => {
    const response = await moduleFetch({ url: at("/text") }, policy());
    expect(response).toMatchObject({ status: 200, url: at("/text"), body: "hello ü" });
    expect(response.headers).toMatchObject({ "content-type": "text/plain", "x-extra": "yes" });
    expect(response.headers).not.toHaveProperty("set-cookie");
  });

  it("sends Tavora's user agent, the module's own headers and no cookies", async () => {
    await moduleFetch({ url: at("/echo"), headers: { "X-Api-Key": "k", Accept: "application/json" } }, policy());
    expect(seen.headers).toMatchObject({ "user-agent": "Tavora/0.0.0-test (module community.someone.tracker)", "x-api-key": "k", accept: "application/json" });
    expect(seen.headers.cookie).toBeUndefined();
  });

  it("sends a body with POST", async () => {
    const response = await moduleFetch({ url: at("/echo"), method: "POST", body: '{"a":1}', headers: { "content-type": "application/json" } }, policy());
    expect(JSON.parse(response.body)).toEqual({ method: "POST", body: '{"a":1}', host: "api.tavora.test" });
  });

  it("returns binary answers as base64 when asked", async () => {
    expect((await moduleFetch({ url: at("/png"), responseType: "base64" }, policy())).body).toBe("iVBORw==");
  });

  it("returns an error status as an answer, not an error", async () => {
    expect(await moduleFetch({ url: at("/missing") }, policy())).toMatchObject({ status: 404, body: "nope" });
  });

  it("unpacks compressed answers", async () => {
    expect((await moduleFetch({ url: at("/gzip") }, policy())).body).toBe("packed");
  });

  it("follows a redirect to another granted host, without the Authorization header", async () => {
    const response = await moduleFetch({ url: at("/to-granted"), headers: { authorization: "Bearer secret" } }, policy());
    expect(response).toMatchObject({ status: 200, url: at("/echo", "cdn.tavora.test") });
    expect(seen.host).toBe(`cdn.tavora.test:${port}`);
    expect(seen.headers.authorization).toBeUndefined();
  });

  it("keeps the Authorization header on a redirect within the same host", async () => {
    await moduleFetch({ url: at("/keep-method"), headers: { authorization: "Bearer secret" } }, policy());
    expect(seen.headers.authorization).toBe("Bearer secret");
  });

  it("refuses a redirect to a host that was not granted", async () => {
    const error = await failure(moduleFetch({ url: at("/to-ungranted") }, policy()));
    expect(error).toMatchObject({ code: "PERMISSION_DENIED", extra: { capability: "network" } });
    expect(error.message).toContain("evil.tavora.test");
  });

  it("refuses a redirect to a non-standard https port", async () => {
    const onlyApiIsLocal = policy(undefined, { testHosts: parseTestHosts("api.tavora.test=127.0.0.1") });
    const error = await failure(moduleFetch({ url: at("/to-https-port") }, onlyApiIsLocal));
    expect(error).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(error.message).toContain("standard https port");
  });

  it("checks the grant again on every redirect, so a revoke takes effect at once", async () => {
    const allowed = new Set(["api.tavora.test", "cdn.tavora.test"]);
    let calls = 0;
    const revoking: FetchPolicy = { ...policy(), allowedHosts: () => (++calls > 1 ? new Set<string>() : allowed) };
    expect(await failure(moduleFetch({ url: at("/to-granted") }, revoking))).toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("turns a POST into a GET without its body after 303, and keeps it after 307", async () => {
    await moduleFetch({ url: at("/see-other"), method: "POST", body: "x" }, policy());
    expect(seen).toMatchObject({ method: "GET", body: "" });
    await moduleFetch({ url: at("/keep-method"), method: "POST", body: "x" }, policy());
    expect(seen).toMatchObject({ method: "POST", body: "x" });
  });

  it("stops after too many redirects", async () => {
    expect(await failure(moduleFetch({ url: at("/loop") }, policy()))).toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("refuses answers over 5 MB, declared, streamed or unpacked", async () => {
    for (const path of ["/big-declared", "/big-streamed", "/bomb"]) {
      expect(await failure(moduleFetch({ url: at(path) }, policy())), path).toMatchObject({ code: "QUOTA_EXCEEDED" });
    }
  });

  it("gives up on a host that does not answer in time", async () => {
    const error = await failure(moduleFetch({ url: at("/slow") }, policy(undefined, { timeoutMs: 300 })));
    expect(error).toMatchObject({ code: "NETWORK_ERROR" });
    expect(error.message).toContain("did not answer");
  });

  it("ends the request at once when the page that asked goes away", async () => {
    const gone = new AbortController();
    const started = Date.now();
    const request = failure(moduleFetch({ url: at("/slow") }, policy(undefined, { signal: gone.signal })));
    setTimeout(() => gone.abort(), 50);
    const error = await request;
    expect(error).toMatchObject({ code: "NETWORK_ERROR", message: "the page that asked went away" });
    expect(Date.now() - started).toBeLessThan(2000);
    // Already gone: nothing is sent.
    expect(await failure(moduleFetch({ url: at("/slow") }, policy(undefined, { signal: gone.signal })))).toMatchObject({ message: "the page that asked went away" });
  });

  it("reports a host that cannot be reached as NETWORK_ERROR", async () => {
    const closed = http.createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const free = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));
    expect(await failure(moduleFetch({ url: `http://api.tavora.test:${free}/` }, policy()))).toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("refuses a granted name that resolves to this PC or the local network (DNS rebinding)", async () => {
    for (const address of ["127.0.0.1", "192.168.1.20", "::1", "169.254.169.254"]) {
      const resolve = ((_name: string, _options: unknown, callback: (error: null, addresses: { address: string; family: number }[]) => void) =>
        callback(null, [{ address, family: address.includes(":") ? 6 : 4 }])) as unknown as NonNullable<FetchPolicy["resolve"]>;
      const error = await failure(moduleFetch({ url: "https://api.example.com/" }, policy(["api.example.com"], { testHosts: new Map(), resolve })));
      expect(error, address).toMatchObject({ code: "PERMISSION_DENIED", extra: { capability: "network" } });
      expect(error.message).toContain("local network");
    }
  });
});

describe("network.fetch with an account (CA1, CA2)", () => {
  /** A Twitch-like account on api.tavora.test: tokens `stale` then `fresh` after a refusal. */
  function twitchLike(options: { hosts?: string[]; tokens?: string[] } = {}) {
    const tokens = [...(options.tokens ?? ["stale", "fresh"])];
    const asked: boolean[] = [];
    const signer: AccountSigner = {
      hosts: new Set(options.hosts ?? ["api.tavora.test"]),
      headers: ["authorization", "client-id"],
      query: null,
      refreshes: true,
      authorize: async (afterRefused): Promise<Authorization> => {
        asked.push(afterRefused);
        if (afterRefused) tokens.shift();
        const token = tokens[0]!;
        return { headers: { authorization: `Bearer ${token}`, "client-id": "client123" }, hide: [token, "refresh-secret"] };
      },
    };
    return { signer, asked };
  }
  const withAccount = (signer: AccountSigner, hosts?: string[]) => policy(hosts, { account: (id) => (id === "twitch" ? signer : (() => { throw new HostError("INVALID_PARAMS", "no such account"); })()) });

  it("adds the sign-in and the service's headers, and hides the sign-in wherever it comes back", async () => {
    const { signer } = twitchLike({ tokens: ["tok/en+1"] });
    const response = await moduleFetch({ url: at("/leaky"), account: "twitch" }, withAccount(signer));
    expect(seen.headers).toMatchObject({ authorization: "Bearer tok/en+1", "client-id": "client123" });
    expect(response.status).toBe(200);
    expect(response.headers["x-token"]).toBe("Bearer [hidden]");
    expect(JSON.parse(response.body)).toMatchObject({ auth: "Bearer [hidden]", clientId: "client123" });
    expect(JSON.stringify(response)).not.toContain("tok/en+1");
  });

  it("goes only to an API host of the account's service (CA1)", async () => {
    const { signer, asked } = twitchLike();
    // Granted in permissions.network, but not one of the service's hosts.
    const wrong = await failure(moduleFetch({ url: at("/echo", "cdn.tavora.test"), account: "twitch" }, withAccount(signer)));
    expect(wrong.code).toBe("PERMISSION_DENIED");
    // One of the service's hosts, but not granted to the module.
    const ungranted = await failure(moduleFetch({ url: at("/echo"), account: "twitch" }, withAccount(twitchLike().signer, ["cdn.tavora.test"])));
    expect(ungranted.code).toBe("PERMISSION_DENIED");
    // Never a program on this PC.
    const local = await failure(moduleFetch({ url: `http://localhost:${port}/echo`, account: "twitch" }, withAccount(twitchLike({ hosts: ["localhost"] }).signer, [`localhost:${port}`, "api.tavora.test"])));
    expect(local.code).toBe("PERMISSION_DENIED");
    // The sign-in was never asked for, let alone sent.
    expect(asked).toEqual([]);
  });

  it("refuses an Authorization or Client-Id the module sets itself, in any case (CA1)", async () => {
    for (const header of ["Authorization", "authorization", "Client-Id", "CLIENT-ID"]) {
      const { signer, asked } = twitchLike();
      const refused = await failure(moduleFetch({ url: at("/echo"), account: "twitch", headers: { [header]: "Bearer mine" } }, withAccount(signer)));
      expect(refused.code, header).toBe("INVALID_PARAMS");
      expect(asked).toEqual([]);
    }
  });

  it("returns a redirect as it is, without following it (CA1)", async () => {
    const { signer } = twitchLike();
    seen = { headers: {}, body: "" };
    const response = await moduleFetch({ url: at("/to-ungranted"), account: "twitch" }, withAccount(signer, ["api.tavora.test", "evil.tavora.test"]));
    expect(response.status).toBe(302);
    expect(response.headers.location).toBe(`http://evil.tavora.test:${port}/echo`);
    expect(response.url).toBe(at("/to-ungranted"));
    // The server saw only the first request.
    expect(seen.url).toBe("/to-ungranted");
  });

  it("refreshes once after a 401 and sends it again, and hides both sign-ins (Q10)", async () => {
    const { signer, asked } = twitchLike();
    const response = await moduleFetch({ url: at("/fresh-only"), account: "twitch" }, withAccount(signer));
    expect(response).toMatchObject({ status: 200, body: "ok" });
    expect(asked).toEqual([false, true]);

    const again = twitchLike({ tokens: ["one", "two", "three"] });
    const refused = await moduleFetch({ url: at("/always-401"), account: "twitch" }, withAccount(again.signer));
    expect(refused.status).toBe(401);
    // Once, not again and again.
    expect(again.asked).toEqual([false, true]);
  });

  it("never refreshes an API key, and puts one that goes in the address there, hidden in the url it reports (Q14)", async () => {
    const asked: boolean[] = [];
    const key: AccountSigner = {
      hosts: new Set(["api.tavora.test"]),
      headers: [],
      query: "key",
      refreshes: false,
      authorize: async (afterRefused) => {
        asked.push(afterRefused);
        return { headers: {}, query: ["key", "s3cr3t/k=y"], hide: ["s3cr3t/k=y", encodeURIComponent("s3cr3t/k=y")] };
      },
    };
    const keyed = policy(undefined, { account: () => key });
    const response = await moduleFetch({ url: at("/leaky?page=2"), account: "steam" }, keyed);
    expect(JSON.parse(response.body)).toMatchObject({ key: "[hidden]" });
    expect(response.headers["x-key"]).toBe("[hidden]");
    expect(response.url).toBe(at("/leaky?page=2&key=[hidden]"));
    expect(JSON.stringify(response)).not.toMatch(/s3cr3t/);
    // The module may not put the key's parameter in itself.
    expect((await failure(moduleFetch({ url: at("/leaky?key=mine"), account: "steam" }, keyed))).code).toBe("INVALID_PARAMS");
    await moduleFetch({ url: at("/always-401"), account: "steam" }, keyed);
    expect(asked).toEqual([false, false]);
  });

  it("hides the sign-in in an answer asked for as base64 too", async () => {
    const { signer } = twitchLike({ tokens: ["abc123"] });
    const response = await moduleFetch({ url: at("/leaky"), account: "twitch", responseType: "base64" }, withAccount(signer));
    expect(Buffer.from(response.body, "base64").toString("utf8")).not.toContain("abc123");
  });

  it("refuses an account the module doesn't declare, and a module without accounts", async () => {
    expect((await failure(moduleFetch({ url: at("/echo"), account: "faceit" }, withAccount(twitchLike().signer)))).code).toBe("INVALID_PARAMS");
    expect((await failure(moduleFetch({ url: at("/echo"), account: "twitch" }, policy()))).code).toBe("INVALID_PARAMS");
    expect(() => parseNetworkRequest({ url: at("/echo"), account: "Twitch!" })).toThrow(HostError);
  });

  it("passes on why the sign-in can't be used, and sends nothing then", async () => {
    seen = { headers: {}, body: "" };
    const signedOut: AccountSigner = { ...twitchLike().signer, authorize: async () => Promise.reject(new HostError("PERMISSION_DENIED", "signed out")) };
    expect((await failure(moduleFetch({ url: at("/echo"), account: "twitch" }, withAccount(signedOut)))).code).toBe("PERMISSION_DENIED");
    expect(seen.url).toBeUndefined();
  });
});

describe("hideIn", () => {
  it("replaces every form, the longest first, and leaves the rest alone", () => {
    const forms = [Buffer.from("secret-long"), Buffer.from("secret")];
    expect(hideIn(Buffer.from("a secret-long b secret c secretsecret"), forms).toString()).toBe("a [hidden] b [hidden] c [hidden][hidden]");
    expect(hideIn(Buffer.from("nothing here"), forms).toString()).toBe("nothing here");
  });
});

describe("checkTarget", () => {
  const grant = policy(["api.example.com"], { testHosts: new Map() });

  it("allows a granted https address on the standard port", () => {
    expect(checkTarget("https://api.example.com/v1?q=1", grant).href).toBe("https://api.example.com/v1?q=1");
    expect(checkTarget("https://API.example.com:443/", grant).hostname).toBe("api.example.com");
  });

  it.each([
    ["http://api.example.com/", "https"],
    ["https://other.example.com/", "has not been granted"],
    ["https://sub.api.example.com/", "has not been granted"],
    ["https://api.example.com.evil.test/", "has not been granted"],
    ["https://api.example.com:8443/", "standard https port"],
    ["https://user:pw@api.example.com/", "user name or password"],
    ["file:///etc/passwd", "https"],
    ["https://127.0.0.1/", "can only be read by network.fetch directly"],
    ["http://localhost:6119/", "can only be read by network.fetch directly"],
    ["http://[::1]:6119/", "https"],
  ])("refuses %s", (url, why) => {
    let error: unknown;
    try {
      checkTarget(url, grant);
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: "PERMISSION_DENIED" });
    expect((error as Error).message).toContain(why);
  });

  it("allows plain http only for test hosts", () => {
    expect(checkTarget(`http://api.tavora.test:${port}/`, policy()).protocol).toBe("http:");
  });
});

describe("a program on this PC (localhost:<port>)", () => {
  // The test server listens on 127.0.0.1 at a free port, as a game's local API would.
  const local = (hosts?: string[]) => policy(hosts ?? [`localhost:${port}`], { testHosts: new Map() });
  const deniedTarget = (url: string, grant: FetchPolicy) => {
    try {
      checkTarget(url, grant, { local: true });
    } catch (error) {
      return error as HostError;
    }
    throw new Error("expected a refusal");
  };

  it("reads a granted port through localhost and 127.0.0.1", async () => {
    expect(await moduleFetch({ url: `http://localhost:${port}/text` }, local())).toMatchObject({ status: 200, body: "hello ü" });
    expect(await moduleFetch({ url: `http://127.0.0.1:${port}/text` }, local())).toMatchObject({ status: 200, body: "hello ü" });
    expect(seen.method).toBe("GET");
    expect((await moduleFetch({ url: `http://localhost:${port}/text`, method: "HEAD" }, local())).status).toBe(200);
  });

  it("only reads: POST, PUT, PATCH and DELETE are refused before anything is sent", async () => {
    seen = { headers: {}, body: "" };
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      const error = await failure(moduleFetch({ url: `http://localhost:${port}/echo`, method, ...(method === "DELETE" ? {} : { body: "x" }) }, local()));
      expect(error, method).toMatchObject({ code: "PERMISSION_DENIED", extra: { capability: "network" } });
      expect(error.message).toContain("can only be read");
    }
    expect(seen.method).toBeUndefined();
  });

  it("never reaches a program on this PC through a website's redirect, even when the port is granted", async () => {
    const both = policy(["api.tavora.test", `localhost:${port}`]);
    const error = await failure(moduleFetch({ url: at("/to-local") }, both));
    expect(error).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(error.message).toContain("can only be read by network.fetch directly");
  });

  it("refuses method-override headers to a program on this PC", async () => {
    for (const name of ["X-HTTP-Method-Override", "x-http-method", "X-Method-Override"]) {
      const error = await failure(moduleFetch({ url: `http://localhost:${port}/echo`, headers: { [name]: "DELETE" } }, local()));
      expect(error, name).toMatchObject({ code: "PERMISSION_DENIED" });
    }
  });

  it("treats numeric spellings of 127.0.0.1 as the same port grant, and other loopback names as not granted", () => {
    for (const host of ["2130706433", "0x7f.1", "0177.0.0.1", "127.1"]) {
      expect(checkTarget(`http://${host}:${port}/`, local(), { local: true }).hostname, host).toBe("127.0.0.1");
      expect(deniedTarget(`http://${host}:6119/`, local()).message, host).toContain("localhost:6119 has not been granted");
    }
    for (const host of ["localhost.", "[::ffff:7f00:1]", "0.0.0.0"]) expect(deniedTarget(`http://${host}:${port}/`, local()).code, host).toBe("PERMISSION_DENIED");
  });

  it("holds a server's port while it listens and lets it go when it closes", async () => {
    const own = http.createServer();
    trackOwnServer(own);
    await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
    const ownPort = (own.address() as AddressInfo).port;
    expect(isOwnPort(ownPort)).toBe(true);
    await new Promise((resolve) => own.close(resolve));
    expect(isOwnPort(ownPort)).toBe(false);
  });

  it("does not follow a redirect from a program on this PC", async () => {
    expect(await failure(moduleFetch({ url: `http://localhost:${port}/see-other` }, local()))).toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("refuses a port that was not granted, and a public name for the port", () => {
    expect(deniedTarget("http://localhost:6119/", local()).message).toContain("localhost:6119 has not been granted");
    expect(deniedTarget(`http://localhost:${port}/`, local(["api.example.com"])).message).toContain("has not been granted");
  });

  it("refuses blocked ports, system ports and Tavora's own ports even when granted", () => {
    expect(deniedTarget("http://localhost:9222/json", local(["localhost:9222"])).message).toContain("cannot reach port 9222");
    expect(deniedTarget("http://localhost/", local(["localhost:80"])).message).toContain("cannot reach port 80");
    holdOwnPort(port);
    try {
      expect(deniedTarget(`http://localhost:${port}/`, local()).message).toContain(`cannot reach port ${port}`);
    } finally {
      releaseOwnPort(port);
    }
    expect(checkTarget(`http://localhost:${port}/`, local(), { local: true }).port).toBe(String(port));
  });

  it("refuses a user name, other schemes and other loopback spellings", () => {
    expect(deniedTarget(`http://user:pw@localhost:${port}/`, local()).message).toContain("user name or password");
    expect(deniedTarget(`ftp://localhost:${port}/`, local()).message).toContain("http or https");
    expect(deniedTarget(`http://[::1]:${port}/`, local()).code).toBe("PERMISSION_DENIED");
    expect(deniedTarget(`http://127.0.0.2:${port}/`, local()).code).toBe("PERMISSION_DENIED");
  });
});

describe("parseNetworkRequest", () => {
  it("fills in GET, no headers and text", () => {
    expect(parseNetworkRequest({ url: "https://a.example/" })).toEqual({ url: "https://a.example/", method: "GET", headers: {}, body: undefined, responseType: "text" });
  });

  it("lowercases header names", () => {
    expect(parseNetworkRequest({ url: "https://a.example/", headers: { "X-Key": "v" } }).headers).toEqual({ "x-key": "v" });
  });

  it.each([
    [{ url: "" }, "params.url"],
    [{ url: "https://a.example/", method: "CONNECT" }, "params.method"],
    [{ url: "https://a.example/", body: "x" }, "no body"],
    [{ url: "https://a.example/", method: "POST", body: 7 }, "params.body"],
    [{ url: "https://a.example/", responseType: "blob" }, "responseType"],
    [{ url: "https://a.example/", headers: { Cookie: "a=1" } }, "set by Tavora"],
    [{ url: "https://a.example/", headers: { Host: "evil.example" } }, "set by Tavora"],
    [{ url: "https://a.example/", headers: { "Proxy-Authorization": "x" } }, "set by Tavora"],
    [{ url: "https://a.example/", headers: { "Sec-Fetch-Site": "x" } }, "set by Tavora"],
    [{ url: "https://a.example/", headers: { "User-Agent": "x" } }, "set by Tavora"],
    [{ url: "https://a.example/", headers: { "X-A": "1\r\nX-B: 2" } }, "not a valid header"],
    [{ url: "https://a.example/", headers: { "bad name": "1" } }, "not a valid header"],
    [{ url: "https://a.example/", headers: { "X-A": "1", "x-a": "2" } }, "twice"],
    [{ url: "https://a.example/", headers: ["x"] }, "params.headers"],
    [{ url: "https://a.example/", cache: "no-store" }, "unknown params"],
    [null, "must be an object"],
  ])("refuses %j", (params, why) => {
    let error: unknown;
    try {
      parseNetworkRequest(params);
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: "INVALID_PARAMS" });
    expect((error as Error).message).toContain(why);
  });
});

describe("isPublicAddress", () => {
  it.each(["93.184.216.34", "1.1.1.1", "8.8.8.8", "2606:4700:4700::1111", "2a00:1450:4001:82a::200e"])("%s is public", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.0.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "192.0.2.1",
    "198.18.0.1",
    "203.0.113.5",
    "::",
    "::1",
    "fe80::1",
    "fd00::1",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "64:ff9b::7f00:1",
    "2001:db8::1",
    "2002:7f00:1::",
    // Audit run 7: an IPv4 address written into a multicast or 6to4 one is judged by the range first, and the old
    // site-local and Teredo ranges are not public.
    "ff02::1.2.3.4",
    "ff0e::8.8.8.8",
    "2002::8.8.8.8",
    "2001:db8::8.8.8.8",
    "fec0::1",
    "feff::1",
    "2001::1",
    "2001:0:4136:e378:8000:63bf:3fff:fdd2",
    "not an address",
  ])("%s is not public", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe("isPublicAddress with NAT64 (64:ff9b::/96)", () => {
  // Node's DNS lookup hands back the hex form, so a DNS64 network must work with it.
  it.each([
    ["64:ff9b::808:808", true], // 8.8.8.8
    ["64:ff9b::8.8.8.8", true],
    ["64:ff9b::5db8:d822", true], // 93.184.216.34
    ["64:ff9b:0:0:0:0:808:808", true],
    ["64:FF9B::808:808", true],
    ["64:ff9b::a01:203", false], // 10.1.2.3
    ["64:ff9b::10.1.2.3", false],
    ["64:ff9b::7f00:1", false], // 127.0.0.1
    ["64:ff9b::a9fe:a9fe", false], // 169.254.169.254
    ["64:ff9b::c0a8:1", false], // 192.168.0.1
    ["64:ff9b::6440:1", false], // 100.64.0.1
    ["64:ff9b::e000:1", false], // 224.0.0.1
    ["64:ff9b::c000:201", false], // 192.0.2.1
    ["64:ff9b::", false],
    // Local-use prefix (RFC 8215): translators inside one network, not the internet.
    ["64:ff9b:1::808:808", false],
    ["64:ff9b:1:ffff::808:808", false],
    // Not the well-known prefix.
    ["64::808:808", false],
    ["64:ff9a::808:808", false],
  ])("%s -> %s", (address, expected) => {
    expect(isPublicAddress(address)).toBe(expected);
  });
});

describe("parseTestHosts", () => {
  it("reads name=address pairs and skips anything else", () => {
    expect([...parseTestHosts("A.tavora.test=127.0.0.1,bad,b.tavora.test=nope, c.tavora.test = ::1")]).toEqual([
      ["a.tavora.test", "127.0.0.1"],
      ["c.tavora.test", "::1"],
    ]);
    expect(parseTestHosts(undefined).size).toBe(0);
  });
});
