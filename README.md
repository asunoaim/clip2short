# <img src="build/icon.png" width="36" height="36" align="absmiddle" alt=""> Clip2Short

Turn widescreen gameplay into vertical clips for Shorts, Reels or TikTok. Keep your facecam in frame, balance your mic and game audio, and add captions. Your recordings stay on your computer. Exports have no watermark.

**[Download Clip2Short](https://github.com/asunoaim/clip2short/releases/download/v0.3.4/Clip2Short-Setup-0.3.4-x64.exe)** · Windows 11 x64 · [Release notes and checksum](https://github.com/asunoaim/clip2short/releases/tag/v0.3.4) · [Report a problem](https://github.com/asunoaim/clip2short/issues/new/choose)

![Clip2Short shows a widescreen rally clip on the left. The blue crop keeps the car centered in the vertical preview on the right.](docs/editor.png)

## Make your first Short

1. **Open a recording.** Drop a clip onto the window or press `Ctrl+O`. Clip2Short accepts MP4, MKV, MOV, WebM, AVI and M4V files.
2. **Pick the moment.** Drag the edges of the blue selection or press `I` and `O` to set the start and end. **Length** shows how long the finished video will be after any pause cuts.
3. **Frame the action.** Drag the blue box over the part you want to keep. Check the vertical preview as you move it. Use **Add cutout** to bring a score or minimap back into view.
4. **Check the sound.** If OBS recorded your mic and game separately, adjust each track. Open **Captions** to transcribe the selection and correct individual words.
5. **Export.** Press `Ctrl+E`. Clip2Short reads the original recording and saves a 1080 × 1920 MP4 beside it. Open the **Export** tab to change the folder, frame rate or quality. Your folder choice applies to every recording until you choose **Use recording folder**.

Clip2Short keeps one editable Short per recording. To save another moment, change the selection and press `Ctrl+E` again. Clip2Short adds a number to the filename so both videos stay on disk. Choose **Show in folder** to find them.

Press `?` or click the keyboard icon in the title bar to see the editor shortcuts. Press `Esc` to return to the editor.

## Choose export settings

**Frame rate** controls how many frames the video shows each second. Clip2Short starts at 30 fps for recordings below 50 fps and 60 fps for faster ones. You can also choose **120 fps** when the original recording averages about 120 fps or more, including 119.88, 144 and 240 fps. Raising the frame rate above the recording’s rate repeats frames.

**Quality** starts at **Recommended** for each new recording. Clip2Short uses the original video’s data rate, picture size and frame rate to choose a setting for the vertical video. If the file only reports a total data rate, Clip2Short subtracts the audio when it can. Otherwise it uses the frame rate to pick a starting point. Exporting compresses the picture again, so the result may lose some detail.

The slider shows the target video data rate in megabits per second (Mbps) and an estimated file size for the finished Short. The estimate accounts for trims, pause cuts and audio. The saved file can be larger or smaller.

Drag toward **Smaller file** to save space. If the slider reaches the amber range, fast motion may look blocky. Move back toward **More detail** or choose **Use recommended** to reset. The arrow beside **Export Short** shows the filename, folder, length, frame rate and target data rate.

## Trim a long recording

For recordings longer than three minutes, Clip2Short starts with the last three minutes selected. Drag either edge to choose a different range. You can still export a longer selection.

Scroll over the waveform to zoom around the pointer. Hold Shift and scroll to pan, or drag the bar above the time markers. **Zoom to selection** fills the timeline with the selected range. **Zoom out to full clip** shows the entire recording. Neither changes the export.

**Start** and **End** show tenths of a second. Select either field to see milliseconds. If you enter `0:22.350`, the field shows `0:22.4` until you select it again. **Length** accounts for pause cuts and shows extra digits when rounding could hide a difference from three minutes.

Type seconds or a time such as `1:02:03.500` into **Start** or **End** and press Enter. Use Up or Down in either field to move one source frame. The player arrows step at the same rate. A lower frame rate preview can show the same image on adjacent steps. Export reads the original recording. You can also select a trim handle and press Left or Right. Hold Shift with Left or Right to move one second.

Choose **Browse folder** to see a folder of recordings. **Show exports** includes the Shorts you saved there. Use **Older** and **Newer** to browse folders with more than 1,000 clips.

## Resume a draft

Clip2Short saves edits on your PC even when you drop a recording into the editor or open it outside the library. Look for **Draft saved** beside the filename. Choose **Home** to return to **Recent drafts** and the full library. If a recording moved, select its draft, choose **Locate recording** and pick the original file. Exporting keeps the draft.

Clip2Short matches moved recordings by file size, modification time and duration. If the original folder still exists, opening the moved recording can also restore its draft automatically. To discard saved edits, use the trash button beside the draft. The recording and exported videos stay on disk.

If a draft from an older version contains several Shorts, it opens on the last one you edited. Go to **Home** and expand **Earlier Shorts** under that draft to open a different one. Clip2Short keeps the other edits and backs up the original draft before saving changes. Removing a draft leaves that backup on disk. Older drafts keep their saved quality setting until you change it.

## Edit captions

Open **Captions** and download one speech model. Small uses less space. Try Turbo if Small misses words. Both run on your PC. Under **Speech**, pick a language if automatic detection gets it wrong. Switching models or languages transcribes the selection again.

**Include in this Short** controls the preview and the exported video. Turn it off to keep your words for later. **Auto-caption new recordings** sets the starting choice for a new recording. Drafts keep their own choice, even when you apply a preset.

If a new transcript would replace words you edited, choose **Keep edits** or **Replace captions**. Press `Ctrl+Z` to restore the previous words and speech settings together. If you export before generating captions, choose **Generate & Export** to create them or **Skip Captions** to export without them.

**Auto** under **Style** keeps captions clear of the center of the recording and the camera when space allows. Drag captions in the preview or adjust **Vertical Position** to keep a fixed height across layouts. Drafts and presets remember your choice. Select **Auto** to let Clip2Short place captions again.

Double-click a word to correct it. Check words with a dotted underline. **Hide text** keeps the audio. Select a long word and choose **Split**, or choose **Merge** and select a neighbor. Check the preview before pressing **OK**.

## Check the microphone

Use the slider beside the playback time to turn down the preview. Clip2Short remembers the level on this device. Click the speaker to mute or unmute the preview. Double-click the slider to reset it to 100%. These controls leave exports unchanged.

Under **Audio mix**, volume and mute change the saved video. Clip2Short labels tracks it recognizes, such as **Mic**, **Game 1** and **Game 2**. Other tracks keep their track numbers. Choose **Restore starting mix** to undo all volume and mute changes in the mix.

Open **…** beside a track to read its full title. Choose **Solo in preview** to listen to that track alone, then **Hear full mix** to listen to all enabled tracks again. Solo leaves the export unchanged. Choose **Use for captions and pauses** to select the speech track for this recording.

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

When Clip2Short spots a camera on a new recording, a dashed amber box marks it on the original video. Choose **Use in Split** to put the camera above the game, or **No cam** to dismiss the suggestion. You can also keep editing. The suggestion alone never changes the Short.

Grab a crop handle on the original video to see an 8× close-up. The dimmed area falls outside the crop. Hold Alt while dragging for finer control, or focus the crop and press Shift with an arrow key to resize it. The close-up uses the preview video and stays out of the export.

Framing applies throughout the Short. Clip2Short remembers framing for recordings of the same size. Choose **Save preset** to reuse a layout with its crops, cutouts and caption style on another clip. Use **Undo delete** to restore the last preset you removed.

Expand the preview to hide editing boxes and guides. Press Esc to return. Turn on the Shorts, Reels or TikTok guides to check where platform controls might cover the action. The guides stay out of the export.

## Before you install

The installer is unsigned, so you may see an unknown publisher warning. [Check the installer](docs/install.md) against the published checksum before you run it.

Captions need a one-time download for the model you choose. Small uses about 190 MB and Turbo uses about 574 MB. After setup, transcription runs locally. [Read about local files and downloads](docs/install.md#what-stays-on-your-pc).

## Source and license

[Build from source](docs/build.md) · [License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [FFmpeg source and build files](https://github.com/asunoaim/clip2short/releases/tag/ffmpeg-lgpl-n8.1.3-ga8029b6528)

Clip2Short is proprietary. The source is public for inspection. You can use the installed app for personal and commercial videos. The [license](LICENSE) restricts copying and redistribution of the app and its source. Third-party components keep their own licenses.
