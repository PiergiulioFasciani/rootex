# Running RooTeX for your group

This guide sets up RooTeX on your own computer (macOS here; Linux is the same apart from the
install commands) and lets friends or colleagues join, on your network or from anywhere. No
Docker needed. If you'd rather use Docker, see the Quick start in the README.

## 1. Install what RooTeX needs

You need **Node.js 22.5 or newer** and **TeX Live with latexmk**.

```bash
# With Homebrew (https://brew.sh)
brew install node
brew install --cask mactex-no-gui     # TeX Live for macOS (~5 GB); includes latexmk
```

If you use conda instead of Homebrew for Node: `conda install -c conda-forge "nodejs>=22.5"`.

Check:

```bash
node --version      # v22.5 or later
latexmk -v          # prints a version
```

(Open a new terminal after installing MacTeX so `latexmk` is on your PATH.)

## 2. Get RooTeX and start it

```bash
git clone https://github.com/piergiuliofasciani/rootex.git rootex
cd rootex
npm install
npm run build
npm start
```

Open <http://localhost:3000> and create an account. **The first account becomes the
administrator.** Your projects and the database are stored in the `data` folder inside
`rootex`.

To keep your Mac from sleeping while others work, start it with
`caffeinate -dis npm start` instead.

## 3. Invite people

Sign-up is **invitation-only** by default: only people you've invited can create an account.

- **By email:** open a project → **Share** → enter their email and choose a role. They then go to
  your RooTeX address and sign up *with that exact email address*. If email is set up (below),
  RooTeX sends them the invitation with a sign-up link; otherwise, tell them yourself.
- **By link:** **Share** → create a link with a role (editor, reviewer, viewer) and send it.
  Anyone with the link who has an account can join; you can revoke the link at any time.

Under your account menu → **Server administration** you can instead allow everyone with an
email address at certain domains (e.g. your university's), or open sign-up completely.

**Email (optional).** Under **Server administration → Email**, enter your mail server's details
(for Gmail: `smtp.gmail.com`, port 465, your address and an
[app password](https://support.google.com/accounts/answer/185833)) and click **Save and send a
test**. RooTeX then sends invitations, confirms new accounts' addresses, handles "Forgot
password?" and tells people about replies to their comments. If people reach RooTeX through a
tunnel or a domain, set `PUBLIC_URL` to that address so the links in emails point to it.

## 4. Let people reach your computer

**Same Wi-Fi or office network.** Find your computer's address (System Settings → Wi-Fi →
Details → IP address, e.g. `192.168.1.23`) and share `http://192.168.1.23:3000`.

**From anywhere, in one command: Cloudflare quick tunnel.** No router, firewall or DNS settings
needed, and it gives you HTTPS.

```bash
brew install cloudflared
cloudflared tunnel --url http://localhost:3000
```

It prints an address like `https://some-random-words.trycloudflare.com`. Share that. Keep the
terminal open; the address changes every time you restart the tunnel. Don't add Cloudflare
Access rules or email restrictions to the tunnel unless you mean to: RooTeX already handles
sign-in, and an extra Access login in front of it will block your friends.

**A permanent address.** With a domain on Cloudflare (a few euros a year), a *named* tunnel
keeps the same address, e.g. `latex.yourname.org`. See Cloudflare's guide to
[creating a locally-managed tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/local-management/create-local-tunnel/).

**Privately, without exposing anything: Tailscale.** Everyone installs
[Tailscale](https://tailscale.com) and joins your tailnet; share
`http://<your-tailscale-name>:3000`.

## 5. Optional: grammar checking

Spelling works out of the box. For grammar, run LanguageTool next to RooTeX:

```bash
brew install languagetool
languagetool-server --port 8081 --allow-origin
```

Then **Server administration → Grammar and style checking → My own LanguageTool server →
`http://localhost:8081` → Save and test.** (Or pick the public LanguageTool service: no setup,
but text is sent to languagetool.org and the free tier is rate-limited.)

## 6. Backups and updates

**Backups.** RooTeX backs itself up once a day, while it runs: the database and every
project's files, comments and history go into `data/backups/<date>/`. Files that didn't change
are hard-linked to the previous backup, so each backup only takes the space of what changed.
It keeps every backup of the last week, then one a week for a month, then one a month for
half a year. **Server administration → Backups** lists them, makes one now, switches the daily
backup off, and downloads any backup as a `.zip`.

Backups on the same disk as the data protect you from mistakes, not from the disk dying. Point
`BACKUP_DIR` at another disk, or download a backup now and then:

```bash
BACKUP_DIR=/mnt/other-disk/rootex-backups npm start
```

With Docker, add a second volume and set the variable:

```yaml
    volumes:
      - ./data:/data
      - /mnt/other-disk/rootex-backups:/backups
    environment:
      BACKUP_DIR: /backups
```

**Restoring.** Stop RooTeX, then:

```bash
npm run restore                          # lists the backups
npm run restore -- 2026-12-18_031500     # restores one (a name, a folder or a downloaded .zip)
npm start
```

With Docker: `docker compose stop`, then `docker compose run --rm rootex npm run restore -- <name>`,
then `docker compose start`. What was there before is moved aside to `data/before-restore-<date>/`,
not deleted, so a restore can be undone.

**Moving projects.** Everyone can download all their projects at once (their name →
**Download all my projects**). To move one project to another RooTeX server with its comments
and history, use the project's menu → **Download for another RooTeX**, then **Import** the
`.rootex.zip` on the other server. Comments stay on the text they were about; people are matched
by email address.

Project files are plain `.tex`, `.bib` and image files under `data/projects/<id>/files/`, so you
can always get your work out even without RooTeX.

**Updating.**

```bash
git pull
npm install
npm run build
# then restart: Ctrl+C and npm start
```

Database changes are applied automatically on start.

## Troubleshooting

| Problem | What to do |
|---|---|
| `Cannot find package 'express'` | Run `npm install` in the `rootex` folder. |
| `cloudflared: command not found` | `brew install cloudflared`. |
| The PDF never appears | Check `latexmk -v` works in the terminal you started RooTeX from, then look at the **Issues** tab. |
| Friends get "Request failed (401)" | Usually an extra login in front of RooTeX (e.g. a Cloudflare Access rule). Run the tunnel without one. |
| "Blocked before reaching RooTeX" | Something between the browser and RooTeX (a proxy, VPN or firewall) answered instead. |
| Sign-in works locally but not through HTTPS | Leave `SECURE_COOKIES` unset unless *everyone* connects over HTTPS. |
