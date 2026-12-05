// What an AccountRow shows and the one value it keeps: pure, so the mapping and the steps are tested without a panel.
import type { Account } from "@tavora/sdk"

/** The kit's texts, as the row reads them. */
export interface AccountRowTexts {
  accountSignedOut: string
  accountSignedIn: string
  accountEnded: string
  accountSignIn: string
  accountSignOut: string
  accountSignInAgain: string
  accountKeyAdded: string
  accountNoKey: string
  accountAddKey: string
  accountUpdate: string
  accountMissing: string
  remove: string
  actionFailed: string
}

/** The click that is running. */
export type AccountCall = "sign-in" | "sign-out"

/**
 * The row's one value. `loading`: the list hasn't answered. `unsupported`: this Tavora has no accounts. `missing`: the
 * manifest has no account with that id. `idle`: showing `account`. `working`: a click's call runs (or Tavora says the
 * sign-in is going on), the line stays as it was. `failed`: the call threw; the line says so until the next change.
 */
export type AccountRowState =
  | { status: "loading" }
  | { status: "unsupported" }
  | { status: "missing" }
  | { status: "idle"; account: Account }
  | { status: "working"; account: Account; call: AccountCall }
  | { status: "failed"; account: Account }

export type AccountRowEvent =
  | { type: "listed"; account: Account | undefined }
  | { type: "click"; call: AccountCall }
  | { type: "done" }
  | { type: "failed" }

export function accountRowStep(state: AccountRowState, event: AccountRowEvent): AccountRowState {
  const account = "account" in state ? state.account : undefined
  switch (event.type) {
    case "listed": {
      if (state.status === "unsupported") return state
      if (!event.account) return { status: "missing" }
      // The sign-in goes on (here or in Settings): keep the line from before, the button is busy.
      if (event.account.status === "signing-in") {
        return { status: "working", account: account ?? event.account, call: state.status === "working" ? state.call : "sign-in" }
      }
      // A call of ours is still running: its answer ends it, not a list that arrives meanwhile.
      if (state.status === "working" && state.call === "sign-out") return { ...state, account: event.account }
      if (state.status === "working" && state.call === "sign-in" && event.account.status !== "signed-in") return { ...state, account: event.account }
      return { status: "idle", account: event.account }
    }
    case "click":
      return account && (state.status === "idle" || state.status === "failed") ? { status: "working", account, call: event.call } : state
    case "done":
      return state.status === "working" ? { status: "idle", account: state.account } : state
    case "failed":
      return state.status === "working" ? { status: "failed", account: state.account } : state
  }
}

export interface AccountRowView {
  /** The line under the service's name; empty while loading. */
  line: string
  /** The button, or none (loading, unsupported, missing). */
  button: { label: string; variant: "default" | "outline"; call: AccountCall } | null
  busy: boolean
}

/** "twitch" -> "Twitch": the name when the module doesn't give one. */
export function defaultServiceName(service: string): string {
  return service ? service.charAt(0).toUpperCase() + service.slice(1) : service
}

export function accountRowView(state: AccountRowState, service: string, text: AccountRowTexts): AccountRowView {
  if (state.status === "loading") return { line: "", button: null, busy: false }
  if (state.status === "unsupported") return { line: text.accountUpdate, button: null, busy: false }
  if (state.status === "missing") return { line: text.accountMissing, button: null, busy: false }
  const { account } = state
  const busy = state.status === "working"
  const signIn = (label: string) => ({ label, variant: "default" as const, call: "sign-in" as const })
  if (account.kind === "api-key") {
    const has = account.status === "signed-in"
    return {
      line: state.status === "failed" ? text.actionFailed : has ? text.accountKeyAdded : text.accountNoKey,
      button: has ? { label: text.remove, variant: "outline", call: "sign-out" } : signIn(text.accountAddKey),
      busy,
    }
  }
  const signedIn = account.status === "signed-in" || (account.status === "signing-in" && !!account.name)
  if (state.status === "failed") return { line: text.actionFailed, button: signedIn ? { label: text.accountSignOut, variant: "outline", call: "sign-out" } : signIn(account.status === "sign-in-again" ? text.accountSignInAgain : text.accountSignIn), busy }
  if (account.status === "sign-in-again") return { line: text.accountEnded.replace("{service}", () => service), button: signIn(text.accountSignInAgain), busy }
  if (signedIn) return { line: text.accountSignedIn.replace("{name}", () => account.name ?? ""), button: { label: text.accountSignOut, variant: "outline", call: "sign-out" }, busy }
  return { line: text.accountSignedOut, button: signIn(text.accountSignIn), busy }
}
