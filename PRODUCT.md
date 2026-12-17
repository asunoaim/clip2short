# Clip2Short

<!-- impeccable:product-schema 1 -->

## Platform

web

Clip2Short is a Windows desktop app. Electron runs the web interface locally.

## Users

Design first for aimers who share widescreen gameplay highlights on X. They already know which moment they want to post. They want a vertical version for TikTok, Shorts or Reels that shows why the shot was difficult.

Longer term, help streamers and YouTubers promote their work. Their reaction, commentary and captions may matter as much as the play itself.

## Product Purpose

**Turn a gameplay highlight into a polished Short with a few quick adjustments.**

Success means a creator can frame the action, trim the clip and export confidently without opening settings. A returning creator with a saved preset may need only to check the preview and export.

## Positioning

Clip2Short solves a problem specific to gameplay. A vertical crop can keep the crosshair in view while losing the target, handcam or score. Creators can see the original and the result together, frame the camera separately and bring back details with screen cutouts.

Local processing is a second reason to choose Clip2Short. Editing and export require no footage upload. Caption setup downloads a speech model. Audio, video and transcripts stay on the PC. See [local files and downloads](docs/install.md).

## Operating Context

An aimer opens the recording they shared on X. They trim the lead-in, scrub through the fastest flick and check that the target stays visible. They adjust the handcam crop, check the vertical preview and export. Next time, they reuse that framing.

For a narrated clip, the creator may also balance separate game and microphone tracks, correct caption timing and check that platform controls leave the action visible.

## Capabilities and Constraints

Keep one editable Short per recording. This [simplified trimming and export](https://github.com/asunoaim/clip2short/pull/87) by removing the need to manage multiple edits. Save drafts locally, preserve the original and give repeat exports separate filenames.

One crop applies throughout the Short. Make that clear when someone adjusts framing. A single paused frame can hide a problem later in the clip.

## Product Principles

- **Make repeat work faster.** Remember useful choices and let creators reuse layouts, cutouts and caption styles.
- **Respect deliberate edits.** Suggest a camera layout when a camera is detected. Let the creator decide whether to switch. A manual caption position takes priority over automatic placement.
- **Judge quality in motion.** Check fast gameplay for stutter and blocky detail. Inspect camera edges for stray gameplay. Check that captions follow spoken words, clear during silence and leave the action, face and hands visible.
- **Keep precision within reach.** A creator should be able to fix a thin strip of gameplay leaking into a handcam without learning crop coordinates.

## Accessibility & Inclusion

Keep frequent actions readable at a glance and usable from the keyboard. Explain edits in terms of what viewers will see or hear. See [DESIGN.md](DESIGN.md) for interaction examples.
