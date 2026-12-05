// @vitest-environment jsdom
// AccountRow: the state -> text and button mapping, the steps of its one value, and click -> SDK call.
import type { Account } from "@tavora/sdk"
import { createMemoryHost } from "@tavora/sdk/testing"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createApp, h, nextTick, type App } from "vue"
import { setUiLanguage, uiText } from "../text"
import { AccountRow, accountRowStep, accountRowView, defaultServiceName, type AccountRowState } from "."

const account = (change: Partial<Account> = {}): Account => ({ id: "twitch", service: "twitch", kind: "oauth", status: "signed-out", scopes: [], can: [], ...change })
const idle = (change?: Partial<Account>): AccountRowState => ({ status: "idle", account: account(change) })

describe("accountRowView", () => {
  const view = (state: AccountRowState, language = "en") => {
    setUiLanguage(language)
    return accountRowView(state, "Twitch", uiText.value)
  }
  afterEach(() => setUiLanguage("en"))

  it("says each state and offers the next step, in English and German", () => {
    const cases: [Partial<Account>, string, string, string, string, string][] = [
      [{}, "Not signed in", "Sign in", "Nicht angemeldet", "Anmelden", "default"],
      [{ status: "signed-in", name: "nik_streams" }, "Signed in as nik_streams", "Sign out", "Angemeldet als nik_streams", "Abmelden", "outline"],
      [{ status: "sign-in-again" }, "Twitch ended this sign-in", "Sign in again", "Twitch hat diese Anmeldung beendet", "Neu anmelden", "default"],
      [{ kind: "api-key" }, "No key yet", "Add key", "Noch kein Schlüssel", "Schlüssel eintragen", "default"],
      [{ kind: "api-key", status: "signed-in" }, "Key added", "Remove", "Schlüssel eingetragen", "Entfernen", "outline"],
    ]
    for (const [change, line, label, lineDe, labelDe, variant] of cases) {
      expect(view(idle(change))).toMatchObject({ line, button: { label, variant }, busy: false })
      expect(view(idle(change), "de")).toMatchObject({ line: lineDe, button: { label: labelDe, variant } })
    }
  })

  it("keeps the line while it works and busies the button", () => {
    const state: AccountRowState = { status: "working", account: account({ status: "signed-in", name: "nik_streams" }), call: "sign-out" }
    expect(view(state)).toMatchObject({ line: "Signed in as nik_streams", button: { label: "Sign out" }, busy: true })
  })

  it("has no button while loading, on an old Tavora or for an unknown id", () => {
    expect(view({ status: "loading" })).toEqual({ line: "", button: null, busy: false })
    expect(view({ status: "unsupported" })).toMatchObject({ line: "Update Tavora to sign in.", button: null })
    expect(view({ status: "unsupported" }, "de").line).toBe("Aktualisiere Tavora, um dich anzumelden.")
    expect(view({ status: "missing" }).button).toBeNull()
  })

  it("says when a click didn't work, and keeps the button", () => {
    expect(view({ status: "failed", account: account() })).toMatchObject({ line: "That didn't work. Try again.", button: { label: "Sign in" } })
  })

  it("names the service from its id", () => expect(defaultServiceName("twitch")).toBe("Twitch"))
})

describe("accountRowStep", () => {
  it("goes from loading to the account, or to missing", () => {
    expect(accountRowStep({ status: "loading" }, { type: "listed", account: account() })).toEqual(idle())
    expect(accountRowStep({ status: "loading" }, { type: "listed", account: undefined })).toEqual({ status: "missing" })
  })
  it("runs one click at a time and ends it with done or failed", () => {
    const working = accountRowStep(idle(), { type: "click", call: "sign-in" })
    expect(working).toMatchObject({ status: "working", call: "sign-in" })
    expect(accountRowStep(working, { type: "click", call: "sign-out" })).toBe(working)
    expect(accountRowStep(working, { type: "done" })).toEqual(idle())
    expect(accountRowStep(working, { type: "failed" })).toMatchObject({ status: "failed" })
  })
  it("keeps the old line while Tavora says the sign-in goes on", () => {
    const next = accountRowStep(idle({ status: "sign-in-again" }), { type: "listed", account: account({ status: "signing-in" }) })
    expect(next).toMatchObject({ status: "working", account: { status: "sign-in-again" } })
  })
  it("stays unsupported", () => expect(accountRowStep({ status: "unsupported" }, { type: "listed", account: account() })).toEqual({ status: "unsupported" }))
})

describe("AccountRow", () => {
  let app: App | undefined
  afterEach(() => {
    app?.unmount()
    app = undefined
    document.body.replaceChildren()
    setUiLanguage("en")
  })
  const mount = async (props: Record<string, unknown>) => {
    const host = document.createElement("div")
    document.body.append(host)
    app = createApp({ render: () => h(AccountRow, props as never) })
    app.mount(host)
    await vi.waitFor(() => expect(host.querySelector("[data-status=loading]")).toBeNull())
    return host
  }
  const text = (host: HTMLElement) => host.querySelector("[data-account-row]")!.textContent
  const button = (host: HTMLElement) => host.querySelector<HTMLButtonElement>("button")

  it("signs in from the click, follows the change and signs out again", async () => {
    const { sdk, host } = createMemoryHost({ accounts: [{ id: "twitch", service: "twitch" }] })
    const signedIn = vi.fn()
    const signedOut = vi.fn()
    const row = await mount({ id: "twitch", sdk, onSignedIn: signedIn, onSignedOut: signedOut })
    expect(text(row)).toContain("Twitch")
    expect(text(row)).toContain("Not signed in")
    button(row)!.click()
    await vi.waitFor(() => expect(text(row)).toContain("Signed in as test_user"))
    expect(host.calls["accounts.signIn"]).toEqual([{ account: "twitch" }])
    expect(signedIn).toHaveBeenCalledOnce()
    expect(button(row)!.textContent!.trim()).toBe("Sign out")
    button(row)!.click()
    await vi.waitFor(() => expect(text(row)).toContain("Not signed in"))
    expect(host.calls["accounts.signOut"]).toEqual([{ account: "twitch" }])
    expect(signedOut).toHaveBeenCalledOnce()
  })

  it("busies the button during the call and does not call twice", async () => {
    const { sdk, host } = createMemoryHost({ accounts: [{ id: "twitch", service: "twitch" }] })
    let finish!: (value: null) => void
    host.answer("accounts.signIn", () => new Promise<null>((resolve) => (finish = resolve)))
    const row = await mount({ id: "twitch", sdk })
    button(row)!.click()
    await nextTick()
    expect(button(row)!.disabled).toBe(true)
    expect(button(row)!.getAttribute("aria-busy")).toBe("true")
    button(row)!.click()
    finish(null)
    await vi.waitFor(() => expect(button(row)!.disabled).toBe(false))
    expect(host.calls["accounts.signIn"]).toHaveLength(1)
    expect(text(row)).toContain("Not signed in")
  })

  it("hears the service end a sign-in and takes a given name", async () => {
    const { sdk, host } = createMemoryHost({ accounts: [{ id: "twitch", service: "twitch", status: "signed-in", name: "nik_streams" }] })
    const row = await mount({ id: "twitch", name: "Twitch TV", sdk })
    expect(text(row)).toContain("Signed in as nik_streams")
    host.accounts.set("twitch", { status: "sign-in-again" })
    await vi.waitFor(() => expect(text(row)).toContain("Twitch TV ended this sign-in"))
    expect(button(row)!.textContent!.trim()).toBe("Sign in again")
  })

  it("says to update Tavora, without a button, on a Tavora without accounts", async () => {
    const { sdk } = createMemoryHost({ version: "0.1.0" })
    const row = await mount({ id: "twitch", sdk })
    expect(text(row)).toContain("Update Tavora to sign in.")
    expect(button(row)).toBeNull()
  })
})
