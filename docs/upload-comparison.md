# Compare upload quality

[Issue #95](https://github.com/asunoaim/clip2short/issues/95) asks whether changing the MP4 timing information or giving video more data helps fast motion survive an upload. You can compare two existing files or generate three test clips. Both checks run locally and leave the editor settings alone.

## Compare two existing files

Follow the [Windows build setup](build.md). Use the original export and the processed copy from before upload. A messaging app may compress a video again, so transfer both files in a ZIP or as original files.

Run this from the project root with Node.js 24.2 or newer and the bundled FFmpeg tools.

```powershell
node scripts/compare-exports.mts original.mp4 processed.mp4
```

The command reads two short MP4 files up to 256 MiB each, with one video track and at most one audio track. It prints a JSON report. Keep reports and test footage local.

- **Structure** lists changed MP4 sections, also called boxes or atoms. For example, `mdhd` holds the track clock and duration, `stts` records sample durations, and `mdat` holds media data. The tool treats complex sections such as sample descriptions (`stsd`) as a single unit. It numbers repeated boxes in file order.
- **Video and audio** each show the track properties and packet count. Compare the compressed data (`samePacketBytes`), decoder settings (`sameCodecHeader`) and resulting pixels or audio samples (`sameDecodedBytes`) separately. A difference in compressed bytes alone does not establish a loss of quality. A missing track appears as `null`.
- **Timing** compares the playback time, decoding time and duration of each packet to the microsecond reported by FFprobe. Missing timing data gives `null`. The report also checks where the video stores keyframes, the frames that can start a new decoding sequence.

## Make the clips

Run this in PowerShell after the same setup.

```powershell
$env:C2S_UPLOAD_COMPARISON = '1'
try { npm test -- upload-comparison --silent=false }
finally { Remove-Item Env:C2S_UPLOAD_COMPARISON }
```

Each run creates a new `upload-` folder under `tmp-ui-check`. Use the newest one after the test passes. A completed run includes `results.json`. If a later step fails, the standard export stays in its own file.

The eight-second recording has a fine grid, a small score and a white flash timed to a tone every second. The grid pans from second 2 to second 6. The test uses the app's Fill frame export at 1080 × 1920 and 60 frames per second with software compression.

- **standard.mp4** uses Recommended. The test supplies no source data rate, so at 60 frames per second the current target is 16 megabits per second (Mbps).
- **repacked.mp4** copies the standard export's compressed video and sound. It counts video time in 90,000 ticks per second. The test checks that only the video clock and sample timing boxes change. A plain copy can also rewrite the declared data rates, so this test sets them explicitly. The compressed packets, decoded picture and sound, and playback times must match the standard file.
- **higher.mp4** targets 20 Mbps from the same original. This changes the budget for the whole clip. The test measures how much data the moving section actually gets. It checks that frame times and audio match the standard export.

## Local results

One run with the bundled Windows FFmpeg build under Wine produced these results. Wine runs Windows programs on Linux. All three files contained 480 frames and identical audio.

| File | Size (MB) | Video during pan (Mbps) | Pixel error |
| --- | ---: | ---: | ---: |
| Standard | 15.83 | 16.05 | 33.10 |
| Repacked | 15.83 | 16.05 | 33.10 |
| Higher | 19.42 | 19.45 | 23.56 |

The error column measures the average squared difference between exported pixels and the same crop before compression during the pan. Lower means a closer match. The repacked file shares the standard result because the compressed frames are identical. These numbers cannot predict what a platform will deliver.

## Check each platform separately

- **TikTok.** Start with the timing change. [TikTok's posting API requirements](https://developers.tiktok.com/docs/en/content-posting-api-media-requirements) recommend MP4 and H.264 and allow 60 frames per second. They give no reason to assume that changing the video clock improves playback.
- **Instagram Reels.** Test the normal app upload path with the same quality settings for every clip. [Meta's publishing API](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api?entity=request-23987686-ab559ffb-8e2c-4b0a-b43a-5737b6d2f672) lists a 25 Mbps video maximum and 128 kilobits per second for audio. Clip2Short targets 192 kilobits per second for audio. Record the upload route because the API and app can differ.
- **YouTube Shorts.** Include a separate 12 Mbps export alongside Recommended. [YouTube's upload guide](https://support.google.com/youtube/answer/1722171?hl=en) recommends 12 Mbps for ordinary 1080p video at 60 frames per second. Wait for high-resolution processing to finish.

Use approved test accounts and footage. Keep the upload route, privacy, playback device, connection and player settings fixed. Skip in-app edits. Watch the processed clips in a different order on a second run with fresh uploads. Repeat with representative gameplay before enabling any preset.

For each run, record the platform, date, file, playback resolution and frame rate when available. Check grid edges, score readability, missed frames and whether flashes line up with tones. Mark unavailable measurements as unknown. Keep the standard export unless repeated viewer-side comparisons show a benefit without a new playback or sync problem.
