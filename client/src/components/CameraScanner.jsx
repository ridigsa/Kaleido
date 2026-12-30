import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';

// About 7 frames a second, shrunk to at most 640px wide: quick enough for a
// queue, light enough for a cheap phone.
const SCAN_EVERY_MS = 150;
const MAX_WIDTH = 640;

// `otherwise` is what to do without a camera: on the gate, type the pass code.
const messages = (otherwise) => ({
  denied: `The camera permission was refused. Allow it for this site in the browser, or ${otherwise}.`,
  unavailable: `No camera is available here. The camera needs a device with one, opened over HTTPS or on localhost. ${
    otherwise[0].toUpperCase() + otherwise.slice(1)
  } instead.`,
});

/**
 * The back camera, read for QR codes. `onToken` gets each decoded text;
 * nothing is read while `paused` (a result is on screen). The camera is
 * released when this unmounts. `target` names what to point it at, and
 * `otherwise` what to do when there is no camera.
 */
export default function CameraScanner({
  paused,
  onToken,
  target = 'a pass QR code',
  otherwise = 'type the code below',
  label = 'Camera view for scanning passes',
}) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const pausedRef = useRef(paused);
  const onTokenRef = useRef(onToken);
  const [state, setState] = useState('starting');

  useEffect(() => {
    pausedRef.current = paused;
    onTokenRef.current = onToken;
  });

  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setState('unavailable');
      return undefined;
    }
    let stream = null;
    let timer = null;
    let stopped = false;

    function readFrame() {
      const video = videoRef.current;
      if (pausedRef.current || !video || video.readyState < 2 || !video.videoWidth) return;
      const scale = Math.min(1, MAX_WIDTH / video.videoWidth);
      const width = Math.round(video.videoWidth * scale);
      const height = Math.round(video.videoHeight * scale);
      const canvas = canvasRef.current;
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(video, 0, 0, width, height);
      const code = jsQR(context.getImageData(0, 0, width, height).data, width, height, {
        inversionAttempts: 'dontInvert',
      });
      if (code?.data) onTokenRef.current(code.data);
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(async (media) => {
        stream = media;
        if (stopped) return;
        videoRef.current.srcObject = media;
        await videoRef.current.play();
        setState('scanning');
        timer = setInterval(readFrame, SCAN_EVERY_MS);
      })
      .catch((error) => {
        if (!stopped) setState(error?.name === 'NotAllowedError' ? 'denied' : 'unavailable');
      });

    return () => {
      stopped = true;
      clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  if (state === 'denied' || state === 'unavailable') {
    return (
      <p className="warning small" role="status">
        {messages(otherwise)[state]}
      </p>
    );
  }
  return (
    <div className="scanner">
      <video ref={videoRef} className="scanner-video" muted playsInline aria-label={label} />
      <canvas ref={canvasRef} hidden />
      <p className="muted small" role="status">
        {state === 'starting' ? 'Starting the camera…' : paused ? 'Paused while the result shows.' : `Point the camera at ${target}.`}
      </p>
    </div>
  );
}
