import { useEffect, useRef, useState, type ChangeEvent, type MutableRefObject } from 'react';

type Capture = () => string | undefined;

function resizeImageToJpegBase64(dataUrl: string, maxDim = 768, quality = 0.72): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not process image.'));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const base64 = canvas.toDataURL('image/jpeg', quality).split(',')[1];
      if (!base64) {
        reject(new Error('Could not encode image.'));
        return;
      }
      resolve(base64);
    };
    img.onerror = () => reject(new Error('Could not load the selected image.'));
    img.src = dataUrl;
  });
}

/** Live camera + photo upload. Sends the uploaded photo or active camera frame with each message. */
export function CameraPanel({ captureRef }: { captureRef: MutableRefObject<Capture | null> }) {
  const [on, setOn] = useState(false);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [uploadedPreview, setUploadedPreview] = useState<string | null>(null);
  const [uploadedName, setUploadedName] = useState<string>('');
  const [error, setError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadedBase64Ref = useRef<string | null>(null);
  const cameraActiveRef = useRef(false);

  const syncCaptureRef = () => {
    captureRef.current = () => {
      if (uploadedBase64Ref.current) return uploadedBase64Ref.current;
      const video = videoRef.current;
      if (!cameraActiveRef.current || !video || !video.videoWidth) return undefined;
      const scale = Math.min(1, 768 / video.videoWidth);
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth * scale;
      canvas.height = video.videoHeight * scale;
      canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.7).split(',')[1];
    };
  };

  useEffect(() => {
    syncCaptureRef();
    return () => {
      captureRef.current = null;
    };
  }, [captureRef]);

  useEffect(() => {
    if (!on) {
      cameraActiveRef.current = false;
      syncCaptureRef();
      return;
    }
    let stream: MediaStream | null = null;
    let cancelled = false;
    setError('');
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } });
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const video = videoRef.current!;
        video.srcObject = s;
        await video.play();
        cameraActiveRef.current = true;
        syncCaptureRef();
      } catch {
        if (!cancelled) {
          setError('Camera blocked or not found. Allow it from the icon beside the address bar.');
          setOn(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      cameraActiveRef.current = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [on, facing, captureRef]);

  const handlePhotoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please choose an image file (JPG, PNG, WebP).');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setError('Please choose an image smaller than 12 MB.');
      return;
    }
    setError('');
    try {
      const reader = new FileReader();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read file.'));
        reader.readAsDataURL(file);
      });
      const base64 = await resizeImageToJpegBase64(dataUrl);
      uploadedBase64Ref.current = base64;
      setUploadedPreview(`data:image/jpeg;base64,${base64}`);
      setUploadedName(file.name);
      syncCaptureRef();
    } catch {
      setError('Could not process that photo. Try another image.');
    }
  };

  const clearUploadedPhoto = () => {
    uploadedBase64Ref.current = null;
    setUploadedPreview(null);
    setUploadedName('');
    setError('');
    syncCaptureRef();
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      setError('Camera is still loading — try again in a moment.');
      return;
    }
    const scale = Math.min(1, 768 / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setError('Could not capture photo.');
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const base64 = canvas.toDataURL('image/jpeg', 0.72).split(',')[1];
    if (!base64) {
      setError('Could not capture photo.');
      return;
    }
    uploadedBase64Ref.current = base64;
    setUploadedPreview(`data:image/jpeg;base64,${base64}`);
    setUploadedName('Captured photo');
    setError('');
    syncCaptureRef();
  };

  const button =
    'rounded-full border border-white/20 bg-white/10 px-4 py-2 text-sm text-white transition hover:bg-white/20';

  return (
    <div className="my-3 flex flex-col items-center gap-2">
      {uploadedPreview && (
        <div className="relative flex flex-col items-center gap-1 rounded-2xl border border-violet-400/35 bg-white/[0.06] p-2">
          <img
            src={uploadedPreview}
            alt={uploadedName || 'Uploaded photo'}
            className="max-h-48 w-auto rounded-xl object-contain"
          />
          <div className="flex items-center gap-2 px-1 text-[12px] text-[#dce0f5]">
            <span className="max-w-[180px] truncate">{uploadedName || 'Photo attached'}</span>
            {on && (
              <button
                type="button"
                onClick={clearUploadedPhoto}
                className="rounded-full bg-violet-500/35 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-violet-500/55"
              >
                Retake
              </button>
            )}
            <button
              type="button"
              onClick={clearUploadedPhoto}
              className="rounded-full bg-white/15 px-2 py-0.5 text-[11px] text-white hover:bg-white/25"
            >
              Remove
            </button>
          </div>
        </div>
      )}

      <video
        ref={videoRef}
        muted
        playsInline
        className={`w-full max-w-sm rounded-2xl ${on && !uploadedPreview ? 'block' : 'hidden'}`}
      />

      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" className={button} onClick={() => setOn(!on)}>
          {on ? 'Turn camera off' : '📷 Camera'}
        </button>
        {on && !uploadedPreview && (
          <>
            <button
              type="button"
              onClick={handleCapturePhoto}
              className="rounded-full border border-violet-400/60 bg-violet-600/80 px-5 py-2 text-sm font-semibold text-white shadow-[0_0_16px_rgba(139,92,246,0.45)] transition hover:bg-violet-500"
            >
              📸 Click Photo
            </button>
            <button
              type="button"
              className={button}
              onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')}
            >
              Flip
            </button>
          </>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handlePhotoUpload}
          className="hidden"
        />
        <button
          type="button"
          className={button}
          onClick={() => fileInputRef.current?.click()}
        >
          {uploadedPreview ? 'Change photo' : 'Upload photo'}
        </button>
      </div>
      {error && <p className="text-sm text-red-300">{error}</p>}
    </div>
  );
}
