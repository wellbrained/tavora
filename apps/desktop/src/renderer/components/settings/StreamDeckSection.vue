<script setup lang="ts">
// Settings > Connections > Stream Deck (approved by Nik from the previews, 2026-12-15): the switch that lets Tavora's
// plugin connect, the Tavora profile while a game runs, then the user's Stream Decks: the devices on the left, the
// device's real grid on the right with the Tavora keys as they look now (other spots are empty outlines), and below
// it what the picked key does everywhere and in each game. Keys are added and moved in Elgato's app only.
import { ArrowUpRight, ChevronDown, GripVertical, LayoutTemplate, Trash2 } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@tavora/official-ui/components/ui/dropdown-menu";
import { EmptyState } from "@tavora/official-ui/components/ui/empty-state";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { Picker, type PickerOption } from "@tavora/official-ui/components/ui/picker";
import { SegmentedControl } from "@tavora/official-ui/components/ui/segmented-control";
import { Switch } from "@tavora/official-ui/components/ui/switch";
import { cn } from "@tavora/official-ui/lib/utils";
import { hasReadyProfile } from "../../../shared/stream-deck-protocol";
import { actionValue, type DeckAction, type DeckDeviceView, type DeckKeyView } from "../../../shared/stream-deck-view";
import { act, api, state } from "../../host";
import { t } from "../../i18n";
import WorkspaceIcon from "../WorkspaceIcon.vue";
import { focusSeen } from "./stream-deck-focus";
import SettingGroup from "./SettingGroup.vue";
import SettingRow from "./SettingRow.vue";

defineProps<{ highlight: string | null }>();

/** Elgato's device type of the Stream Deck Pedal: no screens, three pedals. */
const PEDAL = 5;
/** The key of the guide's picture in `pictures` (not an id a key can have; main/stream-deck.ts). */
const GUIDE_KEY = "$guide";

const deck = computed(() => state.value?.streamDeck ?? null);
const library = computed(() => state.value!.library);

/** What the page shows: one value for the whole page. */
const status = computed<"off" | "failed" | "missing" | "update-plugin" | "update-tavora" | "no-device" | "devices">(() => {
  const view = deck.value;
  if (!view?.enabled) return "off";
  // On, but Tavora couldn't open where the plugin connects.
  if (view.status === "off") return "failed";
  if (view.status === "update-plugin" || view.status === "update-tavora") return view.status;
  if (view.status !== "connected") return "missing";
  return view.devices.length ? "devices" : "no-device";
});

const statusLine = computed(() => {
  const view = deck.value;
  if (!view?.enabled) return null;
  if (view.status === "connected") return { text: t("streamDeck.connected", { version: view.plugin ?? "" }), problem: false };
  if (view.status === "waiting") return { text: t("streamDeck.waiting"), problem: true };
  if (view.status === "off") return { text: t("streamDeck.failed"), problem: true };
  return null;
});

// ── Devices and keys ──────────────────────────────────────────────

const deviceId = ref<string | null>(null);
const device = computed<DeckDeviceView | null>(() => deck.value?.devices.find((item) => item.id === deviceId.value) ?? deck.value?.devices[0] ?? null);
const isPedal = computed(() => device.value?.type === PEDAL);
const deviceKeys = computed(() => (device.value ? (deck.value?.keys ?? []).filter((key) => key.device === device.value!.id) : []));

/** The pages of the device, numbered in the order Tavora first saw them (a number stays with its page); the one shown now says so. */
const pages = computed(() => {
  const keys = deviceKeys.value;
  const shown = keys.find((key) => key.showing)?.page;
  const ids = [...new Set(keys.map((key) => key.page))];
  const listed = ids.map((id, index) => ({ id, shownNow: id === shown, number: index + 1 }));
  // The page on the device now first, so the grid opens on it.
  return listed.sort((a, b) => Number(b.shownNow) - Number(a.shownNow));
});
const pageId = ref<string | null>(null);
const page = computed(() => pages.value.find((item) => item.id === pageId.value) ?? pages.value[0] ?? null);
const pageOptions = computed(() => pages.value.map((item) => ({ value: item.id, label: item.shownNow ? t("streamDeck.shownNow") : t("streamDeck.page", { number: item.number }), testid: `stream-deck-page-${item.number}` })));
const pagePick = computed({
  get: () => page.value?.id ?? "",
  set: (id: string) => {
    pageId.value = id;
    keyId.value = null;
  },
});

// The Stream Deck is hardware: its body, keys' corners and pedals keep their own colours in every theme.
// rules-allow: color, radius the Stream Deck's body is hardware: black in every theme, with its own corners
const BODY = "rounded-[22px] bg-[#0e0c0b] p-[18px]";
// rules-allow: color, radius the pedal's body is hardware: black in every theme
const PEDAL_BODY = "mt-6 flex items-end gap-4 rounded-[26px] bg-[#0e0c0b] px-6 pt-6 pb-5";
// rules-allow: radius a key keeps the hardware key's corners
const KEY = "overflow-hidden rounded-[11px]";
// rules-allow: color the gap around a picked key is the body's black
const PICKED = "ring-primary ring-2 ring-offset-[3px] ring-offset-[#0e0c0b]";
// rules-allow: color, radius, palette an empty spot of the hardware grid: a plain dark key in its colours
const EMPTY = "rounded-[11px] bg-[#16130f] ring-1 ring-white/5 ring-inset";
// rules-allow: color, radius, palette a pedal of the hardware, in its own colours
const PEDAL_FACE = "flex h-[150px] w-[104px] flex-col items-center justify-end rounded-[16px] border border-white/10 bg-[#24201c] p-3 text-center text-xs font-medium text-[#f2ece0]";
/** What the right side of the page shows for the device: the guide until its first Tavora key exists, then the grid (or the pedals). */
const content = computed<"guide" | "grid" | "pedals">(() => (!deviceKeys.value.length ? "guide" : isPedal.value ? "pedals" : "grid"));
/** The ready-made Tavora profile is one click away on a connected device that has one (not the Stream Deck + or the Pedal). */
const canUseProfile = computed(() => device.value !== null && device.value.connected && hasReadyProfile(device.value.type));
const pageKeys = computed(() => deviceKeys.value.filter((key) => key.page === page.value?.id));

/** The grid of the device as it is: a Tavora key where one is, an empty spot elsewhere. */
const grid = computed(() => {
  const view = device.value;
  if (!view) return [];
  const at = new Map(pageKeys.value.map((key) => [`${key.column},${key.row}`, key]));
  return Array.from({ length: view.rows * view.columns }, (_, index) => at.get(`${index % view.columns},${Math.floor(index / view.columns)}`) ?? null);
});
/** Keys a little smaller on a wide device, so the grid fits the page. */
const keySize = computed(() => Math.min(84, Math.floor(560 / Math.max(1, device.value?.columns ?? 5))));

const keyId = ref<string | null>(null);
const key = computed<DeckKeyView | null>(() => deviceKeys.value.find((item) => item.id === keyId.value) ?? pageKeys.value[0] ?? null);

// A press on a key that does nothing yet opens the page at it: each press once, not again when the page opens later.
watch(
  () => deck.value?.focus?.seq,
  () => {
    const focus = deck.value?.focus;
    if (!focus || focus.seq <= focusSeen.seq) return;
    focusSeen.seq = focus.seq;
    const focused = focus ? deck.value?.keys.find((item) => item.id === focus.keyId) : undefined;
    if (!focused) return;
    deviceId.value = focused.device;
    pageId.value = focused.page;
    keyId.value = focused.id;
  },
  { immediate: true },
);

function pickDevice(id: string) {
  deviceId.value = id;
  pageId.value = null;
  keyId.value = null;
}

// ── Pictures ──────────────────────────────────────────────────────

/** The key pictures of the device shown (SVG documents Tavora draws itself), asked again when one may have changed. */
const pictures = ref<Record<string, string>>({});
let asked = 0;
watch(
  [() => device.value?.id, () => deck.value?.pictures],
  async ([id]) => {
    const turn = ++asked;
    const drawn = id ? await api.streamDeckPictures(id).catch(() => ({})) : {};
    if (turn === asked) pictures.value = drawn;
  },
  { immediate: true },
);

// ── What a key does ───────────────────────────────────────────────

const options = (game: string | null): PickerOption[] => [
  { value: "none", label: t("streamDeck.nothing") },
  ...(deck.value?.actions ?? []).filter((option) => game === null || option.workspaceId === null || option.workspaceId === game).map((option) => ({ value: option.value, label: option.label, group: option.group })),
];
const byValue = computed(() => new Map((deck.value?.actions ?? []).map((option) => [option.value, option.action])));

function assign(game: string | null, value: string) {
  if (!key.value) return;
  const action: DeckAction | null = value === "none" ? null : (byValue.value.get(value) ?? null);
  void act({ type: "stream-deck-assign", keyId: key.value.id, game, action: action ? JSON.stringify(action) : null });
}

/** The games the key has a row for, by name: those with an action and those just added. */
const keyGames = computed(() =>
  [...new Set([...Object.keys(key.value?.games ?? {}), ...pendingGames.value])]
    .map((id) => library.value.workspaces[id])
    .filter((workspace) => workspace !== undefined)
    .sort((a, b) => a.name.localeCompare(b.name)),
);
/** The games of the library the key has nothing for yet. */
const otherGames = computed(() =>
  Object.values(library.value.workspaces)
    .filter((workspace) => workspace.kind === "game" && !(workspace.id in (key.value?.games ?? {})) && !pendingGames.value.includes(workspace.id))
    .sort((a, b) => a.name.localeCompare(b.name)),
);
/** Games added to the picked key that have no action yet: the row waits empty on this page until one is picked (nothing is saved before). */
const pendingGames = ref<string[]>([]);
watch(
  () => key.value?.id,
  () => (pendingGames.value = []),
);
/** A new game row starts empty: the user picks what the key does there. */
function addGame(game: string) {
  if (!pendingGames.value.includes(game)) pendingGames.value = [...pendingGames.value, game];
}
function removeGame(game: string) {
  pendingGames.value = pendingGames.value.filter((id) => id !== game);
  if (key.value && game in key.value.games) assign(game, "none");
}
/** Whether the key does the same in this game as everywhere: the row says so and keeps it. */
const sameAsEverywhere = (game: string) => key.value?.everywhere != null && actionValue(key.value.games[game] ?? null) === actionValue(key.value.everywhere);

/** A pedal's words: what it does everywhere, or Set up. */
const pedalLabel = (pedal: DeckKeyView | null) => {
  if (!pedal) return "";
  const value = actionValue(pedal.everywhere);
  return deck.value?.actions.find((option) => option.value === value)?.label ?? t("streamDeck.key.setUp");
};
</script>

<template>
  <div :data-status="status" data-testid="stream-deck">
    <SettingGroup>
      <SettingRow :label="t('settings.stream-deck-use.label')" :description="t('settings.stream-deck-use.description')" :details="t('streamDeck.useDetails')" setting="stream-deck-use" :highlighted="highlight === 'stream-deck-use'">
        <template #below>
          <span v-if="statusLine" :class="cn('text-sm', statusLine.problem ? 'text-destructive' : 'text-success')" data-testid="stream-deck-status">{{ statusLine.text }}</span>
        </template>
        <Switch :model-value="deck?.enabled === true" :aria-label="t('settings.stream-deck-use.label')" data-testid="stream-deck-use" @update:model-value="(on: boolean) => act({ type: 'set-stream-deck', enabled: on })" />
      </SettingRow>
      <SettingRow
        v-if="status === 'devices' || status === 'no-device'"
        :label="t('settings.stream-deck-profiles.label')"
        :description="t('settings.stream-deck-profiles.description')"
        setting="stream-deck-profiles"
        :highlighted="highlight === 'stream-deck-profiles'"
      >
        <Switch :model-value="deck?.profileSwitch === true" :aria-label="t('settings.stream-deck-profiles.label')" data-testid="stream-deck-profiles" @update:model-value="(on: boolean) => act({ type: 'set-stream-deck-profiles', enabled: on })" />
      </SettingRow>
      <SettingRow v-if="status === 'missing'" :label="t('streamDeck.plugin')" :description="t('streamDeck.pluginText')">
        <Button variant="secondary" data-testid="stream-deck-get-plugin" @click="act({ type: 'open-stream-deck-plugin' })">{{ t("streamDeck.getPlugin") }}<ArrowUpRight data-icon="end" /></Button>
      </SettingRow>
      <SettingRow v-if="status === 'update-plugin'" :label="t('streamDeck.updatePlugin')" :description="t('streamDeck.updatePluginText')">
        <Button data-testid="stream-deck-update-plugin" @click="act({ type: 'open-stream-deck-plugin' })">{{ t("streamDeck.getPlugin") }}<ArrowUpRight data-icon="end" /></Button>
      </SettingRow>
      <SettingRow v-if="status === 'update-tavora'" :label="t('streamDeck.plugin')" :description="t('streamDeck.updateTavoraText')" />
    </SettingGroup>

    <EmptyState v-if="status === 'off'" class="mt-10" :title="t('streamDeck.offTitle')" :description="t('streamDeck.offText')" />
    <EmptyState v-else-if="status === 'no-device'" class="mt-10" :title="t('streamDeck.noDeviceTitle')" :description="t('streamDeck.noDeviceText')" />

    <template v-else-if="status === 'devices' && device">
      <SettingGroup :title="t('streamDeck.devices')">
        <div class="-mx-5 flex min-h-[320px]">
          <ul class="flex w-60 flex-none flex-col gap-1 border-r p-2" data-testid="stream-deck-devices">
            <li v-for="item in deck!.devices" :key="item.id">
              <ListRow navigation :selected="item.id === device.id" :class="cn('h-auto rounded-lg px-3 py-2', !item.connected && 'text-muted-foreground')" :data-testid="`stream-deck-device-${item.id}`" @click="pickDevice(item.id)">
                <span class="font-medium">{{ item.name }}</span>
                <template #description>{{ !item.connected ? t("streamDeck.notConnected") : item.type === PEDAL ? t("streamDeck.pedals", { count: item.columns * item.rows }) : t("streamDeck.keys", { count: item.columns * item.rows }) }}</template>
              </ListRow>
            </li>
          </ul>

          <div class="flex min-w-0 flex-1 flex-col items-center gap-5 px-6 py-6">
            <!-- No Tavora key yet: a short guide instead of an empty grid. -->
            <div v-if="content === 'guide'" class="flex w-full flex-col gap-5" data-testid="stream-deck-guide">
              <h4 class="text-base font-semibold">{{ t("streamDeck.guideTitle") }}</h4>
              <div v-if="canUseProfile" class="flex items-center gap-4 rounded-lg border p-4">
                <span class="bg-muted text-muted-foreground flex size-10 flex-none items-center justify-center rounded-lg border"><LayoutTemplate class="size-5" aria-hidden="true" /></span>
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="font-medium">{{ t("streamDeck.profileTitle") }}</span>
                  <span class="text-muted-foreground text-sm">{{ t("streamDeck.profileText", { device: device.name }) }}</span>
                </div>
                <Button variant="secondary" class="flex-none" data-testid="stream-deck-use-profile" @click="act({ type: 'stream-deck-use-profile', device: device.id })">{{ t("streamDeck.useProfile") }}</Button>
              </div>
              <div class="flex gap-4 rounded-lg border p-4">
                <span class="bg-muted text-muted-foreground flex size-10 flex-none items-center justify-center rounded-lg border"><GripVertical class="size-5" aria-hidden="true" /></span>
                <div class="flex min-w-0 flex-1 flex-col gap-3">
                  <span class="font-medium">{{ canUseProfile ? t("streamDeck.ownTitle") : t("streamDeck.guideTitle") }}</span>
                  <ol class="text-muted-foreground flex flex-col gap-2 text-sm">
                    <li v-for="step in ['streamDeck.step1', 'streamDeck.step2', 'streamDeck.step3'] as const" :key="step" class="flex gap-2.5">
                      <span class="bg-muted text-foreground flex size-5 flex-none items-center justify-center rounded-full text-xs font-semibold" aria-hidden="true">{{ step.slice(-1) }}</span>
                      <span>{{ t(step) }}</span>
                    </li>
                  </ol>
                  <div v-if="pictures[GUIDE_KEY]" class="flex items-center gap-3 pt-1" aria-hidden="true">
                    <span :class="cn(KEY, 'block size-[60px] [&>svg]:size-full')" v-html="pictures[GUIDE_KEY]" />
                    <span class="text-muted-foreground text-lg">→</span>
                    <span :class="cn(EMPTY, 'size-[60px]')" />
                  </div>
                </div>
              </div>
            </div>
            <template v-else-if="content === 'grid'">
              <div v-if="pages.length > 1" class="flex flex-col gap-2 self-start">
                <!-- rules-allow: all-caps a small label naming a group, as SettingGroup's headings and the approved previews -->
                <span class="text-muted-foreground text-xs font-semibold tracking-wider uppercase">{{ t("streamDeck.pages") }}</span>
                <SegmentedControl v-if="pages.length <= 4" v-model="pagePick" :options="pageOptions" :label="t('streamDeck.pages')" />
                <Picker v-else v-model="pagePick" class="w-56" :options="pageOptions" :label="t('streamDeck.pages')" testid="stream-deck-pages" />
              </div>
              <div :class="BODY" data-testid="stream-deck-grid">
                <div class="grid gap-3" :style="{ gridTemplateColumns: `repeat(${device.columns}, ${keySize}px)` }">
                  <template v-for="(spot, index) in grid" :key="index">
                    <Button
                      v-if="spot"
                      variant="bare"
                      :class="cn(KEY, spot.id === key?.id && PICKED)"
                      :style="{ width: `${keySize}px`, height: `${keySize}px` }"
                      :aria-label="t('streamDeck.keyTitle', { column: spot.column + 1, row: spot.row + 1 })"
                      :aria-current="spot.id === key?.id || undefined"
                      :data-testid="`stream-deck-key-${spot.column}-${spot.row}`"
                      @click="keyId = spot.id"
                    >
                      <!-- The picture Tavora drew itself (main/stream-deck-picture.ts), never a module's markup. -->
                      <!-- The kit's Button sizes an svg inside it as an icon: the picture fills the key instead. -->
                      <span class="block size-full [&>svg]:!size-full" v-html="pictures[spot.id] ?? ''" />
                    </Button>
                    <span v-else :class="EMPTY" :style="{ width: `${keySize}px`, height: `${keySize}px` }" />
                  </template>
                </div>
              </div>
              <p class="text-muted-foreground max-w-[460px] text-center text-sm">{{ t("streamDeck.gridHint") }}</p>
            </template>
            <template v-else>
              <div :class="PEDAL_BODY" data-testid="stream-deck-pedal">
                <template v-for="(pedal, index) in grid" :key="index">
                  <Button
                    variant="bare"
                    :disabled="!pedal"
                    :aria-label="t('streamDeck.pedalTitle', { number: index + 1 })"
                    :class="cn(PEDAL_FACE, index === 1 && 'h-[170px]', pedal && pedal.id === key?.id && PICKED)"
                    :data-testid="`stream-deck-pedal-${index}`"
                    @click="pedal && (keyId = pedal.id)"
                  >
                    {{ pedalLabel(pedal) }}
                  </Button>
                </template>
              </div>
            </template>
          </div>
        </div>
      </SettingGroup>

      <SettingGroup v-if="key && content !== 'guide'" :title="isPedal ? t('streamDeck.pedalDoes') : t('streamDeck.keyDoes')" :description="t('streamDeck.keyText')" data-testid="stream-deck-selected">
        <template v-if="!isPedal && pictures[key.id]" #actions>
          <span :class="cn(KEY, 'size-14 flex-none [&>svg]:size-full')" role="img" :aria-label="t('streamDeck.keyPicture')" v-html="pictures[key.id]" />
        </template>
        <SettingRow :label="t('streamDeck.everywhere')" :description="t('streamDeck.everywhereText')">
          <Picker
            :model-value="actionValue(key.everywhere)"
            class="w-72"
            :options="options(null)"
            :label="t('streamDeck.actionLabel')"
            :search="t('streamDeck.searchActions')"
            :empty="t('streamDeck.noActions')"
            testid="stream-deck-everywhere"
            @update:model-value="(value: string) => assign(null, value)"
          />
        </SettingRow>
        <SettingRow v-for="game in keyGames" :key="game.id" :label="game.name">
          <template #lead><WorkspaceIcon :workspace="game" :size="36" /></template>
          <template v-if="sameAsEverywhere(game.id)" #below><span class="text-muted-foreground text-sm" :data-testid="`stream-deck-same-${game.id}`">{{ t("streamDeck.sameAsEverywhere") }}</span></template>
          <div class="flex items-center gap-2">
            <Picker
              :model-value="actionValue(key.games[game.id] ?? null)"
              class="w-72"
              :options="options(game.id).filter((option) => option.value !== 'none')"
              :label="t('streamDeck.actionLabel')"
              :search="t('streamDeck.searchActions')"
              :empty="t('streamDeck.noActions')"
              :placeholder="t('streamDeck.pickAction')"
              :testid="`stream-deck-game-${game.id}`"
              @update:model-value="(value: string) => assign(game.id, value)"
            />
            <Button variant="ghost-danger" size="icon" :aria-label="t('streamDeck.removeGame', { game: game.name })" :title="t('streamDeck.removeGame', { game: game.name })" :data-testid="`stream-deck-remove-${game.id}`" @click="removeGame(game.id)">
              <Trash2 />
            </Button>
          </div>
        </SettingRow>
        <div v-if="otherGames.length" class="py-3">
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button variant="ghost" data-testid="stream-deck-add-game">{{ t("streamDeck.addGame") }}<ChevronDown data-icon="end" aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem v-for="game in otherGames" :key="game.id" :data-testid="`stream-deck-add-${game.id}`" @select="addGame(game.id)">
                <WorkspaceIcon :workspace="game" :size="20" /> {{ game.name }}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <SettingRow v-if="!key.showing" :label="t('streamDeck.forget')" :description="t('streamDeck.forgetText')">
          <Button variant="danger" size="sm" data-testid="stream-deck-forget" @click="act({ type: 'stream-deck-forget', keyId: key.id })"><Trash2 />{{ t("streamDeck.forget") }}</Button>
        </SettingRow>
      </SettingGroup>
    </template>
  </div>
</template>
