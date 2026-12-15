# <img src="build/icon.png" width="36" height="36" align="absmiddle" alt=""> Clip2Short

Turn widescreen gameplay into vertical clips for Shorts, Reels or TikTok. Keep your facecam in frame, balance your mic and game audio, and add captions. Your recordings stay on your computer. Exports have no watermark.

**[Download Clip2Short](https://github.com/asunoaim/clip2short/releases/download/v0.3.1/Clip2Short-Setup-0.3.1-x64.exe)** · Windows 11 x64 · [Release notes and checksum](https://github.com/asunoaim/clip2short/releases/tag/v0.3.1) · [Report a problem](https://github.com/asunoaim/clip2short/issues/new/choose)

![Clip2Short shows a widescreen rally clip on the left. The blue crop keeps the car centered in the vertical preview on the right.](docs/editor.png)

## Make your first Short

1. **Open a recording.** Drop a clip onto the window or press `Ctrl+O`. Clip2Short accepts MP4, MKV, MOV, WebM, AVI and M4V files.
2. **Pick the moment.** Press `I` and `O` to set the start and end. For a highlight near the end, pick the last 15, 30 or 60 seconds.
3. **Frame the action.** Drag the blue box over the part you want to keep. Check the vertical preview as you move it. Use **Add cutout** to bring a score or minimap back into view.
4. **Check the sound.** If OBS recorded your mic and game separately, adjust each track. Open **Captions** to transcribe the selection and correct individual words.
5. **Export.** Press `Ctrl+E`. Clip2Short reads the original recording and saves a 1080 × 1920 MP4 beside it. Open the **Export** tab to change the folder, frame rate or bitrate. Your folder choice applies to every recording until you choose **Use recording folder**.

If the timeline shows **Source 120 fps**, you can choose **120 fps** in the Export tab. This includes 119.88 fps recordings. New Shorts on these recordings start at 60 fps. Each Short remembers your choice.

Press `?` or click the keyboard icon in the title bar to see the editor shortcuts. Press `Esc` to return to the editor.

## Trim a long recording

Scroll over the waveform to zoom around the pointer. Hold Shift and scroll to pan, or drag the bar above the time markers. **Zoom to selection** fills the timeline with the selected range. **Zoom out to full clip** shows the entire recording. Neither changes the export.

Type seconds or a time such as `1:02:03.500` into **Start** or **End** and press Enter. Use Up or Down in either field to move one source frame. The player arrows step at the same rate. A lower frame rate preview can show the same image on adjacent steps. Export reads the original recording. You can also select a trim handle and press Left or Right. Hold Shift with Left or Right to move one second.

Choose **Browse folder** to see a folder of recordings. **Show exports** includes the Shorts you saved there. Use **Older** and **Newer** to browse folders with more than 1,000 clips.

## Resume a draft

Clip2Short saves edits on your PC even when you drop a recording into the editor or open it outside the library. Look for **Draft saved** beside the filename. Choose **Home** to return to **Recent drafts** and the full library. If a recording moved, select its draft, choose **Locate recording** and pick the original file. Exporting keeps the draft.

Clip2Short matches moved recordings by file size, modification time and duration. If the original folder still exists, opening the moved recording can also restore its draft automatically. To discard saved edits, use the trash button beside the draft. The recording and exported videos stay on disk.

## Make several Shorts from one recording

Open **Manage Shorts** beside **Export Short**. In narrow windows, look for **Shorts** and the down arrow. Type a name in the list. Choose **Add Short** to start a new selection or **Duplicate** to copy an existing edit. Choose **Edit** to switch. Each Short keeps its own trim, framing, sound, pause cuts and captions. Older drafts open as **Short 1**.

While the recording stays open, each Short keeps its own undo history. If a new transcript would replace words you edited, choose **Keep edits** or **Replace captions**. Press Ctrl+Z to restore the previous words and speech settings together.

Check the Shorts you want and choose **Export selected**. If captions are missing or cover only part of a Short, choose **Review captions** to open that Short or **Export anyway** to use the available text. For a single Short with missing captions, **Generate & Export** creates them before saving.

Keep the list open while the app saves each video. You can cancel a waiting or running item and retry it when the queue finishes. Saved Shorts automatically uncheck. Check them again to make another copy. The list remembers your selection while the recording stays open.

Choose **Show in folder** to find a finished video. If a name already exists, the app adds a number. **Export Short** and Ctrl+E still export only the active Short.

## Edit captions

Open **Captions** and download one speech model. Small uses less space. Try Turbo if Small misses words. Both run on your PC. Under **Speech**, pick a language if automatic detection gets it wrong. Switching models or languages transcribes the selection again.

**Include in this Short** controls the preview and the exported video. Turn it off to keep your words for later. **Auto-caption new clips and Shorts** sets the starting choice for a new recording or **Add Short**. Drafts and duplicates keep their own choice. Applying a preset changes the style and keeps that choice.

Double-click a word to correct it. Check words with a dotted underline. **Hide text** keeps the audio. Select a long word and choose **Split**, or choose **Merge** and select a neighbor. Check the preview before pressing **OK**.

## Check the microphone

Use the slider beside the playback time to turn down the preview. Clip2Short remembers the level on this device. Click the speaker to mute or unmute the preview. Double-click the slider to reset it to 100%. These controls leave exports unchanged.

Under **Audio Tracks**, volume and mute change the saved video. Use the headphones beside a track to hear it alone in the preview. Click again to hear the full mix. Choose **Restore starting mix** to undo all track level and mute changes. The microphone button selects the track for captions and new pause scans. The app remembers your choice for that recording.

If the app cannot identify a microphone, it leaves separate tracks at their original volume. Check the mix before exporting.

## Shorten pauses

Choose **Shorten pauses** beside the timeline. Pick the microphone track if the recording has separate tracks, then choose **Find pauses**. The app includes a 0.9 MB speech detector and scans on your PC.

Clip2Short keeps one second on each side of a pause by default. Adjust the slider between zero and two seconds. Press play beside a proposed cut to hear it. Choose **Keep pause** to leave that pause in, then **Apply cuts**. Dashed gaps are suggestions. Playback and export skip the striped gaps.

Open the pause panel again and choose **Restore pause** beside a cut to bring it back. **Restore all pauses** brings them all back. You can reopen **Review suggestions** without reapplying any cuts. Clip2Short can reuse the scan when you trim within the scanned range. If you expand the selection beyond that range, choose **Scan selection** to check the new audio.

## Choose a layout

| What you want to keep | Layout |
| --- | --- |
| The action in the middle of the screen | **Fill frame** crops the game to fill the vertical frame. |
| Your reaction above the game | **Split** gives the camera its own space. |
| A small camera over the game | **Floating cam** lets you move and resize the camera. |
| A wide view with room for a camera | **Wide blur** fills the space around the game with blur. |
| The entire recording | **Fit with blur** keeps all four edges visible. |

Framing applies throughout the Short. Clip2Short remembers framing for recordings of the same size. Choose **Save preset** to reuse a layout with its crops, cutouts and caption style on another clip. Use **Undo delete** to restore the last preset you removed.

Expand the preview to hide editing boxes and guides. Press Esc to return. Turn on the Shorts, Reels or TikTok guides to check where platform controls might cover the action. The guides stay out of the export.

## Before you install

The installer is unsigned, so you may see an unknown publisher warning. [Check the installer](docs/install.md) against the published checksum before you run it.

Captions need a one-time download for the model you choose. Small uses about 190 MB and Turbo uses about 574 MB. After setup, transcription runs locally. [Read about local files and downloads](docs/install.md#what-stays-on-your-pc).

## Source and license

[Build from source](docs/build.md) · [License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [FFmpeg source and build files](https://github.com/asunoaim/clip2short/releases/tag/ffmpeg-lgpl-n8.1.3-ga8029b6528)

Clip2Short is proprietary. The source is public for inspection. You can use the installed app for personal and commercial videos. The [license](LICENSE) restricts copying and redistribution of the app and its source. Third-party components keep their own licenses.
