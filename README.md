# claude-kit

Run several Claude Desktop accounts side by side on one Windows PC, each with its own sign-in, its own look and its own updates. It also gives
Claude Desktop themes that cover the whole window.

It works whether or not Claude is already installed: if it is missing, the installer sets up Anthropic's own signed copy for you.

Nothing here needs administrator rights, stores or prints your sign-in tokens, or touches your sessions. The only network use is when you install or
update: the kit then contacts Anthropic's update and download servers. Nothing is sent anywhere else, and the GitHub mark in the theme panel is
an ordinary link that opens only when you click it. `claude-usage` reads only the token counts in your local session files and shows them locally.

## Install

1. Get the kit: download the ZIP from the Releases page (or use **Code > Download ZIP**), or `git clone` this repository. Unzip it anywhere.
2. Double-click **Install.cmd** and answer the questions. The defaults are safe, and each optional piece is explained when it is asked.
3. If Claude Desktop is not installed, say yes to the "own build" step. It downloads about 320 MB from Anthropic and checks the signature.
4. Open a **new** terminal window. Start your profile from the desktop shortcut "Claude - <Name>" and sign in once.

Preview without changing anything: `powershell -ExecutionPolicy Bypass -File Install-ClaudeKit.ps1 -DryRun`
Install everything recommended without questions: `Install.cmd -Yes`
Remove it again: `Install.cmd -Uninstall` (your profiles, sign-ins and sessions stay). To remove only the themes and keep everything else: `claude-theme-remove` (see below). Files the installer replaces are first saved in `~\.local\bin\kit-backup\`.

Node.js is optional: only `claude-doctor` and `claude-usage` use it.

## What you get

| Command | What it does |
|---|---|
| `claude-desktop-profile add <name>` | Creates a profile (its own data folder, so its own sign-in) and a desktop shortcut "Claude - <Name>" with a generated icon. |
| `claude-desktop-profile list` / `desktop <name>` | Lists profiles / starts one. |
| `claude-app-unpack <name>` | Runs ONE profile on its own, current Claude Desktop build, unpacked from Anthropic's signed package (verified, no admin). `-NoRestart` registers the new build without touching the open window. Profiles on their own build then keep themselves up to date (see below). |
| `claude-update [name\|all] [-Check]` | Brings profiles to the newest version and tells you when a newer build exists. |
| `claude-doctor` | Checks everything and explains problems. `-Fix` repairs the safe ones. Read-only by default. |
| `claude-usage` / `claude-usage html` | Token usage per profile: today, 7 days, 30 days, all time. `html` opens a dashboard. |
| Theme picker | Type `/backdrop` in a Code session (see below). |
| Chat mods | `cache-keeper`, `goal-meter` and `collision-guard`, installed into every profile (see "Chat mods" below). |
| `claude-theme-remove` | Takes the theme system out and keeps Claude as Anthropic ships it. `-DryRun` shows what it would do, `-Yes` skips the question. The kit installer can bring themes back. |
| `claude-app-theme <name>` | Paints your theme over the whole window of a profile that runs its own build. Applied automatically by `claude-app-unpack`. `-Status` shows if it is on, `-Remove` restores the original files exactly. |
| Optional: sign-in router | When a login page says "open Claude", the link goes to the profile that is waiting. |
| Optional: keeper | If an update restarts Claude Desktop as a blank window, it closes it and reopens your profiles. |
| Start Menu entries | Every profile gets "Claude - <Name>" in the Start Menu, so typing its name in Windows search opens it. The installer can also move the plain "Claude" entry (it opens the default profile and comes back with every update) out of the Start Menu; the keeper keeps it out. Nothing is deleted, the file is in `~\.local\claude-kit\hidden-shortcuts`. |
| Optional: weekly check | `claude-doctor` every Monday (read-only). The result is written to `%LOCALAPPDATA%\claude-uri-router\doctor-weekly.log`. |

## Themes

Type `/backdrop` in a Code session. A panel opens with:

- a gallery of 22 ready-made themes (aurora, starfield, blueprint, flowers, ferns, banknote engraving, contour map, constellations, tumbling blocks,
  bubbles, mandala and more), a light/dark filter and "Surprise me";
- **Claude dark** and **Claude light** at the end of the gallery: Claude's own look, so you can go back to the default without removing anything.
- **+ Create your own** and **Edit this theme**: brightness, contrast, color strength, pattern, pattern amount and strength, colors, glass blur and
  panel opacity, as click-bars (click a tick, or use - and +). Every change is applied to the window instantly;
- **My themes**, where you keep your own favourites.

- **Live effect**: a calm, clearly visible movement of the background (Drift, Zoom or Sway) at three speeds (Slow, Calm, Lively). Every ready-made theme starts with the one that suits it; choose **Still** for a plain picture. It moves in a few small steps per second, pauses when the window is not in front, and uses a few percent of one processor core while it runs (nothing while Still).
- **Your own picture**: in the editor, **Choose a picture** lists the images of a folder (png, jpg, webp, avif, gif, bmp) and you click one, or you paste a full path. **Picture fit** works like the Windows wallpaper modes: Fill, Fit, Stretch, Tile and Center. Pictures over 2560 px wide are resized once (except Tile and Center, which keep the real size). Nothing leaves your PC.
- **Colors by name**: background and accent colors are picked from a list (Midnight, Coral, Teal, ...) with a swatch; "Type a color code" is there for anyone who wants an exact color.
- The editor adapts to the width of the panel: bars get fewer ticks in a narrow panel, down to just - and +.

Your choice is kept when Claude is closed and opened again, and it applies to every session. You can also type it: `/backdrop <name>`,
`/backdrop custom bg=#101820 accent=#ff6b6b pattern=scribbles`, `/backdrop adjust brightness=1.2`, `/backdrop off`.

Live effects and your own pictures are drawn by the whole-window theme layer below; the built-in in-chat backdrop shows the still pattern.

### The whole-window theme, and what it changes

Claude Desktop by itself only themes the chat area. For a profile that runs its own build, `claude-app-theme` adds a small piece of code at the top
of that build's launcher script. It reads the theme the `backdrop-themes` mod saves and paints it behind the whole window, sidebar and top bar
included, in every session, and keeps text readable on light and dark themes.

- It only ever changes a profile's own unpacked build (the folder `App-<version>\app`). The shared Claude install and the Windows package are never
  touched, and other profiles are unaffected.
- That build's `Claude.exe` is edited so the app accepts the changed file, so Windows no longer shows Anthropic's signature on that one file.
  `claude-app-unpack <name> -Force` brings back a pristine build at any time.
- A pristine copy of the original `app.asar` is kept next to it (`app.asar.orig-kit`). If a Claude version is not recognised, nothing is changed and
  the in-chat theme is used instead.
- To switch the layer off without removing anything, create an empty file named `disable` in the folder `theme` inside the profile's data folder.

## Token usage on the home screen

Profiles on their own build get a small **Usage** card on the home screen, under the shortcuts and as wide as the prompt box: tokens used **today, in the last 7 days, in the last 30 days and all time**, a bar for each of the last 30 days (hover a bar for the day), and the change against yesterday and the week before. One number counts everything Claude read and wrote, including cached context that was read again.

- **It follows the signed-in account.** The card asks the page which account it is and counts the sessions of that account in **every profile on this PC** (one account is often signed in in several profiles, so the totals are the account's, not one profile's). "All time" runs from the first session of that account found on this PC. Terminal sessions are not attributed to an account and are not counted, and usage on other devices or on the web cannot be seen from here. Sign out, sign in with another account, or switch: the numbers change with it, never carried over.
- **It fits the window.** When the open card (about 275 px tall) does not fit under the shortcuts, it shows one line with the four totals; the arrow then opens the full card as a floating panel (click outside it or press Esc to close). With room it opens in place. The arrow remembers your choice to keep it collapsed.
- **Cost:** the counting runs in a separate low-priority process, only for what changed since last time (it shares its cache with `claude-usage`), and only while the home screen is showing. Nothing is sent anywhere; the card reads token counts, dates and model names from your own session files, never message text.
- **Never the wrong account:** if the page cannot say which account is signed in, the card shows nothing (it never falls back to another account's numbers). Numbers are handed to the page as data, not as code.
- **Off switches, live:** create an empty file named `disable` in the profile's `theme` folder to switch the whole theme layer off, or `no-usage-card` to hide just the card; both act within a second, and deleting the file brings it back. (Older copies of the layer notice them at the next theme change.) The `theme` folder is inside the profile's data folder. Removing the themes (`claude-theme-remove`) removes the card too.

## Updates for profiles on their own build

Every time you start a profile that runs its own build (from its shortcut or with `claude-desktop-profile desktop <name>`), the kit looks in the background, at most every 6 hours, whether Anthropic has published a newer Claude Desktop. It never slows the start and does nothing without a network. If there is a newer one it:

1. downloads it and checks Anthropic's signature (a bad package is deleted unrun),
2. unpacks it into the shared builds folder (one copy for all your profiles) and applies the theme layer,
3. points the profile at it, so the next start already uses it,
4. and, if the profile is open, waits until it has been idle for a minute or two and then restarts it onto the new build. It quits the normal way (the same as the tray's Quit), so it can save its sign-in; it is only ended by force if it does not answer for 30 seconds. If you close it yourself in the meantime it simply starts on the new build next time.

The previous build stays on disk for rollback. `CLAUDE_KIT_NO_AUTOUPDATE=1` switches the check off. Profiles on the shared install (no own build) are updated by `claude-update` as before and are never touched by this.

Why the care about closing: Claude refreshes its sign-in token in the background. Ending the app with a force-kill at that moment can lose the new token, and the next start then asks you to sign in again. The kit's own tools therefore never force-kill a profile that can still quit.

## Keeping Claude Desktop from restarting mid-work (optional, one admin command)

Claude Desktop updates itself and can quit and restart after an idle moment, ending a running session. To turn only that off, run once in an
**administrator** PowerShell:

```powershell
New-Item -Path HKLM:\SOFTWARE\Policies\Claude -Force; New-ItemProperty HKLM:\SOFTWARE\Policies\Claude -Name disableAutoUpdates -PropertyType DWord -Value 1 -Force
```

Undo: `Remove-ItemProperty HKLM:\SOFTWARE\Policies\Claude -Name disableAutoUpdates`.

## Chat mods

Three small mods for Code sessions, installed by the kit installer (one question, default yes) into every profile, and into profiles you create later. They are separate from the themes.

- **cache-keeper** keeps a long chat's prompt cache warm while you take a break, by itself. Re-reading a big chat from cold costs several times what a short keep-alive costs, so it sends a tiny hidden keep-alive only when that is cheaper, learns how long your breaks usually are, and stops near your usage limits. The keep-alives never appear in the chat. `/keepwarm status` shows what it did and a running estimate of what it saved (an estimate from Anthropic's published price ratios, not a bill), `/keepwarm off` and `/keepwarm on` switch it, `/keepwarm <minutes>` sets a longest wait, `/keepwarm auto` goes back to learning.
- **goal-meter** shows a progress bar above the prompt while a `/goal` runs: tasks done, percent and time (a time estimate appears after two finished tasks).
- **collision-guard** asks before Edit or Write changes a file that another chat of the same profile edited in the last 30 minutes. Chats of different profiles do not see each other. If the guard itself fails it lets your edit through; if it needs to ask and nobody can answer (an unattended run) it refuses that one edit.

Each one only watches or adds to a session; none changes your prompts, tool calls or results. Remove them with `Install.cmd -Uninstall`.

## Removing the themes

`claude-theme-remove` (or `Install.cmd -RemoveThemes`) puts every profile's own Claude Desktop copy back to Anthropic's original files, removes the `/backdrop` picker from every profile, forgets the saved theme and stops `claude-app-unpack` from adding the layer again. Close a profile's Claude window first; if one is still open the command says which and you run it again. Profiles, sign-ins, sessions and the kit's other tools are not touched. To bring themes back, run the kit installer again and accept the theme picker.

## Why Claude sometimes asks you to sign in again

Things the kit cannot change: Anthropic's servers can ask for a fresh sign-in when the last one is "too old", and a refresh token can be rejected after a long time offline. Things worth checking on your PC: the Windows clock must be in sync (the Windows Time service stopped, or a clock that is a minute or more off, makes token timing go wrong: `w32tm /query /status`), Claude should be quit from the tray or by its window rather than by a crash or a Windows shutdown, and the Start Menu entry `Claude` that a newer Claude build writes itself opens the default profile, not yours: start your profiles from their own shortcuts.

## Known limits

- `claude-app-theme` edits a private copy of the Claude Desktop app that belongs to one profile (never the shared install) and keeps the original beside it; `claude-app-theme <name> -Remove` (with that profile closed) restores the original files exactly.
- Backdrop themes need a Claude Desktop that supports them (newer than 5.1231.2). Text and button colors also need Claude Code 2.1.324 or newer.
- Profiles on their own build don't register the `claude://` handler; with the sign-in router installed, links still reach them.
- A Windows sleep can make the first sign-in refresh fail for a minute. If your DNS has a slow first server, set a fast one first
  (`claude-doctor` tells you the exact command).
- If something breaks, run `claude-doctor` and read the `[warn]` / `[FAIL]` lines. Each one says what to do.

## About this project

Parts of this were written with the help of AI tools. I tested it as far as I could, but some things may be rough or have slipped through, so
please open an issue if you find a bug or something that doesn't behave.

Not affiliated with Anthropic. Claude is a trademark of its owner.
