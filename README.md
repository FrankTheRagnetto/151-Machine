# The 151 Machine

A self-hosted command center for Claude Code: your own PC runs the sessions, and you follow, start and answer them from a phone or a browser. Nothing goes through a third-party server.

Part of The 151 Universe family of apps.

## Download

Version 1.30.4, from the [latest release](https://github.com/FrankTheRagnetto/151-Machine/releases/latest):

- **Windows (10 or 11, x64)**: [151-machine-windows-setup.exe](https://github.com/FrankTheRagnetto/151-Machine/releases/latest/download/151-machine-windows-setup.exe) – run it: it installs for you only, without administrator rights, and opens. The first start installs Claude Code if it is missing, lets you sign in to it, and fetches the Claude Agent SDK. The installer is not signed, so Windows may say «Windows protected your PC»: «More info», then «Run anyway». Updates arrive by themselves when you close the app.
- **Linux (x64)**: [151-machine-1.30.4-linux-x64.tar.gz](https://github.com/FrankTheRagnetto/151-Machine/releases/latest/download/151-machine-1.30.4-linux-x64.tar.gz) – unpack it and run `./start.sh`. It needs Claude Code installed and signed in on the PC. The Claude Agent SDK is not bundled (its license does not allow it): on the first start `start.sh` fetches it with npm, so Node.js 20+ must be there.
- **Android**: [151-machine-1.30.4.apk](https://github.com/FrankTheRagnetto/151-Machine/releases/latest/download/151-machine-1.30.4.apk)

**Android** – download the APK on the phone, open it and allow your browser to install apps when Android asks. If you already have a copy of this app that you built yourself, uninstall it first: Android does not update an app signed with a different key. Release APKs are signed with the certificate SHA-256 `BA:F6:6C:75:55:C0:EE:8A:72:ED:FF:86:93:2B:78:A5:97:37:A5:8E:F8:B0:FE:D2:27:D2:D9:D6:8C:64:8F:B1` (`apksigner verify --print-certs <file>.apk`).

Every release lists the SHA-256 of its files in its notes.

<img src="docs/screenshots/machine-linux.png" alt="The desktop window on a fresh Linux PC" width="720">

*The desktop window on a fresh Linux PC.*

## First start on the phone

The app asks «Where is your PC?». Write the Tailscale name of the PC that runs The 151 Machine (for example `my-pc` or `my-pc.tail1234.ts.net`) or its `100.x` address; port 3170 is assumed unless you add another (`my-pc:3171`). Tailscale must be on, on the phone and on the PC.

- Only Tailscale addresses are accepted: any other site or a home-network address is refused.
- The address is saved on the phone only after The 151 Machine answered there, and it is asked once.
- To change it later: when the PC does not answer, the page shows «PC not reachable» with the button «Change the PC address».

## Known limits

- On Windows the app answers only on the PC itself: the phone app and dictation need the PC side on Linux. Closing the window stops the sessions; they pick up again at the next start.
- No macOS version.

## What it does
- **Sessions** – start Claude Code sessions (through the Claude Agent SDK) on your PC, watch them stream, reply, stop background work, pick the model.
- **Phone** – an Android app (Capacitor, `app/`) that loads the page served by your PC over your private network (Tailscale); a browser works too.
- **Dictation** – optional speech-to-text on the PC (`whisper-service/`, faster-whisper, local only).
- **Plugins** – small extras in `plugins/` (quick actions, notifications, code blocks, super agents, updates…).
- **Your agents** – every slash command you keep in `~/.claude/commands/` (one `.md` file each) shows up as an agent you can open from the app; the list is read from that folder every time, so nothing has to be configured here.

## Run
Requirements: Node 20+, Claude Code installed and signed in on the PC, Tailscale to reach it from the phone. Python 3 + faster-whisper only for dictation.

```
npm install
npm start          # http://127.0.0.1:3170
```

`ecosystem.linux.config.js` runs the server, the session host and dictation under pm2. The server answers only on loopback and on your Tailscale network.

## Security
- **There is no password.** Anyone who can reach the server gets full control of your PC: they can run any command in a shell and start Claude Code sessions that act without asking.
- The server answers only on the PC itself and on your Tailscale network, so **every device on your Tailscale network is fully trusted**.
- Keep it that way: don't share devices from other people into your Tailscale network, or use a [Tailscale access rule (ACL)](https://tailscale.com/kb/1018/acls) so that only your own devices can reach port 3170. Remove a lost phone from Tailscale right away.

## Build the Windows installer
`.github/workflows/windows.yml` builds it on a Windows runner, installs it and walks through a first start with the real Claude Code against a fake API (`windows/prova.mjs`). The recipe is `windows/electron-builder.yml`. Sessions and settings live in `%APPDATA%\the-151-machine`, away from the app's own folder.

## Tests
`npm run test:pure` runs every test that needs no server; `npm run test:instance` starts a throwaway copy of the server on a free port (empty home, made-up secrets) and runs the whole suite against it.

Code comments are in Italian.

## License
MIT (see `LICENSE`); see also `ACCEPTABLE_USE.md`. Dependencies are fetched by npm under their own licenses.

A personal project, shared as is: no support, but issues are welcome.
