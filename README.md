# Nudge

**Household reminders, delivered.** A JavaScript desktop app for macOS, Windows, and Linux. It stays in your menu bar or system tray and lets you send short messages to your household’s computers over home Wi-Fi.

The interface uses a neutral sidebar, crisp white panels, compact corners, and blue actions. **New message** provides the composer and quick message templates; **Activity** shows sent and received messages with delivery status. Incoming reminders appear above other windows; click anywhere, click **Got it**, or press Escape to dismiss them. Nudge sends reminders — it does not turn off a computer or enforce a bedtime.

## Run it

Install [Node.js 24 LTS](https://nodejs.org/), then open a terminal in this folder:

```sh
npm install
npm start
```

No account, server, subscription, or cloud service is needed for household messaging. Internet is required to install dependencies, build the app, and check/download updates; everyday messages stay on your local network.

## In-app updates

Nudge now has **Check for updates → Download → Restart & update** in its title bar and Settings. It quietly checks after startup and every six hours, and installs only when you request a restart. Your household code and history are retained.

Follow [UPDATE_SETUP.md](UPDATE_SETUP.md) to create your GitHub repository and connect releases once. After setup, pushing code to `main` automatically builds and publishes a new version; no manual installer uploads are needed. Mac automatic updates require signed builds and the documented Apple signing/notarization credentials. Original 1.0.0 copies need one manual installation of the updater-enabled release.

## Connect two computers

1. Run or install Nudge on both computers. Keep them awake and on the same home Wi-Fi.
2. Name each computer, for example **Parent’s laptop** and **Alex’s computer**.
3. Copy the **household code** from one computer into Settings on the other, then save on both. Each first installation generates its own code, so this step matters. Case, spaces, and hyphens do not change a code.
4. The other computer should appear within a few seconds. Choose it, write a message with **1–99 words**, and click **Send message**. ⌘+Enter / Ctrl+Enter works too.
5. The note automatically appears on the receiving screen. Clicking anywhere, ×, Escape, Enter, or Space closes it. **Delivered** means the receiving app accepted and queued it; **Opened & dismissed** means someone closed its overlay, not proof they read it.

Use **Preview** to try the overlay on your own computer. It uses your current draft, or a bedtime example if your draft is empty, and does not add to your history.

Close the main window to keep receiving in the menu bar or system tray. Reopen Nudge from its tray menu. **Quit Nudge** stops receiving. If a tray is unavailable, minimize the regular window instead. Packaged macOS and Windows apps offer **Open at login**, disabled by default. macOS may require a signed app or registration through System Settings → General → Login Items. Linux users can add Nudge through their desktop’s Startup Applications settings.

## Make a downloadable app

For an installer on your current operating system:

```sh
npm run build
```

The result appears in `dist/`: macOS `.dmg` / `.zip`, Windows `.exe`, or Linux `.AppImage` / `.deb`. Build Windows installers on Windows and macOS installers on macOS. Both Intel and Apple Silicon Mac builds are available through the included GitHub workflow.

### Build with GitHub

1. Create a GitHub repository and upload this folder’s contents, including the `.github/workflows/build.yml` file. Don’t upload `node_modules/` or `dist/`.
2. In the repository, open **Actions → Build Nudge installers → Run workflow**. Alternatively, push a tag such as `v1.0.0`.
3. After the jobs pass, open the run and download the installer for each computer from **Artifacts**. Extract the downloaded artifact ZIP to find the installer. You must be signed into GitHub to download workflow artifacts; these are retained for 30 days.
4. This manual workflow produces unsigned/test artifacts. For signed Mac releases, public downloads, and automatic updates on future pushes, use the separate **Publish app update** workflow described in [UPDATE_SETUP.md](UPDATE_SETUP.md).

These builds are unsigned by default. macOS Gatekeeper and Windows SmartScreen may show a warning for an unsigned application. For public distribution, use an Apple Developer ID with notarization and a Windows signing certificate. See [Electron’s signing guide](https://www.electronjs.org/docs/latest/tutorial/code-signing) and [electron-builder signing configuration](https://www.electron.build/code-signing.html). On managed computers, installation and firewall access may require the administrator.

After your first successful `npm install`, commit the generated `package-lock.json`. You can then change the workflow’s install command to `npm ci` for repeatable dependency installs.

## Screen blur and displays

- **macOS:** Native vibrancy blurs the desktop behind the note, without taking screenshots or requesting screen recording access.
- **Windows 11 22H2+:** Native acrylic provides the screen backdrop effect where the system enables it. Older Windows versions or systems with transparency disabled show a translucent dimming layer.
- **Linux:** A soft translucent dimming layer. Compositor rules may affect transparency, focus, tray availability, and which window appears on top.

The note covers all connected displays. A click on any display closes that note everywhere. Multiple messages queue and appear one at a time. Notes still waiting when the app exits reappear at the next launch. Protected system screens, the lock screen, secure desktop prompts, some exclusive fullscreen applications, and OS policies may prevent an overlay from appearing above them. The app does not wake a sleeping computer or bypass system controls.

## If a computer doesn’t appear

- Check that the household codes match, incoming notes are enabled, both computers are awake, and Nudge is running on each.
- Allow Nudge through the firewall **on your private/home network**. Automatic discovery uses **UDP 43761**; messaging uses **TCP 43762**, or an available port if that one is busy.
- Guest Wi-Fi, client isolation, a VPN, and some mesh/router configurations can prevent local devices from reaching each other. Use the regular home network with communication between devices enabled.
- In **Settings → Connection help & manual setup**, find the other computer’s address (for example `192.168.1.20:43762`) and enter it into Nudge on this computer. Manual connections are remembered during the current run and probed periodically. If an address changes or you restart, connect again or use automatic discovery.
- Keep both computers’ clocks accurate. Encrypted packets older than one minute are rejected.
- Delivery is immediate while the receiver is awake and running Nudge. There is no offline relay. Failed notes remain in your local history and the draft stays in place so you can send again.

## Privacy and technical notes

- Discovery, messages, and acknowledgements use **AES-256-GCM authenticated encryption**, with a key derived from the shared household code using scrypt. Anyone who has that code can join the household; use the generated random code or a strong unique one, and change it on all computers if it is shared outside the family.
- No remote web content, analytics, or cloud message relay. The main process contacts GitHub Releases for app update checks and downloads; your notes and household code are not sent to GitHub. LAN messaging accepts IPv4 private and link-local addresses; internet message destinations are rejected. IPv6-only networks are not supported in this version.
- Electron renderers use sandboxing, context isolation, disabled Node integration, a restrictive content security policy, validated IPC origins, and text-only message rendering.
- Settings and the latest 80 notes are stored locally in `nudge.json` under Electron’s user data folder: `~/Library/Application Support/Nudge` on macOS, `%APPDATA%/Nudge` on Windows, and `~/.config/Nudge` on Linux (or the system’s configured equivalent). Household codes and history are **not encrypted at rest**; protect your computer account. Unix file permissions restrict the saved file to its owner.
- Incoming notes can be paused in Settings or the tray menu. Note history can be cleared on each computer independently.

## Project layout

```text
src/main.js                 Desktop lifecycle, tray, windows, IPC, note queue
src/preload.js              Narrow settings/composer bridge
src/overlay-preload.js      Dismiss-only bridge for incoming notes
src/network.js              Encrypted discovery and local delivery
src/protocol.js             Encryption, word limits, input validation
src/store.js                Atomic local settings and history persistence
src/updates.js              Update lifecycle, progress, and explicit installation
src/renderer/               Interface, styles, and note overlay
assets/                     Original app and tray artwork
test/                       Protocol, network integration, and persistence tests
.github/workflows/build.yml Installer builds for macOS, Windows, and Linux
.github/workflows/release.yml Automated signed Mac / Windows / Linux releases
electron-builder.config.cjs Update feed and release signing configuration
UPDATE_SETUP.md             One-time repository, signing, and release setup
```

## Check the code

```sh
npm run check
npm test
```

The tests use Node’s built-in test runner and no test dependencies. The integration tests open local HTTP and UDP sockets, so run them in an environment that permits local networking.

For protocol, persistence, and encrypted request/response tests without opening network sockets, run `npm run test:unit`.

## License

[MIT](LICENSE)
