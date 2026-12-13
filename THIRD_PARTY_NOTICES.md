# Third-Party Open-Source Notices

Clip2Short includes and interacts with the following third-party open-source
software, fonts, and optional downloadable speech models. Full copies of the
GNU LGPL v3.0, GNU GPL v3.0, and SIL Open Font License 1.1 are bundled in the
`licenses/` folder alongside this file.

---

## 1. FFmpeg (Shared LGPL v3.0 Libraries)

- **Project:** FFmpeg (`https://ffmpeg.org`)
- **Exact Bundled Build:** `ffmpeg version n8.1.3-41-ga8029b6528-20261125`
  - **Upstream FFmpeg commit:** `a8029b6528` (`release/8.1`, `https://git.ffmpeg.org/ffmpeg.git`)
  - **Build recipe:** BtbN `FFmpeg-Builds` (`https://github.com/BtbN/FFmpeg-Builds`),
    unmodified `win64-lgpl-shared` release `autobuild-2026-11-26-12-56`
  - **Exact archive:** `ffmpeg-n8.1.3-41-ga8029b6528-win64-lgpl-shared-8.1.zip`
  - **Archive SHA-256:** `372016b1248544b4ffc290ae41c9c57e6441bd0da32068ea18032a25b7b36e08`
- **License:** GNU Lesser General Public License v3.0 (LGPL-3.0-or-later),
  built with `--enable-version3` and strictly **without** `--enable-gpl` or
  `--enable-nonfree`.
- **Bundled location:** `resources/ffmpeg/bin/` (`ffmpeg.exe`, `ffprobe.exe`,
  `avcodec-62.dll`, `avdevice-62.dll`, `avfilter-11.dll`, `avformat-62.dll`,
  `avutil-60.dll`, `swresample-6.dll`, `swscale-9.dll`) and
  `resources/ffmpeg/LICENSE.txt`.
- **Full license texts:** Full copies of every license referenced in this
  document (`LGPL-3.0.txt`, `GPL-3.0.txt`, `LGPL-2.1.txt`, `MPL-2.0.txt`,
  `Apache-2.0.txt`, `FTL.txt`, `BSD-2-Clause.txt`, `BSD-3-Clause.txt`,
  `BSD-3-Clause-Clear.txt`, `BSD-2-Clause-Patent.txt`, `MIT.txt`, `ISC.txt`,
  `Zlib.txt`, `WTFPL.txt`, and `OFL-1.1.txt`) are bundled in `licenses/`.
- **User rights (LGPL v3 Section 4):** Clip2Short invokes unmodified FFmpeg
  binaries as separate processes and links dynamically to FFmpeg's shared DLLs.
  You may replace the FFmpeg binaries and DLLs in `resources/ffmpeg/bin/` with
  your own interface-compatible LGPL builds, and nothing in Clip2Short's
  license restricts modification of those libraries or reverse engineering solely
  for debugging such modifications.
- **Written Offer for Corresponding Source (LGPL v3 / LGPL v2.1 / GPL v3 Section 6(b)):**
  Clip2Short Contributors hereby offer, valid for at least three (3) years from
  the date you received this release (and for as long as support or updates are
  offered for this version), to provide any third party with a complete
  machine-readable copy of the Corresponding Source code for the bundled FFmpeg
  libraries (FFmpeg commit `a8029b6528`, the matching BtbN `FFmpeg-Builds`
  cross-build scripts, and every LGPL- and MPL-licensed sub-library statically
  linked into those DLLs — including `gmp`, `libfribidi`, `librsvg`, `libiconv`,
  `libmp3lame`, `libtwolame`, `libsoxr`, `libgme`, `chromaprint`, `libplacebo`,
  `libssh`, `libbluray`, `libaribb24`, `openal`, `libsrt`, and `libzmq`) via the
  project's release mirror at `https://github.com/asunoaim/clip2short/releases`
  or upon request through `https://github.com/asunoaim/clip2short/issues` for no
  more than the reasonable cost of physical transfer.

### 1.1 Sub-Libraries Statically Linked Inside the Bundled FFmpeg DLLs

The bundled unmodified `BtbN/FFmpeg-Builds` LGPL-shared DLLs incorporate the
following third-party libraries (per `ffmpeg -hide_banner -buildconf`). All
copyrights and license terms remain with their respective authors:

- **FreeType (`libfreetype`)** — FreeType License (FTL) / GPL-2.0.
  *Portions of this software are copyright © The FreeType Project (`https://www.freetype.org`). All rights reserved.*
- **HarfBuzz (`libharfbuzz`)** — MIT License (Copyright © The HarfBuzz Project Authors)
- **FriBidi (`libfribidi`)** — GNU LGPL v2.1+
- **libass (`libass`)** — ISC License (Copyright © libass contributors)
- **libxml2 (`libxml2`)** — MIT License (Copyright © Daniel Veillard & libxml2 contributors)
- **librsvg (`librsvg`)** — GNU LGPL v2.1+
- **Fontconfig (`fontconfig`)** — MIT / Fontconfig License
- **GNU MP (`gmp`)** — GNU LGPL v3.0+ / GPL v2+
- **GNU libiconv (`iconv`)** — GNU LGPL v2.1+
- **zlib (`zlib`)** — zlib License (Copyright © Jean-loup Gailly and Mark Adler)
- **XZ Utils (`liblzma`)** — 0BSD / Public Domain
- **Little CMS 2 (`lcms2`)** — MIT License (Copyright © Marti Maria Saguer)
- **dav1d (`libdav1d`)** — BSD-2-Clause License (Copyright © VideoLAN and dav1d authors)
- **rav1e (`librav1e`)** — BSD-2-Clause License (Copyright © Xiph.Org Foundation & rav1e contributors)
- **AOMedia AV1 (`libaom`)** — BSD-2-Clause License (Copyright © Alliance for Open Media)
- **SVT-AV1 (`libsvtav1`)** — BSD-3-Clause-Clear License (Copyright © Alliance for Open Media)
- **VMAF (`libvmaf`)** — BSD-2-Clause-Patent License (Copyright © Netflix, Inc.)
- **OpenH264 (`libopenh264`)** — BSD-2-Clause License (Copyright © Cisco Systems, Inc.)
- **libvpx (`libvpx`)** — BSD-3-Clause License (Copyright © WebM Project authors)
- **libwebp (`libwebp`)** — BSD-3-Clause License (Copyright © Google Inc.)
- **libjxl (`libjxl`)** — BSD-3-Clause License (Copyright © the JPEG XL Project Authors)
- **OpenJPEG (`libopenjpeg`)** — BSD-2-Clause License (Copyright © Université catholique de Louvain & OpenJPEG contributors)
- **libtheora (`libtheora`)** — BSD-3-Clause License (Copyright © Xiph.Org Foundation)
- **libvorbis (`libvorbis`)** — BSD-3-Clause License (Copyright © Xiph.Org Foundation)
- **Opus (`libopus`)** — BSD-3-Clause License (Copyright © Xiph.Org, Skype, Jean-Marc Valin, et al.)
- **LAME (`libmp3lame`)** — GNU LGPL v2.0+
- **TwoLAME (`libtwolame`)** — GNU LGPL v2.1+
- **SoX Resampler (`libsoxr`)** — GNU LGPL v2.1+
- **OpenCORE AMR (`libopencore-amrnb`, `libopencore-amrwb`)** — Apache License 2.0
- **libopenmpt (`libopenmpt`)** — BSD-3-Clause License
- **Game Music Emu (`libgme`)** — GNU LGPL v2.1+
- **Chromaprint (`chromaprint`)** — GNU LGPL v2.1+ / MIT
- **libplacebo (`libplacebo`)** — GNU LGPL v2.1+
- **Shaderc (`libshaderc`)** — Apache License 2.0 (Copyright © The Shaderc Authors)
- **zimg (`libzimg`)** — WTFPL (Copyright © Sekrit Twc)
- **Kvazaar (`libkvazaar`)** — BSD-3-Clause License (Copyright © Tampere University)
- **VVenC (`libvvenc`)** — BSD-3-Clause-Clear License (Copyright © Fraunhofer HHI)
- **uavs3d (`libuavs3d`)** — BSD-3-Clause License
- **OpenAPV (`liboapv`)** — BSD-3-Clause License
- **LCEVCdec (`liblcevc-dec`)** — BSD-3-Clause-Clear License (Copyright © V-Nova)
- **SRT (`libsrt`)** — Mozilla Public License 2.0 (Copyright © Haivision Systems Inc.)
- **libRIST (`librist`)** — BSD-2-Clause License (Copyright © SipRadius LLC & VideoLAN)
- **libssh (`libssh`)** — GNU LGPL v2.1+
- **ZeroMQ (`libzmq`)** — Mozilla Public License 2.0
- **libbluray (`libbluray`)** — GNU LGPL v2.1+
- **aribb24 (`libaribb24`)** — GNU LGPL v3.0+
- **libaribcaption (`libaribcaption`)** — MIT License
- **Snappy (`libsnappy`)** — BSD-3-Clause License (Copyright © Google Inc.)
- **LV2 (`lv2`)** — ISC License
- **SDL2 (`sdl2`)** — zlib License (Copyright © Sam Lantinga)
- **OpenAL Soft (`openal`)** — GNU LGPL v2.0+
- **Intel VPL (`libvpl`)** — MIT License (Copyright © Intel Corporation)
- **AMD AMF headers (`amf`)** — MIT License (Copyright © Advanced Micro Devices, Inc.)
- **NVIDIA Video Codec SDK headers (`ffnvcodec`)** — MIT License (Copyright © NVIDIA Corporation / FFmpeg)
- **OpenCL Headers & ICD Loader (`opencl`)** — Apache License 2.0 (Copyright © The Khronos Group Inc.; runtime driver loaded dynamically from OS)
- **Vulkan Headers (`vulkan`)** — Apache License 2.0 (Copyright © The Khronos Group Inc.; runtime driver loaded dynamically from OS)
- **VapourSynth (`vapoursynth`)** — GNU LGPL v2.1+ (optional runtime dynamic loader only; VapourSynth library itself is not bundled)

---

## 2. whisper.cpp & ggml

- **Project:** `ggml-org/whisper.cpp` (`https://github.com/ggml-org/whisper.cpp`),
  pinned tag `b5907`
- **Build:** Compiled from unmodified `b5907` source with Vulkan GPU + universal
  CPU dynamic backends via `docs/build-whisper-vulkan.yml`
  (GitHub Release `whisper-vulkan-b5907`, archive SHA-256
  `42f2a21fa53a8fa5e81e51c0c550e9ea72a9d76b201e9e3dd43c5872644924f2`).
- **License:** MIT License (`Copyright (c) 2023-2026 The ggml authors`). See
  `resources/whisper/LICENSE.whisper.txt`.
- **Microsoft Visual C++ Redistributable Runtime DLLs (App-Local):** The
  self-contained Vulkan `whisper.cpp` bundle redistributes app-local x64 Visual
  C++ Runtime and OpenMP DLLs (`vcruntime140.dll`, `vcruntime140_1.dll`,
  `vcruntime140_threads.dll`, `vccorlib140.dll`, `msvcp140.dll`,
  `msvcp140_1.dll`, `msvcp140_2.dll`, `msvcp140_atomic_wait.dll`,
  `msvcp140_codecvt_ids.dll`, `concrt140.dll`, `vcomp140.dll`) sourced from the
  Visual Studio `redist` folder under the **Microsoft Visual C++ Redistributable
  License Terms** (`https://visualstudio.microsoft.com/license-terms/`).

---

## 2b. Facecam Detection (ONNX Runtime Web & YuNet)

- **ONNX Runtime Web** (`onnxruntime-web` v1.23.0, `https://github.com/microsoft/onnxruntime`):
  JavaScript bundled into the app, plus the unmodified `ort-wasm-simd-threaded.wasm`
  (SHA-256 `3260fcdb33b4fc4ec33e89caf392e13625823e01049d3bf32c38464f9dbfe14c`) in
  `resources/facecam`. MIT License, Copyright (c) Microsoft Corporation (`licenses/MIT.txt`).
  Third-party components inside ONNX Runtime: `licenses/ONNXRUNTIME-ThirdPartyNotices.txt`, the
  unmodified file from Microsoft's official 1.23.0 release package.
- **YuNet face detector** (`face_detection_yunet_2023mar.onnx`, OpenCV Zoo commit
  `eb9f4f2d4b79b58e5513b5d25d5f0243a8357bf4`, SHA-256
  `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`). MIT License,
  Copyright (c) 2020 Shiqi Yu (`licenses/MIT.txt`).

Detection runs on the user's own computer and makes no network request.

---

## 3. Local speech models

When a user chooses to enable offline auto-captions inside Clip2Short, the app
downloads commit-pinned, SHA-256-verified model weights locally to the user's
application data directory (`%APPDATA%\clip2short\whisper-models\`):

- **Whisper Small (`ggml-small-q5_1.bin`) & Whisper Large v3 Turbo (`ggml-large-v3-turbo-q5_0.bin`)**
  - Upstream weights: OpenAI Whisper (`https://github.com/openai/whisper`), MIT License.
  - Quantized GGML conversion: `ggerganov/whisper.cpp` on Hugging Face (commit `5359861c739e955e79d9a303bcbc70fb988958b1`).

The installer includes the following detector for offline speech analysis.

- **Silero VAD v6.2.0 (`ggml-silero-v6.2.0.bin`)**
  - Copyright (c) 2020-present Silero Team. See `licenses/MIT.txt` for the license text.
  - Upstream model: Silero Team (`https://github.com/snakers4/silero-vad`), MIT License.
  - GGML conversion: `ggml-org/whisper-vad` on Hugging Face (commit `9ffd54a1e1ee413ddf265af9913beaf518d1639b`).

---

## 4. Bundled Caption Fonts (SIL Open Font License 1.1)

Used locally for 1:1 caption preview and export rendering (`licenses/OFL-1.1.txt`):

- **Montserrat** (`@fontsource/montserrat`, v5.3.0) — Copyright 2011 The Montserrat Project Authors, SIL OFL 1.1
- **Rubik** (`@fontsource/rubik`, v5.3.0) — Copyright 2015 The Rubik Project Authors, SIL OFL 1.1
- **Bangers** (`@fontsource/bangers`, v5.3.0) — Copyright 2011 Vernon Adams, SIL OFL 1.1

---

## 5. Desktop Shell & UI Runtime Libraries

- **Electron** (v45.5.0) — MIT License. See `LICENSE.electron.txt` and `LICENSES.chromium.html` in the installation root for full Chromium, V8, Skia, HarfBuzz, and Node.js third-party notices.
- **React & React DOM** (v19.3.1) — MIT License (`Copyright (c) Meta Platforms, Inc. and affiliates.`)
- **Base UI (`@base-ui/react`)** (v1.9.0) — MIT License (`Copyright (c) Material-UI SAS`)
- **Lucide React (`lucide-react`)** (v0.511.0) — ISC License (`Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022; all other copyright are held by Lucide Contributors 2022`)
- **Tailwind CSS** (v4.1.11) — MIT License (`Copyright (c) Tailwind Labs, Inc.`)
- **clsx** (v2.1.1) — MIT License (`Copyright (c) Luke Edwards`)
- **tailwind-merge** (v3.7.1) — MIT License (`Copyright (c) Dany Castillo`)
