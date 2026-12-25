# The hand model

`hand_landmarker.task` finds the 21 points of a hand in a picture, for Home by hand (`src/hand/camera.ts`). It runs on this computer; no picture leaves it.

- From Google's MediaPipe: `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`, unchanged.
- SHA-256 `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1` (`tests/hand-library.test.mjs` checks it).
- Apache License 2.0 (`LICENSE`).

The code that runs it is `@mediapipe/tasks-vision` from npm, also Apache 2.0, kept at 0.10.35: from 1.0 on it sends usage numbers to Google, and Koro has no telemetry.
