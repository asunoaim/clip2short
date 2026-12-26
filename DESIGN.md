---
name: Clip2Short
description: A calm, precise Windows editor for gameplay highlights.
colors:
  surface-backdrop: "oklch(0.145 0.005 260)"
  surface-base: "oklch(0.18 0.005 260)"
  surface-raised: "oklch(0.22 0.006 260)"
  text-primary: "oklch(0.935 0.004 260)"
  text-secondary: "oklch(0.72 0.006 260)"
  text-muted: "oklch(0.65 0.006 260)"
  accent: "oklch(0.842 0.058 230)"
  facecam: "oklch(0.661 0.165 1)"
  hud: "oklch(0.76 0.13 165)"
  warning: "oklch(0.78 0.15 72)"
  success: "oklch(0.72 0.15 152)"
typography:
  body:
    fontFamily: "Segoe UI Variable Text"
    fontSize: "13px"
    lineHeight: 1.4
---

## Overview

**Approachable at first glance. Precise when needed.** The creator should notice the play, see what fits in the Short and know what to adjust next.

Refine the existing editor. Draw on Screen Studio for the prominence of the footage, Linear for hierarchy, Raycast for keyboard interaction and Zed for compact desktop controls. Keep the Windows conventions users already know.

This guide describes the intended experience. Some interactions below are design targets. See the [README](README.md) for current behavior and [PRODUCT.md](PRODUCT.md) for the workflows behind these choices.

## Colors

Keep the dark, neutral workspace. Ice blue gives Clip2Short personality and makes the active tab, selected layout, trim range and export action easy to find. Use a subtle ice tint for selection and a stronger fill for the primary action.

Carry the same cues from layout diagrams to crop handles. Ice blue identifies gameplay, berry identifies the camera and mint identifies screen cutouts. Use orange for every warning and error. Never use red, because it looks like the camera. Pair color with labels, shapes or outlines. Keep keyboard focus distinct from selection.

Ice blue means selected, kept or the main action. Anything off or removed is grey: a muted track, a pause that was cut. Say it in words too, such as **Muted** in place of the volume, because grey alone is easy to miss.

On the original video, keep every area that reaches the Short bright and darken the rest. The timeline, the crop close-up and the example picture on Home follow the same rule. Avoid reds in illustrations too.

The values above come from the [editor stylesheet](src/renderer/src/index.css). Reuse its variables in the app.

## Brackets

The [logo](assets/icon.svg) puts two brackets around a vertical video. Reuse that shape for what the creator is keeping: the selected layout, the trim range and the corners of a crop. The outer radius is about 1.4 times the line and the arm about 2.1 times. Ends are cut flat.

Leave room inside a bracket so it never touches what it holds. The playhead must stay clear at the first and last frame. On footage, add a thin dark edge so pale blue stays visible. Draw a side handle only where that side can be dragged.

In the editor, brackets always mark the current choice. In the **Recordings** tab they hold the open recording, and the one under the pointer gets a plain grey background. On Home nothing is open yet, so brackets follow the pointer or keyboard focus.

## Tabs

Underline the open tab that switches a whole side panel or the row on Home. Use a filled box for choices inside a panel, so the two levels stay distinct.

## Home

Keep the same Home with or without a recordings folder: the headline, **Open recording** and the example picture. Below them, show one row with **Recordings** and **Drafts** tabs and large pictures. Without a folder, start on **Drafts** and put **Browse folder** where **Show all** sits otherwise. The whole folder has its own page, as wide as Home. Home should fit the smallest window without scrolling when it shows one row.

The title bar only shows controls that can do something. Undo and Redo appear in the editor, and the update button appears when there is an update.

## Typography

Use the Segoe UI family. Give active values and frequent labels enough size and contrast to read quickly. Reserve muted text for secondary details. The timeline should be as easy to read as the rest of the editor.

Show times and other numbers in the same family as the text around them, never in a code font. Use equal-width digits so times stay steady during playback. Show a short time such as `0:22.4` at rest and the exact `0:22.350` when editing. Preserve the underlying value. Near a duration limit, show enough precision to explain any warning.

## Layout

Keep compact layout diagrams on the left, the source and vertical preview side by side, editing controls on the right and trimming below. The preview already shows the actual clip. Simple diagrams let people compare arrangements quickly.

Group controls with spacing and alignment. Use subtle dividers where groups need separation. At small window sizes, move occasional settings behind a clear control before shrinking the footage or text.

## Components

| Area | Design direction |
| --- | --- |
| Framing | Drag directly on the video. Offer center snapping, keyboard nudges and a temporary magnified view while adjusting an edge. A thin strip of stray gameplay should be easy to spot and remove. |
| Camera suggestions | If a camera is detected, offer a quiet way to try Split. Keep the chosen layout until the creator accepts. |
| Audio | Lead with recognizable names such as Mic, Game 1 and Game 2 when known. Keep volume and mute visible. Put less frequent track settings one step away. Distinguish listening volume from the exported mix. |
| Timeline | Prioritize playback, start, end and finished length. Show the frame under the pointer. Move it with the pointer without easing, and animate only its fade. Keep frame stepping available. Keep the controls in one row and let them wrap in a small window. Put technical details such as preview frame rate in tooltips. |
| Captions | Suggest a position clear of the crosshair and camera. Adapt it to layout changes until the creator moves it manually. Preserve that placement afterward. |
| Problems | Show every problem in the same orange box with an icon, what happened and what to do next. A short note may stay plain orange text beside the field it is about. |
| Export status | Dock it at the bottom of the right panel, so it covers neither video. |
| Dropping a file | Darken the window, draw one ice blue line around it and say **Drop to open**. Use the same look on every screen. |
| Settings | Give each group a 13px semibold heading. Use a switch for on or off and an ice blue outline for the chosen option. Capitalize only the first word of a label. |
| Tags on the video | Put the camera and cutout tags outside their frames. |
| Buttons | Give each popup or panel one ice blue main button. Outline the others. Actions that look like text are ice blue and underlined under the pointer. |
| Help | Put routine explanations behind a help control that works with mouse and keyboard. Keep explanations off the footage. Keep warnings and important changes visible. Name the action and its consequence. |

For example, help for **Fill frame** could say “Drag the ice blue box on the original video. The Short shows the area inside the box. The same crop applies from start to finish.”

## Words

| Say | For |
| --- | --- |
| Recording | The file someone opens. |
| Camera | The person's picture, in sentences and settings. **Cam** is only a short tag on the video and in the layout name **Floating cam**. |
| Cutout | A copied piece of the screen. The box on the original video is **Cutout 1** and its copy in the Short is **Place 1**. |
| Short | The finished vertical video. |

## Do's and Don'ts

Explore better wording, spacing, grouping, motion and control placement. Use motion to explain a change, such as where a crop landed. Give larger workflow changes a specific usability reason.

Compare changes with the same clip at both a comfortable size and the smallest supported window. Can someone spot the selected layout, trim quickly and correct a camera edge without hunting through settings? Can they still see the moment that made the clip worth sharing?
