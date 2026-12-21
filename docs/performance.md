# Media processing measurements for issue #3

These measurements compare commit `184759d` with the changes for [issue #3](https://github.com/asunoaim/clip2short/issues/3) on the same Windows PC using NVIDIA hardware encoding. Each pair shows **first run / immediate repeat** in seconds. Each case ran twice in the same app session. These are individual observations, so small differences may be noise.

## Export time

The test used the same generated 1920 × 1080 recordings at 60 frames per second for both versions. FFmpeg's moving test pattern (`testsrc2`) had two mono audio tracks, a tone and synthetic English speech with pauses. Both tracks played at 70% gain. The app exported 1080 × 1920 at 60 frames per second and 16 Mb/s. Captioned runs used Pop with two words per second. Every run used NVIDIA hardware compression.

| Input | Layout | Captions | Before | After | Saved |
| --- | --- | --- | ---: | ---: | ---: |
| 20 s | Split | Off | 5.007 / 4.971 | 3.518 / 3.493 | 1.489 / 1.478 |
| 20 s | Split | On | 5.027 / 5.042 | 3.558 / 3.516 | 1.469 / 1.526 |
| 20 s | Blur BG | Off | 5.005 / 5.004 | 3.547 / 3.548 | 1.458 / 1.456 |
| 20 s | Blur BG | On | 5.065 / 5.084 | 3.544 / 3.544 | 1.521 / 1.540 |
| 120 s | Split | Off | 28.625 / 28.457 | 19.685 / 19.585 | 8.940 / 8.872 |
| 120 s | Split | On | 28.512 / 28.611 | 19.570 / 19.564 | 8.942 / 9.047 |
| 120 s | Blur BG | Off | 28.711 / 28.626 | 19.814 / 19.873 | 8.897 / 8.753 |
| 120 s | Blur BG | On | 28.731 / 28.792 | 19.763 / 19.768 | 8.968 / 9.024 |

## Where the time went

Each row starts with the compressed source. The layout tests stop before compression. The compression tests use the original landscape frames. Stages run together during export, so the times do not add up.

| Work | 20 s | 120 s |
| --- | ---: | ---: |
| Decode only | 0.630 / 0.609 | 2.997 / 3.053 |
| Decode and resize for Split | 0.891 / 0.912 | 4.460 / 4.785 |
| Decode and render Blur BG at full size | 2.787 / 2.800 | 18.127 / 17.134 |
| Decode and render Blur BG at half size | 2.412 / 2.296 | 13.495 / 13.155 |
| Decode and compress with NVIDIA preset P5 | 4.908 / 4.873 | 28.456 / 29.612 |
| Decode and compress with NVIDIA preset P4 | 3.442 / 3.438 | 19.511 / 19.518 |

The faster compression preset accounts for most of the export gain. Other graphics cards and software compression still use their previous settings. The test did not isolate a speed gain from captions alone.

## Picture and sound

Structural similarity (SSIM) scores how closely two images match. A score of 1 means an exact match on this measure.

- Compared the outer 32 pixels of each edge at blur strengths 8, 24 and 48. The lowest score across edges was 0.99831 for export and 0.99918 for preview. Export used ten frames from the first two seconds. Preview used one full-size frame per setting. A one-third-size export fell below 0.998, so the app uses half size.
- Compared five seconds of compressed output with the original uncompressed layout. Split scored 0.998208 before and 0.998183 after. Blur BG scored 0.999193 before and 0.998289 after. Both losses were below 0.001. Complex gameplay may respond differently to the faster preset.
- Half-size blur lowered color similarity on a generated 10-bit high dynamic range (HDR) clip with PQ brightness and BT.2020 color. HDR exports keep full-size blur. Split, Blur BG and Wide Blur then scored 1.0 across 30 frames before compression.
- Compared the full preview caption area with the smaller export area before compression. All 540 pixel comparisons matched across four styles, three sizes, three positions, three text samples and five timestamps. Tested cancellation, a forced renderer crash, two simultaneous exports and a repeat export with a pause cut. Both interrupted jobs stopped and subsequent exports succeeded.
- All eight first-run pairs had matching audio hashes and the expected 1,200 or 7,200 video frames.

## Speech and facecam

| Work | Before | After |
| --- | ---: | ---: |
| Transcribe 20 s | 0.754 / 0.742 | 0.738 / 0.001 |
| Transcribe 120 s | 1.822 / 1.882 | 1.727 / 0.001 |
| Change selection to 30–80 s | 0.981 / 0.923 | 0.916 / 0.001 |
| Find camera, 20 s at 1080p60 | 1.776 / 1.843 | 1.727 / 1.724 |
| Find camera, 120 s at 1080p60 | 1.748 / 1.688 | 1.331 / 1.338 |
| Find camera, 20 s at 720p30 | 1.674 / 1.665 | 1.331 / 1.325 |
| Find camera, 120 s at 720p30 | 1.642 / 1.655 | 1.277 / 1.274 |

Whisper Small ran in English on the graphics card. The changed selection included five seconds on each side. All six transcript comparisons matched exactly, including timestamps. The app retains silence so words stay on the original timeline. Repeat times reflect in-memory reuse and exclude model downloads.

The camera test used both original videos and lower-resolution preview copies. All 60 sampled frames across those four clips and a moving portrait matched the old individual reads byte for byte. Short clips use one sequential read. Longer clips use one FFmpeg process with 12 indexed reads to avoid decoding the entire recording. A [public-domain synthetic portrait](https://commons.wikimedia.org/wiki/File:Man_2.jpg) moved inside a small box in the top left. Both versions found the same box and ignored the stationary version.
