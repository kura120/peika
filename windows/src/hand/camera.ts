// The camera and the hand model, for Home's hand control
// (src/shell/home-hand.ts). The
// model runs here, in the page: its files come with Koro (vite.config.ts,
// handFiles), no picture is kept and none leaves this computer. Nothing is
// loaded before the first start, and the camera's light is on only between
// start and stop.
//
// @mediapipe/tasks-vision stays at 0.10.35: from 1.0 on it sends usage numbers
// to Google (tests/hand-library.test.mjs holds it there).

import type { HandLandmarker } from "@mediapipe/tasks-vision";
import { h } from "../shell/dom";
import { joint, type Found, type Mark } from "../shell/hand-aim";
import type { CameraEnd, OpenCamera } from "../shell/home-hand";

const FILES = "/hand/";
const BONES = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];

/** Whether this page can have a camera at all. */
const hasCamera = (): boolean =>
  typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getUserMedia === "function" && typeof HTMLVideoElement !== "undefined" && "requestVideoFrameCallback" in HTMLVideoElement.prototype;

/** What a refused camera means, by the name of its error. */
export function cameraEnd(error: unknown): CameraEnd {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "blocked";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "none";
  return "failed";
}

async function loadModel(): Promise<HandLandmarker> {
  const vision = await import("@mediapipe/tasks-vision");
  const files = { wasmLoaderPath: `${FILES}vision_wasm_internal.js`, wasmBinaryPath: `${FILES}vision_wasm_internal.wasm` };
  const make = (delegate: "GPU" | "CPU"): Promise<HandLandmarker> =>
    vision.HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: `${FILES}hand_landmarker.task`, delegate }, runningMode: "VIDEO", numHands: 2 });
  return make("GPU").catch(() => make("CPU"));
}

const createCamera: OpenCamera = (deps) => {
  const { own, preview } = deps;
  const video = h("video");
  video.muted = true;
  video.playsInline = true;
  let model: Promise<HandLandmarker> | null = null;
  let stream: MediaStream | null = null;
  let run = 0; // goes up at each start and stop, so an old one ends itself
  let last = 0;

  const release = (): void => {
    run += 1;
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
    video.srcObject = null;
  };
  const stop = (why: CameraEnd = "off"): void => {
    release();
    deps.ended(why);
  };
  own.add(() => {
    release();
    void model?.then((one) => one.close()).catch(() => undefined);
  });

  function draw(found: readonly Found[], lead: number): void {
    const g = preview.getContext("2d");
    if (!g) return;
    const w = (preview.width = video.videoWidth || 640);
    const height = (preview.height = video.videoHeight || 480);
    const style = getComputedStyle(preview);
    const at = (p: Mark): [number, number] => [(1 - p.x) * w, p.y * height];
    g.save();
    g.scale(-1, 1);
    g.drawImage(video, -w, 0, w, height);
    g.restore();
    g.lineWidth = w / 130;
    g.lineCap = "round";
    found.forEach(({ points }, n) => {
      g.globalAlpha = n === lead ? 1 : 0.6;
      g.strokeStyle = g.fillStyle = style.getPropertyValue(n === lead ? "--look-primary" : "--look-accent");
      for (const bone of BONES) {
        g.beginPath();
        bone.forEach((i, k) => (k ? g.lineTo(...at(joint(points, i))) : g.moveTo(...at(joint(points, i)))));
        g.stroke();
      }
      for (const i of [4, 8]) {
        g.beginPath();
        g.arc(...at(joint(points, i)), w / 50, 0, Math.PI * 2);
        g.fill();
      }
    });
  }

  async function begin(mine: number): Promise<void> {
    const got = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false });
    if (mine !== run) {
      for (const track of got.getTracks()) track.stop();
      return;
    }
    stream = got;
    video.srcObject = got;
    // Unplugged, or taken away in the computer's settings.
    for (const track of got.getTracks()) track.onended = () => void (mine === run && stop("failed"));
    await video.play();
    model ??= loadModel();
    const hands = await model.catch((error: unknown) => {
      model = null;
      throw error;
    });
    // Once for each new camera picture, however fast the screen is.
    const next = (): void => {
      if (mine !== run) return;
      try {
        const t = performance.now();
        last = Math.max(last + 1, Math.round(t));
        const seen = hands.detectForVideo(video, last);
        const found = seen.landmarks.map((points, i) => ({ points, side: seen.handedness[i]?.[0]?.categoryName ?? "" }));
        draw(found, deps.hands(found, video.videoWidth / video.videoHeight || 4 / 3, t));
      } catch {
        stop("failed");
      }
      if (mine === run) video.requestVideoFrameCallback(next);
    };
    if (mine === run) video.requestVideoFrameCallback(next);
  }

  return {
    start() {
      release();
      const mine = run;
      begin(mine).catch((error: unknown) => {
        if (mine === run) stop(cameraEnd(error));
      });
    },
    stop,
  };
};

/** The camera of this page, or undefined where it can have none (then Home has no hand button). */
export const handCamera = (): OpenCamera | undefined => (hasCamera() ? createCamera : undefined);
