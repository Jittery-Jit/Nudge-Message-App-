# Set up Nudge updates once

After setup, the routine is: **change the code → commit and push to GitHub → wait for the release build**. Your household then uses **Check for updates → Download → Restart & update** inside Nudge. No one needs to download a ZIP or replace the application for each future release.

An edit that only exists on your computer is not published to other computers. Push the changes when you want to release them. The workflow automatically assigns a newer version and publishes only after all three operating-system builds succeed.

## 1. Put this existing folder on GitHub

You can use [GitHub Desktop](https://desktop.github.com/) to avoid terminal sign-in and Git commands. Use a **public** repository for this setup: installed apps read public GitHub Releases without a token. A private repository needs a different authenticated update service; do not put a personal GitHub token in the app.

1. Sign in to GitHub Desktop.
2. Choose **File → Add Local Repository** and select `Desktop/MessageApp`.
3. Since the folder is not a Git repository yet, choose the offered **create a repository here** link. Use the existing folder: the repository name is `MessageApp` and its parent path is your Desktop. Do not create a separate empty folder or replace existing files. The README, license, and `.gitignore` are already present, so leave their initialization options off.
4. Review the Changes list. Source files and `.github/workflows/` should be included. `node_modules`, `dist`, local certificates, and the source ZIP should not be included.
5. If changes are waiting to be committed, enter **Add Nudge with in-app updates** and click **Commit to main**. Use `main` as the branch name; if necessary, rename the current branch through **Branch → Rename**.
6. Click **Publish repository**. Name the GitHub repository `nudge` (the remote name may differ from the local folder name), uncheck **Keep this code private**, and publish it.
7. Open the repository on GitHub. Copy its URL, such as `https://github.com/your-name/nudge`.

GitHub’s [existing-project guide](https://docs.github.com/en/desktop/adding-and-cloning-repositories/adding-an-existing-project-to-github-using-github-desktop?platform=mac) explains this process too.

## 2. Connect local builds to that repository

Open Terminal and run these commands, replacing the example URL with the real one:

```sh
cd ~/Desktop/MessageApp
npm install
npm run configure-updates -- https://github.com/your-name/nudge
```

`npm install` adds the new updater dependency and refreshes `package-lock.json`. The configure command saves the release location in `package.json`. It does not create an account, upload your files, or publish a release.

Commit the changed `package.json` and `package-lock.json` using GitHub Desktop and click **Push origin**.

GitHub builds automatically use the repository in which the workflow is running, so their update feeds are connected even before the local configure command. The configure command matters for installers you build on your Mac using `npm run build`.

## 3. Set up signed Mac releases

**macOS in-app updates require code signing.** The supported setup uses a **Developer ID Application** certificate and Apple notarization. That generally requires a paid Apple Developer Program membership. The app can still run and send notes without it, but the Mac update release workflow deliberately stops rather than publishing an unsigned Mac update.

Official references: [Apple Developer ID certificates](https://developer.apple.com/help/account/certificates/create-developer-id-certificates), [electron-builder auto updates](https://www.electron.build/v26/docs/features/auto-update/), and [notarization setup](https://www.electron.build/v26/docs/notarization/).

1. Obtain a **Developer ID Application** certificate through your Apple Developer account. Install it in your Mac’s Keychain together with its private key. This is the Application certificate, not a Developer ID Installer certificate.
2. In Keychain Access, find it under **My Certificates**, expand it to confirm the private key is present, and export the certificate and private key as a password-protected `.p12` file. Choose an export password. Keep the file outside the MessageApp folder.
3. Convert it to a single-line Base64 value on your Mac and copy that value to the clipboard. For example, if you saved it at the following path:

   ```sh
   base64 < ~/Desktop/Nudge-signing.p12 | tr -d '\n' | pbcopy
   ```

4. At [account.apple.com](https://account.apple.com/), create an **app-specific password** for notarization. Use your Apple Developer account email as the Apple ID. Find your **Team ID** in your developer membership details.
5. In your GitHub repository, go to **Settings → Secrets and variables → Actions → New repository secret**. Add these five secrets, one at a time:

   | Secret name | Value |
   | --- | --- |
   | `MAC_CERTIFICATE` | The single-line Base64 `.p12` value |
   | `MAC_CERTIFICATE_PASSWORD` | The password you chose when exporting the `.p12` |
   | `APPLE_ID` | Your Apple Developer account email |
   | `APPLE_APP_SPECIFIC_PASSWORD` | The app-specific password for notarization |
   | `APPLE_TEAM_ID` | Your Apple Developer Team ID |

Do not paste these credentials into source files, commits, issue comments, or chat. The workflow reads them from GitHub Actions secrets. It imports the signing identity on the build runner and asks Apple to notarize the application.

The ordinary **Build Nudge installers** workflow remains available for unsigned local/testing installers. Those installers are different from the signed releases used for Mac automatic updates. Windows releases currently use the existing unsigned NSIS installer; a Windows signing certificate can be added separately for public distribution. Linux in-app updating is supported for the AppImage edition; `.deb` users install newer packages manually.

## 4. Publish and install the first connected version

1. On GitHub, open **Actions → Publish app update → Run workflow**, select `main`, and run it. It also starts automatically when code is pushed to `main`.
2. If the first run failed before the secrets were added, that is expected: it identifies the missing secret. Start a new workflow run after setup. Nothing is published from a failed build.
3. Wait for **prepare**, the three **Build … update** jobs, and **publish** to finish successfully. Signing and notarization may take several minutes. The workflow builds one universal Mac application for both Apple Silicon and Intel, avoiding competing Mac update manifests.
4. Open your repository’s **Releases** page. Download the new universal Mac `.dmg`, Windows setup `.exe`, or Linux `.AppImage` for each computer.
5. Quit the old Nudge copy and install the new version once. On macOS, install it in **Applications**, replacing the old copy; do not run it directly from the mounted `.dmg`. This first manual installation is necessary because the original 1.0.0 app has no updater. Keep the same app name and identity. Its settings and note history are stored separately and are retained.

## 5. Release later changes

1. Edit the source in the same MessageApp folder.
2. In GitHub Desktop, review the changes, enter a brief commit summary, click **Commit to main**, and click **Push origin**.
3. GitHub automatically builds, signs the Mac copy, notarizes it, generates update manifests, and publishes the complete release. You do not need to run `npm run build`, create tags, or upload installers yourself.
4. In installed copies of Nudge, click **Check for updates**, then **Download**, then **Restart & update**. The app also checks quietly after startup and every six hours, but downloading and installing remain your choice.

For this source version, workflow run 1 releases `1.1.1`, run 2 releases `1.1.2`, and so on. Failed runs may leave gaps, which is harmless. Re-running the same workflow run retains its version; an already published version is not overwritten. Do not reset the workflow run counter. If you later need to change the version series, increase the major or minor version in `package.json`.

Changes only to Markdown, LICENSE, or ZIP files do not trigger a new app release. You can still use **Run workflow** manually. Each release is assembled as a draft and made public only after its installers and `latest*.yml` update manifests are uploaded successfully. Keep those manifests, ZIPs, installers, and blockmaps attached to the release: the app needs them.

## Troubleshooting

- **Update setup needed:** This installed copy was built without an update feed. Configure its repository and install a newly built connected copy once.
- **No published update is available yet:** Publish the first successful release. Draft releases are not visible to the app.
- **Couldn’t reach the update service:** Check internet access; messaging on your home Wi-Fi can continue independently. GitHub may rate-limit frequent requests.
- **This update could not be verified:** Do not remove signature checks. Check the signing certificate and release files; use the same signing identity across Mac releases.
- **An older version is reported as current:** Make sure you pushed code changes to `main`, the release run succeeded, and the new release is published with a higher version. Uncommitted local edits do not reach installed apps.
- **A private repository was created accidentally:** This configuration assumes public releases. Either choose a public repository you intend to share, or arrange a separate authenticated update service. Do not bundle a GitHub token in distributed apps.
- **The release run is red:** Open the failing job. The setup check reports missing signing secrets explicitly. No release is made public unless every required build succeeds.

The added dependency still needs to be installed with `npm install` on your machine. The development environment used to implement this feature could not access npm or execute a real signed-release update, so validate a full update by installing one release, pushing a small follow-up change, and using the button to install the next release.
