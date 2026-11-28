# Deploys and the server setup

Tavora puts four things on the Hetzner server: the app's update feed (`pnpm release`), the docs
(`apps/docs`, `Deploy-Docs.ps1`), the API service (`apps/api`, `Deploy-Api.ps1`) and Tavora Admin (its own
repo, `Deploy-Admin.ps1`). Each has **its own user and key on the server, and that key can do nothing but
hand over one upload** (decided 2026-10-31, CoreHub #421). No deploy key gets a shell, and none is root.

| Job | Server user | Key setting on the PC | What the key can change |
| --- | --- | --- | --- |
| updates | `tavora-updates` | `TAVORA_UPDATES_SSH_KEY` | `/srv/tavora-updates` (a newer version only) |
| docs | `tavora-docs` | `TAVORA_DOCS_SSH_KEY` | `/srv/tavora-docs` |
| api | `tavora-api-deploy` | `TAVORA_API_SSH_KEY` | `/srv/tavora-api/releases`, then a switch and restart through `tavora-api-switch` |
| admin | `tavora-admin-deploy` | `TAVORA_ADMIN_SSH_KEY` | `/srv/tavora-admin/releases`, then a switch through `tavora-admin-switch` (the panel only; the gateway proxy is installed by hand with tavora-admin's `proxy/setup-server.sh`) |

`TAVORA_DEPLOY_HOST` is the server's tailnet address (no user). The root key is only for the maintainer's own
admin work and is never in a `TAVORA_*` setting.

## How it works

- sshd forces every login of these users into `/usr/local/sbin/tavora-receive`
  ([server/tavora-receive](server/tavora-receive)): no shell, no tty, no forwarding, no scp or sftp, and the keys
  work only from this PC's tailnet address. The keys sit in `/etc/ssh/tavora-deploy-keys/<user>`, owned by root.
- The deploy users log in on **sshd's port 2222** only, and port 2222 takes nobody else. Port 22 on the
  tailnet address belongs to Tailscale SSH, which decides by tailnet policy, ignores keys and would skip every
  restriction here; Nik keeps it for his own devices (decided 2026-10-31). Root's SSH on port 22 is unchanged.
- A deploy sends one tar over stdin with its SHA-256 ([../scripts/deploy-client.mjs](../scripts/deploy-client.mjs)).
  The receiver checks the hash and every entry (plain files and folders, safe names, only the expected files),
  unpacks it as the job's user and publishes it. Nothing uploaded is ever run on the server by root.
- Updates and docs need no root at all. The API and Admin switch through one sudo rule each, to a fixed helper
  that checks its one argument and never reads uploaded files as root.
- Before each deploy the client asks the server `hello`. It stops when the key opened a shell (the old root
  key), belongs to another job, or the server's setup is older than this repo.
- The update feed refuses a version that is not newer than the live one. A bad release is fixed by a newer one.
  The one exception is a refresh ([Refresh the update feed](#refresh-the-update-feed)): the live version's
  `latest.yml` again, byte for byte, with only a newer second signature.

What a stolen deploy key can still do (accepted 2026-10-31): the API key runs code as the `tavora-api` service
(that is what a deploy is), so it can read `production.env` (the Brevo key, the admin token, the Steam key) and every
database, the docs key can change the docs, the Admin key can change the panel, and with it read the admin token the
next time it is typed into the panel (the browser trusts whatever the panel's release serves; the API key already
gets that token, so the Admin key is no weaker than the API key), and the
updates key can stall releases (it can hold the job's publish lock while an upload of its own hangs), but can't put
anything on the feed that Tavora's update key didn't sign. The receiver publishes an update only when its `latest.yml`
is exactly electron-builder's for that one installer (one `files` entry, no address outside the plain release notes,
no `packages` or `isAdminRightsRequired`; `pnpm release` runs the same check before it signs) and carries both of
Tavora's signatures (see [Refresh the update feed](#refresh-the-update-feed)) for that version, installer name and
SHA-512, under the keys pinned in `apps/desktop/src/main/update-keys.ts` (`server/tavora-update-signature`; the setup installs the pins as
`/etc/tavora-deploy/update-keys.ts`, a deploy can't change them). Apps that check the signature themselves (see
[The update key](#the-update-key-maintainer-once)) refuse any installer it didn't sign. The tailnet-only rule and the passphrases below make using a stolen key harder.

**Caddy's admin API** listens only on the Unix socket `/run/caddy-admin/admin.sock`, which only root, Caddy
and CoreHub (the `corehub` group) can open (CoreHub #422, decided 2026-10-31). Before, it listened on
`127.0.0.1:2019` without a password, so any program on the server, code shipped with the API key included,
could rewrite Caddy and reach the update feed, the Hetzner DNS token and the TLS keys. The root helpers here
keep using `systemctl reload caddy`, which finds the socket in the Caddyfile. CoreHub's
`scripts/secure-caddy-admin.sh --check` (as root on the server) says whether it is still in place.

The setup scripts (`server/setup-deploy-access.sh`, `../apps/desktop/deploy/tavora-updates-setup.sh`) check the
Caddyfile **as Caddy's own user and groups, never as root** (CoreHub #425). The Caddyfile imports
`/srv/corehub/shared/hosting.caddy`, which CoreHub can write, and checking a config opens the log files it names
(creating them, changing their mode), so a check as root would let CoreHub make or chmod any file. They stop when
Caddy's service runs or reloads as root. If the check says "permission denied", Caddy itself can't open that
file either: grant access only to a file that belongs to a site, never to one a log route shouldn't touch.

## Change the server setup

The setup ([server/setup-deploy-access.sh](server/setup-deploy-access.sh)) makes the users, folders, keys,
sshd and sudo rules, and installs the API's root-level files (systemd unit, Caddy site, the `tavora-api-*`
helpers, the backup timer, the clamd filter), which a deploy no longer touches. Run it again whenever one of those changes or a
deploy says the server's setup is older than the repo. It changes only what differs and prints what it did.
It also installs the update feed's check (`server/tavora-update-signature`): after a change to it or to the pinned
keys, `pnpm release` and `pnpm release:refresh` stop until you have run the setup.

```powershell
node deploy/send-server-setup.mjs --admin-key "D:\Server\vpn ssh-key-2026-10-05.key"
node scripts/deploy-client.mjs hello
```

It sends only committed files. It needs the root admin key, `TAVORA_DEPLOY_HOST` and the four key settings
(it sends their public halves). Another PC (the Mac) is added with `--pc-address <its tailnet address>`;
that replaces the address for all four keys. The Node scripts (`send-server-setup.mjs`, `deploy-client.mjs`,
`pnpm release:refresh`) run on Windows, macOS and Linux: Windows' own `ssh.exe` and `tar.exe` there, the system's
`ssh` and `tar` elsewhere (on macOS without extended attributes). `pnpm release` itself needs Windows.

## First-time setup (maintainer, once)

Every step is yours: no agent handles the keys. Run the steps in a normal PowerShell unless it says
**Admin**. "Same passphrase" means one passphrase for the four deploy keys; the root key gets its own. Keep
both in your password manager.

1. **Make the four deploy keys** (same passphrase for all four):
   ```powershell
   foreach ($k in 'tavora-updates','tavora-docs','tavora-api-deploy','tavora-admin-deploy') { ssh-keygen -t ed25519 -C $k -f "$HOME\.ssh\$k" }
   ```
2. **Make the new root key in the old key's place.** The old file is moved aside first, so every script and
   scheduled task that uses this path keeps working:
   ```powershell
   Move-Item "D:\Server\vpn ssh-key-2026-10-05.key" "D:\Server\old-root.key"
   Move-Item "D:\Server\vpn ssh-key-2026-10-05.key.pub" "D:\Server\old-root.key.pub" -ErrorAction SilentlyContinue
   ssh-keygen -t ed25519 -C hetzner-root -f "D:\Server\vpn ssh-key-2026-10-05.key"
   ```
3. **Start the ssh-agent** (**Admin** PowerShell, once):
   ```powershell
   Get-Service ssh-agent | Set-Service -StartupType Automatic; Start-Service ssh-agent
   ```
4. **Add the keys to the agent** (normal PowerShell; it asks for each passphrase once, then remembers them,
   even after a restart):
   ```powershell
   foreach ($k in 'tavora-updates','tavora-docs','tavora-api-deploy','tavora-admin-deploy') { ssh-add "$HOME\.ssh\$k" }
   ssh-add "D:\Server\vpn ssh-key-2026-10-05.key"
   ```
5. **Put the new root key on the server** (with the old key, one last time):
   ```powershell
   Get-Content "D:\Server\vpn ssh-key-2026-10-05.key.pub" | ssh -i "D:\Server\old-root.key" root@100.92.36.114 "cat >> /root/.ssh/authorized_keys"
   ssh -i "D:\Server\vpn ssh-key-2026-10-05.key" -o IdentitiesOnly=yes root@100.92.36.114 "echo new root key works"
   ```
6. **Set the PC's settings** (then open a new terminal):
   ```powershell
   setx TAVORA_DEPLOY_HOST 100.92.36.114
   foreach ($k in @{UPDATES='tavora-updates'; DOCS='tavora-docs'; API='tavora-api-deploy'; ADMIN='tavora-admin-deploy'}.GetEnumerator()) { setx "TAVORA_$($k.Key)_SSH_KEY" "$HOME\.ssh\$($k.Value)" }
   [Environment]::SetEnvironmentVariable('TAVORA_DEPLOY_SSH_KEY', $null, 'User')
   ```
7. **Run the server setup** from a checkout of this branch (new terminal). Then let this PC learn the
   server's key on the deploy port (over the tailnet, which already proves it is your server) and check all
   four keys:
   ```powershell
   node deploy/send-server-setup.mjs --admin-key "D:\Server\vpn ssh-key-2026-10-05.key"
   ssh-keyscan -p 2222 -t ed25519 100.92.36.114 | Out-File -Append -Encoding ascii "$HOME\.ssh\known_hosts"
   node scripts/deploy-client.mjs hello
   ```
   Each job should say `OK`. If they time out, the tailnet's access rules must let this PC reach the server on
   TCP 2222. From now on deploy only with the new scripts: the old ones would write as root
   into folders that now belong to the deploy users.
8. **Take the old key off the server** (over the tailnet, where Tailscale SSH lets you in without a key) and
   check on the server that it is gone:
   ```powershell
   $body = (ssh-keygen -y -f "D:\Server\old-root.key").Split(' ')[1]
   if ($body) { ssh root@100.92.36.114 "cp -p /root/.ssh/authorized_keys /root/.ssh/authorized_keys.before-rotation && grep -vF '$body' /root/.ssh/authorized_keys.before-rotation > /root/.ssh/authorized_keys; echo old key lines left: `$(grep -cF '$body' /root/.ssh/authorized_keys); echo keys left: `$(grep -c . /root/.ssh/authorized_keys)" } else { "Could not read the old key; nothing changed." }
   ```
   It must say `old key lines left: 0`, and `keys left` must be at least 1 (the new root key). Then delete the old key:
   `Remove-Item "D:\Server\old-root.key", "D:\Server\old-root.key.pub" -ErrorAction SilentlyContinue`.

## The update key (maintainer, once)

`pnpm release` signs every app update with Tavora's **update key**, and the app installs an update only when one of
the two keys pinned in `apps/desktop/src/main/update-keys.ts` signed it (CoreHub #476, decided 2026-11-10). The
**release key** signs; the **backup key** is for when the release key is lost or leaks, and its private half stays
apart (on a USB stick in a drawer, not on this PC). Neither private half ever goes to CI, the repo, the server or a log.
Every step is yours: no agent handles the keys. Until both public keys are pasted in, `pnpm release` and the Release
build refuse to ship, because such an app could install no update at all.

1. **Make both keys**, offline, on this PC (each file is readable only by you):
   ```powershell
   pnpm tavora-update-key key "$HOME\.tavora\update-release.pem"
   pnpm tavora-update-key key "$HOME\.tavora\update-backup.pem"
   ```
   Each prints `Public key for apps/desktop/src/main/update-keys.ts: …`. Back up the release key like the catalogue
   key (password manager or an offline copy), then move the backup key's file off this PC (a USB stick in a drawer).
   Make keys in your user folder: on a drive without permissions (a FAT stick) it refuses to write one.
2. **Pin the public halves**: paste the first into `release: "…"` and the second into `backup: "…"` in
   `apps/desktop/src/main/update-keys.ts`, then check and merge that change like any other pull request:
   ```powershell
   pnpm tavora-update-key check
   ```
   Once it is merged, run the server setup again ([Change the server setup](#change-the-server-setup)): the update
   feed takes only updates signed by the keys pinned there, and `pnpm release` stops until the server has them.
3. **Tell `pnpm release` where the release key is** (then open a new terminal):
   ```powershell
   setx TAVORA_UPDATE_KEY "$HOME\.tavora\update-release.pem"
   ```
   `pnpm release` checks it before anything is built: it must be one of the two pinned keys. It signs after the files
   passed the SHA-256 and attestation checks, and `pnpm release --dry-run` shows what it would sign, with or without
   `TAVORA_UPDATE_KEY`. `pnpm tavora-update-key verify <latest.yml> <installer>` checks a signed release the way the app does.

**Lost or leaked release key:** sign the next release with the backup key (`TAVORA_UPDATE_KEY` pointing at it; the
release says so), and in that same release pin a new key pair: the backup becomes `release`, a fresh key `backup`.
Installed apps take that release because the backup key signed it, and from then on trust only the new pair. Run the
server setup again with the new pins before you publish it (the old backup key is pinned in both, so the feed takes it). A
leaked key stays trusted by every app that has not updated past the release that dropped it.

`pnpm release` checks the keys against the **last release's** `update-keys.ts`, since that is what installed apps pin:
it refuses to sign with a key that release doesn't pin, refuses a release that changes both keys at once, and asks
you to confirm any change of the pins. Until both keys are pinned, even `pnpm release --dry-run` stops early (the
Release build would refuse to build); after that, a dry run needs no private key and shows what it would sign.

## Refresh the update feed

Each release signs `latest.yml` twice (decided 2026-11-24, vault `Github/Tavora/docs/update-signature-binding.md`):

- `tavoraSignature`, as always: the version, the installer's name and its SHA-512. Every app since 0.24.105 checks it
  before it installs; its bytes never change.
- `tavoraSignature2`, on the line right after it: the same, plus the channel (`stable`), the platform (`win-x64`),
  when it was signed and an expiry 30 days later. It tells an app that the feed it sees is still the newest, so a
  server that keeps serving an old feed shows: the app says "Can't confirm you're up to date" once the expiry has
  passed (an expired line alone never blocks an update). Apps from before the line ignore it.

The server publishes no feed without the second signature. It accepts the line only from a pinned key, issued no more than
10 minutes ahead of its clock, not expired, at most 90 days long and issued after the live feed's. So `pnpm release`
and `pnpm release:refresh` first check this PC's clock against the server's (within 5 minutes; fix it with Settings > Time > Sync now).

When no release came out for about three weeks, sign the live feed again before the 30 days run out:

```powershell
pnpm release:refresh --status    # until when the live feed is vouched for; exit code 2 when fewer than 10 days are left
pnpm release:refresh --dry-run   # checks and signs a local copy, uploads nothing
pnpm release:refresh             # signs and uploads
```

The weekly reminder runs `--status` and opens a CoreHub todo when it says the feed is due; a release does the same job,
so run whichever comes first. A refresh is guarded like a release: a clean `main` that matches `origin/main`, the
`RELEASE-RUNNING` lock, `TAVORA_UPDATE_KEY` pointing at a key that both the live release and the one before it pin
(their apps read the new statement), and the `tavora-updates` key. It reads the live `latest.yml`, checks both
signatures there against the live release's pins, signs only the second line again and uploads `latest.yml` alone.
The server (`tavora-receive refresh`) takes it only for the live version, when every other line is byte for byte the
live one and the new statement is later; the installer stays as it is.

