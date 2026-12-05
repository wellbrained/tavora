<script setup lang="ts">
// One account of the module's manifest as a settings row: the service's name, the state under it ("Signed in as
// nik_streams") and the button for what comes next (Sign in, Sign out, Sign in again). It is wired to the SDK: it
// lists the account, follows `accounts.onChange` and calls `signIn` / `signOut` from the click, so a module only
// places it. An API key reads "Key added" / "No key yet" with Remove / Add key. On a Tavora without accounts it says
// to update and shows no button. Put it in a ModuleSettings page; what the account can do and what is kept belong
// to the module's own content under it.
import type { TavoraSDK } from "@tavora/sdk"
import { computed, onBeforeUnmount, onMounted, shallowRef } from "vue"
import { kitSdk } from "../../../kit-sdk"
import { Button } from "../button"
import { SettingsRow } from "../module-settings"
import { uiText } from "../text"
import { type AccountCall, accountRowStep, type AccountRowEvent, type AccountRowState, accountRowView, defaultServiceName } from "./account-row"
import type { Account } from "@tavora/sdk"

/** What the row uses of the SDK. */
export interface AccountsSdk {
  supports: TavoraSDK["supports"]
  accounts: Pick<TavoraSDK["accounts"], "list" | "signIn" | "signOut" | "onChange">
}

const props = defineProps<{
  /** The account's id in the manifest's `accounts`. */
  id: string
  /** The service as the user knows it ("Twitch"); by default the account's `service` with a capital. */
  name?: string
  /** The SDK to use; by default the one connectModule set. For tests and the Playground. */
  sdk?: AccountsSdk
}>()

const emit = defineEmits<{
  /** The user signed in (or added the key) from this row. */
  "signed-in": [account: Account]
  /** The user signed out (or removed the key) from this row. */
  "signed-out": []
}>()

const state = shallowRef<AccountRowState>({ status: "loading" })
const step = (event: AccountRowEvent) => (state.value = accountRowStep(state.value, event))
const sdk = () => props.sdk ?? kitSdk()

const service = computed(() => props.name ?? defaultServiceName("account" in state.value ? state.value.account.service : props.id))
const view = computed(() => accountRowView(state.value, service.value, uiText.value))

let stop: (() => void) | undefined
let gone = false

onMounted(async () => {
  const api = sdk()
  if (!api || !api.supports("accounts.list")) {
    state.value = { status: "unsupported" }
    return
  }
  stop = api.accounts.onChange((accounts) => step({ type: "listed", account: accounts.find((one) => one.id === props.id) }))
  try {
    const accounts = await api.accounts.list()
    if (!gone) step({ type: "listed", account: accounts.find((one) => one.id === props.id) })
  } catch {
    // This Tavora has accounts, so "update Tavora" would be wrong: the row stays empty until the next change.
  }
})
onBeforeUnmount(() => {
  gone = true
  stop?.()
})

async function press(call: AccountCall) {
  const api = sdk()
  if (!api || state.value.status === "working") return
  step({ type: "click", call })
  if ((state.value as AccountRowState).status !== "working") return
  try {
    if (call === "sign-in") {
      const account = await api.accounts.signIn(props.id)
      if (account) emit("signed-in", account)
    } else if (await api.accounts.signOut(props.id)) emit("signed-out")
    if (!gone) step({ type: "done" })
  } catch {
    if (!gone) step({ type: "failed" })
  }
}
</script>

<template>
  <SettingsRow :label="service" :hint="view.line || undefined" data-account-row :data-status="state.status">
    <Button
      v-if="view.button"
      :variant="view.button.variant"
      :disabled="view.busy"
      :aria-busy="view.busy ? 'true' : undefined"
      @click="press(view.button.call)"
    >
      {{ view.button.label }}
    </Button>
  </SettingsRow>
</template>
