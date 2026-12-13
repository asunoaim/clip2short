# Install Clip2Short on Windows 11

Download `Clip2Short-Setup-0.2.0-x64.exe` and `SHA256SUMS.txt` from the [0.2.0 release](https://github.com/asunoaim/clip2short/releases/tag/v0.2.0). The ZIP and TAR files on GitHub contain source code. You only need the EXE to install the app.

## Check the installer

This installer has no digital signature. To check that your copy matches the release, open PowerShell in your download folder and run the following command.

```powershell
Get-FileHash .\Clip2Short-Setup-0.2.0-x64.exe -Algorithm SHA256
```

Compare the full hash with the one in `SHA256SUMS.txt`. Uppercase and lowercase letters mean the same thing. If the values differ, delete that copy and download the installer again. A matching hash checks the file contents. It does not verify the publisher's identity.

Run the installer and choose a destination. Open Clip2Short from the Start menu.

## Check for updates

Clip2Short checks GitHub in the background when it starts. A prompt appears only if a newer stable version is available. Select **Update and restart** to download the Windows installer, verify its size and checksum, install the update and reopen the app. Windows may ask for permission.

Select **Later** to dismiss the prompt for that version. A newer release can still show a prompt. **Update available** stays in the title bar so you can reopen it. To check manually, select **Check for updates** beside the keyboard shortcuts button. In a narrow editor window, look for the circular arrows.

Versions 0.1.0 and 0.2.0 need one manual upgrade to a release with this button. Source builds can check for updates and open **Download and release notes**. Only installed copies can run the installer. If GitHub pauses update checks, the app shows the next check time when GitHub provides it. You can still open the download page.

## What stays on your PC

Clip2Short reads your recording and creates a local preview. It keeps recent previews, audio analysis and thumbnails so clips can reopen faster. The library stores file paths and saved edits locally. Local error logs can include file names and paths.

If you enable captions, Clip2Short downloads speech models from Hugging Face and checks their contents before use. Clip2Short includes the 0.9 MB detector for microphone selection and pause scans. If it is missing, a pause scan can download it separately. The downloads send a request to the model host. Your audio, video and transcript stay on your PC.

Clip2Short keeps app data when you uninstall. If you plan to remove it manually, save any presets or edits you still need first.

## If something goes wrong

- **The mic sounds doubled.** Listen to one track at a time. An OBS mix can already contain the mic. Mute the duplicate before exporting.
- **The camera suggestion is wrong.** Dismiss it, choose a camera layout and drag the camera box over the source.
- **The export folder is unavailable.** Open **Advanced Export** and pick a writable folder or reset the destination to the recording's folder.

[Report a problem](https://github.com/asunoaim/clip2short/issues/new/choose) with the app version and steps that reproduce it. Anyone can read public issues. Remove account names, full paths and private clip titles before posting.
