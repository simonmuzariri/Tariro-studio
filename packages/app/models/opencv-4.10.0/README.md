# OpenCV.js 4.10.0 — Tariro Vision's image processing

Runs in a background worker (src/renderer/src/vision/vision.worker.ts), so processing never freezes
the IDE. Served from the app at /models/opencv/opencv.js and bundled, so it works offline.

- Source: https://docs.opencv.org/4.10.0/opencv.js (the official OpenCV.js build, WebAssembly
  embedded), downloaded 2026-11-28 with Omorfo Tech Labs' approval.
- Licence: Apache License 2.0 (OpenCV, https://opencv.org/license/).
- Size: 10,378,211 bytes.
- SHA-256: e9aa95159522347410aba2321a72b19a71764de737b29030a341439ab60ea724
- Includes (checked): core image processing, contours, Hough circles and lines, ArUco markers
  (with the AprilTag 36h11 dictionary), MIL tracking, CamShift and the DNN module.
