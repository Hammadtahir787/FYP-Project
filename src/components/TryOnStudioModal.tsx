import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  ImagePlus,
  KeyRound,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Ruler,
  ShieldCheck,
  Sparkles,
  SplitSquareHorizontal,
  SwitchCamera,
  Upload,
  Video,
  Wand2,
  X,
} from 'lucide-react';
import {
  extractAiGarmentLayer,
  type BakedAiGarmentLayer,
  type FallbackNormPose,
} from '../ar/aiGarmentExtractor';
import {
  buildDroppedTryOnProduct,
  processDataUrlBackground,
  resolveDataTransferToDataUrl,
} from '../ar/externalGarment';
import { computeFitProfile } from '../ar/garmentFitting';
import { preloadGarmentPhotos } from '../ar/garmentPhotoAssets';
import {
  getVideoClothSegmenter,
  LiveClothReplacer,
  VideoConfidenceMaskTracker,
} from '../ar/liveClothReplacer';
import {
  checkVtonGpuHealth,
  runOpenSourceVton,
  type VtonGpuHealthResult,
  type VtonProgress,
  type VtonProviderId,
  type VtonResult,
} from '../ar/openSourceVton';
import { drawPoseSkeleton, render2DOverlay } from '../ar/overlay2d';
import {
  detectPoseFrame,
  getObjectCoverRect,
  getPoseLandmarker,
  PoseSmoother,
  type TrackedPose,
} from '../ar/poseTracker';
import {
  cmToInches,
  DEFAULT_USER_HEIGHT_CM,
  getPakistaniTailorSize,
  getPakistaniTailorSlipForSize,
  PAKISTANI_TAILOR_SIZES,
  type TailorFitMode,
  toAvailableCatalogSize,
} from '../ar/sizeEstimator';
import {
  evaluateStandingPosture,
  POSTURE_PROMPT_MESSAGE,
  SCAN_TARGET_DURATION_MS,
  SCAN_TARGET_FRAMES,
  SmartTailorStateMachine,
  type TailorMachineSnapshot,
} from '../ar/smartTailor';
import {
  ThreeGarmentScene,
  type LiveGarmentEngine,
} from '../ar/threeGarmentScene';
import type { ColorOption, Product } from '../types/product';
import { GarmentPreview } from './GarmentPreview';

type StudioViewMode = 'live' | 'ai-photo' | 'original';
type StudioLiveEngine = 'main-webgl2' | LiveGarmentEngine;
type RenderMode = '3d' | '2d';
type CameraFacingMode = 'user' | 'environment';

const GPU_SERVER_STORAGE_KEY = 'vton_gpu_server_url';

interface TryOnStudioModalProps {
  products: Product[];
  activeProduct: Product;
  selectedColors: Record<string, ColorOption>;
  selectedSizes: Record<string, string>;
  onSelectProduct: (productId: string) => void;
  onSelectColor: (productId: string, color: ColorOption) => void;
  onSelectSize: (productId: string, size: string) => void;
  onApplyDroppedGarment?: (product: Product) => void;
  onOpenDropModal?: () => void;
  onClose: () => void;
}

const HF_TOKEN_STORAGE_KEY = 'vton_hf_token';

function createInitialTailorSnapshot(): TailorMachineSnapshot {
  return {
    stage: 'POSTURE_CHECK',
    posture: evaluateStandingPosture(null),
    scanProgress: 0,
    scanSamples: 0,
    scanTargetSamples: SCAN_TARGET_FRAMES,
    scanElapsedMs: 0,
    awaitingConfirmation: false,
    measurement: null,
    poseLostDuringTryOn: false,
  };
}

export function TryOnStudioModal({
  products,
  activeProduct,
  selectedColors,
  selectedSizes,
  onSelectProduct,
  onSelectColor,
  onSelectSize,
  onApplyDroppedGarment,
  onOpenDropModal,
  onClose,
}: TryOnStudioModalProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const liveCompositeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const threeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlay2dCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoUploadInputRef = useRef<HTMLInputElement | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const threeSceneRef = useRef<ThreeGarmentScene | null>(null);
  const stageSizeRef = useRef<{ width: number; height: number }>({
    width: 640,
    height: 480,
  });

  // Captured clean person frame & AI-baked live garment cache
  const capturedPersonCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestNormPoseRef = useRef<FallbackNormPose | undefined>(undefined);
  const capturedNormPoseRef = useRef<FallbackNormPose | undefined>(undefined);
  const bakedAiCacheRef = useRef<Map<string, BakedAiGarmentLayer>>(new Map());
  const vtonAbortRef = useRef<AbortController | null>(null);
  const activeResultUrlRef = useRef<string | null>(null);

  const [stream, setStream] = useState<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<CameraFacingMode>('user');
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [isSwitchingCamera, setIsSwitchingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Studio display & tracking controls
  const [viewMode, setViewMode] = useState<StudioViewMode>('live');
  const [liveEngine, setLiveEngine] = useState<StudioLiveEngine>('main-webgl2');
  const [custom3dMode, setCustom3dMode] = useState(false);
  const [renderMode, setRenderMode] = useState<RenderMode>('3d');
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [scaleAdjust, setScaleAdjust] = useState(1.0);
  const [yOffsetPx, setYOffsetPx] = useState(0);
  const [heightCm, setHeightCm] = useState(DEFAULT_USER_HEIGHT_CM);
  const [tailorFitMode, setTailorFitMode] = useState<TailorFitMode>('tailored');
  const [tailorSlipCopied, setTailorSlipCopied] = useState(false);
  const [camResLabel, setCamResLabel] = useState<string>('HD');

  // Custom GLB state
  const [customGlbName, setCustomGlbName] = useState<string | null>(null);
  const [tintCustomGlb, setTintCustomGlb] = useState(false);
  const [glbError, setGlbError] = useState<string | null>(null);

  // Optional HD Diffusion AI Photo & Free Colab T4 GPU Server state
  const [vtonProvider, setVtonProvider] = useState<VtonProviderId>('auto');
  const [gpuServerUrl, setGpuServerUrl] = useState<string>(() => {
    try {
      return window.localStorage.getItem(GPU_SERVER_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [gpuHealth, setGpuHealth] = useState<VtonGpuHealthResult | null>(null);
  const [isCheckingGpu, setIsCheckingGpu] = useState(false);
  const [autoStreamAi, setAutoStreamAi] = useState(false);
  const [hfToken, setHfToken] = useState<string>(() => {
    try {
      return window.localStorage.getItem(HF_TOKEN_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [showTokenInput, setShowTokenInput] = useState(false);
  const [serverHasHfToken, setServerHasHfToken] = useState(false);
  const [capturedPersonUrl, setCapturedPersonUrl] = useState<string | null>(null);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [aiProgress, setAiProgress] = useState<VtonProgress | null>(null);
  const [aiElapsedSec, setAiElapsedSec] = useState(0);
  const [aiResult, setAiResult] = useState<VtonResult | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [lastAiGarmentKey, setLastAiGarmentKey] = useState<string | null>(null);
  const [activeBakedAiKey, setActiveBakedAiKey] = useState<string | null>(null);
  const [isBakingAiLive, setIsBakingAiLive] = useState(false);
  const [bakedAiKeys, setBakedAiKeys] = useState<Set<string>>(() => new Set());

  // Tracking telemetry state
  const [trackerStatus, setTrackerStatus] = useState<
    'idle' | 'loading' | 'ready' | 'error'
  >('idle');
  const [trackerError, setTrackerError] = useState<string | null>(null);
  const [fps, setFps] = useState(0);
  const [poseDetected, setPoseDetected] = useState(false);
  const [tailorSnapshot, setTailorSnapshot] = useState<TailorMachineSnapshot>(
    createInitialTailorSnapshot
  );
  const [screenshotSaved, setScreenshotSaved] = useState(false);
  const [sidebarDropBusy, setSidebarDropBusy] = useState(false);
  const [sidebarDropErr, setSidebarDropErr] = useState<string | null>(null);
  const [isSidebarDragOver, setIsSidebarDragOver] = useState(false);

  const tailorMachineRef = useRef<SmartTailorStateMachine>(
    new SmartTailorStateMachine()
  );
  const lastLockedMeasurementRef = useRef<object | null>(null);

  const activeColor = selectedColors[activeProduct.id] ?? activeProduct.colors[0];
  const activeSize = selectedSizes[activeProduct.id] ?? 'M';
  const currentGarmentKey = `${activeProduct.id}:${activeColor.hex}`;

  const tailorRecommendation = useMemo(
    () =>
      tailorSnapshot.measurement
        ? getPakistaniTailorSize(
            tailorSnapshot.measurement.shoulderCm,
            heightCm,
            tailorFitMode
          )
        : null,
    [tailorSnapshot.measurement, heightCm, tailorFitMode]
  );

  const effectiveRecommendedSize =
    tailorRecommendation?.size ??
    tailorSnapshot.measurement?.recommendedSize ??
    null;

  const activeTailorSlip = useMemo(
    () => getPakistaniTailorSlipForSize(activeSize, heightCm, tailorFitMode),
    [activeSize, heightCm, tailorFitMode]
  );

  const fitProfile = useMemo(
    () =>
      computeFitProfile(
        activeSize,
        effectiveRecommendedSize,
        tailorSnapshot.measurement?.scaleMethod,
        tailorFitMode
      ),
    [activeSize, effectiveRecommendedSize, tailorSnapshot.measurement?.scaleMethod, tailorFitMode]
  );

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/vton')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; serverHasToken?: boolean } | null) => {
        if (!cancelled && data?.ok && data.serverHasToken) {
          setServerHasHfToken(true);
        }
      })
      .catch(() => {
        // Ignore offline/unavailable check
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isStaticAiStage =
    isGeneratingAi ||
    Boolean(aiError) ||
    viewMode === 'ai-photo' ||
    (!stream && Boolean(capturedPersonUrl));

  const garmentChangedSinceLastAi =
    viewMode === 'ai-photo' &&
    Boolean(capturedPersonUrl) &&
    !isGeneratingAi &&
    lastAiGarmentKey !== null &&
    lastAiGarmentKey !== currentGarmentKey;

  // Refs synced for lock-free render loop access
  const activeProductRef = useRef(activeProduct);
  const activeColorRef = useRef(activeColor);
  const activeSizeRef = useRef(activeSize);
  const fitProfileRef = useRef(fitProfile);
  const facingModeRef = useRef<CameraFacingMode>(facingMode);
  const viewModeRef = useRef(viewMode);
  const liveEngineRef = useRef<StudioLiveEngine>(liveEngine);
  const custom3dModeRef = useRef(custom3dMode);
  const renderModeRef = useRef(renderMode);
  const showSkeletonRef = useRef(showSkeleton);
  const fitAdjustRef = useRef({ scaleAdjust, yOffsetPx });
  const heightCmRef = useRef(heightCm);
  const tailorFitModeRef = useRef<TailorFitMode>(tailorFitMode);
  const isStaticAiStageRef = useRef(isStaticAiStage);
  const productsRef = useRef(products);
  const onSelectSizeRef = useRef(onSelectSize);

  useEffect(() => {
    preloadGarmentPhotos();
  }, []);

  useEffect(() => {
    activeProductRef.current = activeProduct;
    activeColorRef.current = activeColor;
    activeSizeRef.current = activeSize;
    fitProfileRef.current = fitProfile;

    const scene = threeSceneRef.current;
    if (!scene || custom3dMode) return;

    const key = `${activeProduct.id}:${activeColor.hex}`;
    const cachedBaked = bakedAiCacheRef.current.get(key);
    if (cachedBaked && liveEngine !== 'main-webgl2') {
      scene.setBakedAiGarment(cachedBaked);
      setActiveBakedAiKey(key);
    } else {
      if (scene.hasBakedAiGarment()) {
        scene.clearBakedAiGarment(activeProduct.category, activeColor.hex);
      }
      scene.setBuiltInGarment(
        activeProduct.category,
        activeColor.hex,
        false,
        activeProduct.imageUrl,
        Boolean(activeProduct.preserveOriginalColor)
      );
      setActiveBakedAiKey(null);
    }
  }, [activeProduct, activeColor, activeSize, fitProfile, custom3dMode, liveEngine]);

  useEffect(() => {
    productsRef.current = products;
    onSelectSizeRef.current = onSelectSize;
  }, [products, onSelectSize]);

  useEffect(() => {
    if (threeSceneRef.current?.hasBakedAiGarment()) return;
    threeSceneRef.current?.setColor(
      activeColor.hex,
      tintCustomGlb,
      false,
      activeProduct.imageUrl,
      Boolean(activeProduct.preserveOriginalColor)
    );
  }, [
    activeColor.hex,
    tintCustomGlb,
    activeProduct.imageUrl,
    activeProduct.preserveOriginalColor,
  ]);

  useEffect(() => {
    facingModeRef.current = facingMode;
  }, [facingMode]);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  useEffect(() => {
    custom3dModeRef.current = custom3dMode;
  }, [custom3dMode]);

  useEffect(() => {
    renderModeRef.current = renderMode;
  }, [renderMode]);

  useEffect(() => {
    showSkeletonRef.current = showSkeleton;
  }, [showSkeleton]);

  useEffect(() => {
    fitAdjustRef.current = { scaleAdjust, yOffsetPx };
  }, [scaleAdjust, yOffsetPx]);

  useEffect(() => {
    heightCmRef.current = heightCm;
  }, [heightCm]);

  useEffect(() => {
    tailorFitModeRef.current = tailorFitMode;
  }, [tailorFitMode]);

  useEffect(() => {
    isStaticAiStageRef.current = isStaticAiStage;
  }, [isStaticAiStage]);

  useEffect(() => {
    try {
      if (hfToken.trim()) {
        window.localStorage.setItem(HF_TOKEN_STORAGE_KEY, hfToken.trim());
      } else {
        window.localStorage.removeItem(HF_TOKEN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [hfToken]);

  useEffect(() => {
    try {
      if (gpuServerUrl.trim()) {
        window.localStorage.setItem(GPU_SERVER_STORAGE_KEY, gpuServerUrl.trim());
      } else {
        window.localStorage.removeItem(GPU_SERVER_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [gpuServerUrl]);

  useEffect(() => {
    liveEngineRef.current = liveEngine;
    if (liveEngine === 'rigged3d' || liveEngine === 'photo2d') {
      threeSceneRef.current?.setLiveEngine(liveEngine);
    }
  }, [liveEngine]);

  useEffect(() => {
    if (!isGeneratingAi) return;
    const id = window.setInterval(() => {
      setAiElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isGeneratingAi]);

  const revokeActiveResultUrl = useCallback(() => {
    if (
      activeResultUrlRef.current &&
      activeResultUrlRef.current.startsWith('blob:')
    ) {
      URL.revokeObjectURL(activeResultUrlRef.current);
    }
    activeResultUrlRef.current = null;
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setStream(null);
    setPoseDetected(false);
    setFps(0);
    setTrackerStatus('idle');
    tailorMachineRef.current.reset();
    lastLockedMeasurementRef.current = null;
    setTailorSnapshot(createInitialTailorSnapshot());
  }, []);

  const handleRemeasure = useCallback(() => {
    tailorMachineRef.current.reset();
    lastLockedMeasurementRef.current = null;
    setTailorSnapshot(createInitialTailorSnapshot());
    setViewMode('live');
  }, []);

  const handleProceedToTryOn = useCallback(() => {
    tailorMachineRef.current.proceedToTryOn();
    setTailorSnapshot((prev) => ({
      ...prev,
      stage: 'TRY_ON',
      awaitingConfirmation: false,
    }));
  }, []);

  const acquireCameraStream = useCallback(
    async (
      targetFacing: CameraFacingMode,
      exact = false
    ): Promise<MediaStream> => {
      const facingConstraint = exact ? { exact: targetFacing } : targetFacing;
      try {
        return await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: facingConstraint,
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        });
      } catch (err) {
        if (
          exact &&
          err instanceof DOMException &&
          (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')
        ) {
          throw err;
        }
        return await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facingConstraint },
          audio: false,
        });
      }
    },
    []
  );

  const startCamera = useCallback(
    async (targetFacing: CameraFacingMode = 'user') => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'Camera API is unavailable in this browser context. Open over localhost or HTTPS.'
        );
        return;
      }

      setIsStartingCamera(true);
      setCameraError(null);
      setTrackerError(null);

      try {
        const mediaStream = await acquireCameraStream(targetFacing, false);
        facingModeRef.current = targetFacing;
        setFacingMode(targetFacing);
        streamRef.current = mediaStream;
        setStream(mediaStream);
      } catch (err) {
        const message =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Camera permission was denied. Please allow camera access in your browser bar and try again.'
            : err instanceof DOMException && err.name === 'NotFoundError'
              ? 'No webcam was detected on this device.'
              : 'Unable to access camera. Check permissions or close other apps using the webcam.';
        setCameraError(message);
      } finally {
        setIsStartingCamera(false);
      }
    },
    [acquireCameraStream]
  );

  const switchCamera = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || isSwitchingCamera) {
      return;
    }

    const prevFacing = facingModeRef.current;
    const nextFacing: CameraFacingMode =
      prevFacing === 'user' ? 'environment' : 'user';
    const prevDeviceId =
      streamRef.current?.getVideoTracks()[0]?.getSettings?.().deviceId;

    setIsSwitchingCamera(true);
    setCameraError(null);
    setTrackerError(null);

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    try {
      let nextStream: MediaStream | null = null;
      let resolvedFacing: CameraFacingMode = nextFacing;

      try {
        nextStream = await acquireCameraStream(nextFacing, true);
      } catch (err) {
        // Fallback for multi-camera desktops whose USB webcams lack facingMode metadata
        if (navigator.mediaDevices.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoInputs = devices.filter((d) => d.kind === 'videoinput');
          if (videoInputs.length > 1) {
            const curIdx = videoInputs.findIndex(
              (d) => d.deviceId === prevDeviceId
            );
            const altDevice =
              videoInputs[(curIdx + 1) % videoInputs.length] ?? videoInputs[0];
            nextStream = await navigator.mediaDevices.getUserMedia({
              video: {
                deviceId: { exact: altDevice.deviceId },
                width: { ideal: 640 },
                height: { ideal: 480 },
              },
              audio: false,
            });
            resolvedFacing = /back|rear|environment/i.test(altDevice.label)
              ? 'environment'
              : 'user';
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }

      if (nextStream) {
        facingModeRef.current = resolvedFacing;
        setFacingMode(resolvedFacing);
        streamRef.current = nextStream;
        setStream(nextStream);
      }
    } catch (err) {
      // Recover previous camera stream so user is never left on a blank view
      try {
        const fallbackStream = await acquireCameraStream(prevFacing, false);
        facingModeRef.current = prevFacing;
        setFacingMode(prevFacing);
        streamRef.current = fallbackStream;
        setStream(fallbackStream);
      } catch {
        setStream(null);
      }

      const message =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Camera permission denied while switching lenses.'
          : nextFacing === 'environment'
            ? 'No rear camera found on this device. Keeping the front camera active.'
            : 'Unable to switch to the front camera on this device.';
      setCameraError(message);
    } finally {
      setIsSwitchingCamera(false);
    }
  }, [acquireCameraStream, isSwitchingCamera]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled && !streamRef.current) {
        void startCamera('user');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [startCamera]);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  // Synchronized frame-locked Live Clothing Replacement + BlazePose loop
  useEffect(() => {
    if (!stream) return;

    const stageEl = stageRef.current;
    const liveCanvas = liveCompositeCanvasRef.current;
    const threeCanvas = threeCanvasRef.current;
    const overlayCanvas = overlay2dCanvasRef.current;
    const videoEl = videoRef.current;
    if (!stageEl || !liveCanvas || !threeCanvas || !overlayCanvas || !videoEl) {
      return;
    }

    const scene = new ThreeGarmentScene(threeCanvas);
    threeSceneRef.current = scene;
    if (
      liveEngineRef.current === 'rigged3d' ||
      liveEngineRef.current === 'photo2d'
    ) {
      scene.setLiveEngine(liveEngineRef.current);
    }
    scene.setBuiltInGarment(
      activeProductRef.current.category,
      activeColorRef.current.hex,
      false,
      activeProductRef.current.imageUrl,
      Boolean(activeProductRef.current.preserveOriginalColor)
    );

    const clothReplacer = new LiveClothReplacer();
    const maskTracker = new VideoConfidenceMaskTracker();
    const lockedFrameCanvas = document.createElement('canvas');
    const lockedFrameCtx = lockedFrameCanvas.getContext('2d');

    const syncStageSize = () => {
      const rect = stageEl.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      stageSizeRef.current = { width: w, height: h };

      liveCanvas.width = w;
      liveCanvas.height = h;

      scene.resize(w, h);

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      overlayCanvas.width = Math.round(w * dpr);
      overlayCanvas.height = Math.round(h * dpr);
      const ctx = overlayCanvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    syncStageSize();
    const resizeObserver = new ResizeObserver(syncStageSize);
    resizeObserver.observe(stageEl);

    let cancelled = false;
    let rafId = 0;
    let lastVideoTime = -1;
    let frameCount = 0;
    let fpsWindowStart = performance.now();
    let lastUiSync = 0;
    let lastStageSeen = tailorMachineRef.current.getStage();
    let lastAwaitingSeen = false;
    let currentPose: TrackedPose | null = null;
    const smoother = new PoseSmoother(0.34, 12);

    setTrackerStatus('loading');
    setTrackerError(null);

    Promise.all([getPoseLandmarker(), getVideoClothSegmenter()])
      .then(([landmarker, segmenter]) => {
        if (cancelled) return;
        setTrackerStatus('ready');

        const tick = () => {
          if (cancelled) return;

          const now = performance.now();
          const { width: stageW, height: stageH } = stageSizeRef.current;

          if (
            !isStaticAiStageRef.current &&
            videoEl.readyState >= 2 &&
            videoEl.videoWidth > 0 &&
            videoEl.currentTime !== lastVideoTime
          ) {
            lastVideoTime = videoEl.currentTime;

            const mirrored = facingModeRef.current === 'user';
            const useThreePhotometric =
              liveEngineRef.current === 'rigged3d' ||
              liveEngineRef.current === 'photo2d';

            let frameSource: HTMLVideoElement | HTMLCanvasElement = videoEl;
            let frameW = videoEl.videoWidth;
            let frameH = videoEl.videoHeight;
            if (useThreePhotometric && !custom3dModeRef.current && lockedFrameCtx) {
              const snapW = Math.min(640, videoEl.videoWidth);
              const snapH = Math.max(
                1,
                Math.round((videoEl.videoHeight * snapW) / videoEl.videoWidth)
              );
              if (
                lockedFrameCanvas.width !== snapW ||
                lockedFrameCanvas.height !== snapH
              ) {
                lockedFrameCanvas.width = snapW;
                lockedFrameCanvas.height = snapH;
              }
              lockedFrameCtx.drawImage(videoEl, 0, 0, snapW, snapH);
              frameSource = lockedFrameCanvas;
              frameW = snapW;
              frameH = snapH;
            }

            const poseRes = detectPoseFrame(landmarker, frameSource, now);
            currentPose = smoother.update(
              poseRes.landmarks?.[0],
              frameW,
              frameH,
              stageW,
              stageH,
              poseRes.worldLandmarks?.[0],
              mirrored
            );

            if (currentPose?.detected) {
              latestNormPoseRef.current = {
                uAnchor: currentPose.neckAnchor.x / Math.max(1, stageW),
                vAnchor: currentPose.neckAnchor.y / Math.max(1, stageH),
                shoulderWidthNorm:
                  currentPose.shoulderWidth / Math.max(1, stageW),
                rollAngle: currentPose.rollAngle,
                yawAngle: currentPose.yawAngle,
              };
            }

            const snapshot = tailorMachineRef.current.update(
              currentPose,
              heightCmRef.current,
              now,
              tailorFitModeRef.current
            );

            // Auto-default catalog sizes to locked recommended_size once when measurement locks
            if (
              snapshot.measurement &&
              snapshot.measurement !== lastLockedMeasurementRef.current
            ) {
              lastLockedMeasurementRef.current = snapshot.measurement;
              const recSize = getPakistaniTailorSize(
                snapshot.measurement.shoulderCm,
                heightCmRef.current,
                tailorFitModeRef.current
              ).size;
              for (const prod of productsRef.current) {
                onSelectSizeRef.current(
                  prod.id,
                  toAvailableCatalogSize(recSize, prod.sizes)
                );
              }
              const activeProd = activeProductRef.current;
              const nextCatalogSize = toAvailableCatalogSize(
                recSize,
                activeProd.sizes
              );
              activeSizeRef.current = nextCatalogSize;
              fitProfileRef.current = computeFitProfile(
                nextCatalogSize,
                recSize,
                snapshot.measurement.scaleMethod,
                tailorFitModeRef.current
              );
            }

            const { scaleAdjust: sAdj, yOffsetPx: yOff } = fitAdjustRef.current;
            const allowGarmentRender =
              viewModeRef.current === 'live' &&
              snapshot.stage === 'TRY_ON' &&
              !snapshot.awaitingConfirmation &&
              !snapshot.poseLostDuringTryOn;

            const loopRecSize = snapshot.measurement
              ? getPakistaniTailorSize(
                  snapshot.measurement.shoulderCm,
                  heightCmRef.current,
                  tailorFitModeRef.current
                ).size
              : null;

            const activeFitProfile = computeFitProfile(
              activeSizeRef.current,
              loopRecSize,
              snapshot.measurement?.scaleMethod,
              tailorFitModeRef.current
            );

            if (custom3dModeRef.current) {
              // Optional Custom 3D .glb mode
              const mode = renderModeRef.current;
              scene.updatePose(currentPose, {
                visible: allowGarmentRender && mode === '3d',
                scaleAdjust: sAdj,
                yOffsetPx: yOff,
                sleeveType: activeProductRef.current.sleeve_type,
                fitProfile: activeFitProfile,
              });
              const ctx2d = overlayCanvas.getContext('2d');
              if (ctx2d) {
                render2DOverlay(ctx2d, stageW, stageH, currentPose, {
                  drawGarment: allowGarmentRender && mode === '2d',
                  drawSkeleton: showSkeletonRef.current,
                  drawChinOcclusion: allowGarmentRender,
                  videoEl,
                  mirrored,
                  garmentType: activeProductRef.current.category,
                  sleeveType: activeProductRef.current.sleeve_type,
                  colorHex: activeColorRef.current.hex,
                  imageUrl: activeProductRef.current.imageUrl,
                  preserveOriginalColor:
                    activeProductRef.current.preserveOriginalColor,
                  fitProfile: activeFitProfile,
                  scaleAdjust: sAdj,
                  yOffsetPx: yOff,
                });
              }
            } else if (
              liveEngineRef.current === 'rigged3d' ||
              liveEngineRef.current === 'photo2d'
            ) {
              // Single-context GPU WebGL 3D Rigged (360°) / Photometric Cloth Blend locked to same frame
              const maskFrame = allowGarmentRender
                ? maskTracker.update(
                    frameSource,
                    segmenter,
                    now,
                    mirrored,
                    currentPose?.motionPx ?? 0
                  )
                : null;

              scene.renderPhotometricFrame(
                frameSource,
                currentPose,
                {
                  visible: allowGarmentRender,
                  scaleAdjust: sAdj,
                  yOffsetPx: yOff,
                  sleeveType: activeProductRef.current.sleeve_type,
                  fitProfile: activeFitProfile,
                },
                {
                  enabled: allowGarmentRender,
                  mirrored,
                  sleeveType: activeProductRef.current.sleeve_type,
                  maskFrame,
                }
              );

              const ctx2d = overlayCanvas.getContext('2d');
              if (ctx2d) {
                ctx2d.clearRect(0, 0, stageW, stageH);
                if (showSkeletonRef.current && currentPose?.detected) {
                  drawPoseSkeleton(
                    ctx2d,
                    currentPose,
                    activeProductRef.current.sleeve_type
                  );
                }
              }
            } else {
              // origin/main default: WebGL2 8×8 Articulated Mesh + Skin-Only Occlusion
              const liveCtx = liveCanvas.getContext('2d');
              if (liveCtx) {
                clothReplacer.processAndRender(
                  liveCtx,
                  stageW,
                  stageH,
                  videoEl,
                  currentPose,
                  segmenter,
                  now,
                  {
                    enabled: allowGarmentRender,
                    mirrored,
                    productId: activeProductRef.current.id,
                    garmentType: activeProductRef.current.category,
                    sleeveType: activeProductRef.current.sleeve_type,
                    colorHex: activeColorRef.current.hex,
                    imageUrl: activeProductRef.current.imageUrl,
                    preserveOriginalColor:
                      activeProductRef.current.preserveOriginalColor,
                    fitProfile: activeFitProfile,
                    scaleAdjust: sAdj,
                    yOffsetPx: yOff,
                    showSkeleton: showSkeletonRef.current,
                    threeCanvas: null,
                    onSampleAmbient: undefined,
                  }
                );
              }
            }

            frameCount += 1;
            if (now - fpsWindowStart >= 500) {
              const currentFps = Math.round(
                (frameCount * 1000) / Math.max(1, now - fpsWindowStart)
              );
              setFps(currentFps);
              frameCount = 0;
              fpsWindowStart = now;
            }

            const stageChanged =
              snapshot.stage !== lastStageSeen ||
              snapshot.awaitingConfirmation !== lastAwaitingSeen;

            // Throttle React UI telemetry updates to ~4 Hz so RAF render loop never triggers per-frame re-renders
            if (stageChanged || now - lastUiSync >= 240) {
              lastUiSync = now;
              lastStageSeen = snapshot.stage;
              lastAwaitingSeen = snapshot.awaitingConfirmation;
              setPoseDetected(Boolean(currentPose?.detected));
              setTailorSnapshot(snapshot);
            }
          }

          rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
      })
      .catch((err) => {
        if (cancelled) return;
        setTrackerStatus('error');
        setTrackerError(
          err instanceof Error
            ? `Failed to initialize MediaPipe models: ${err.message}`
            : 'Failed to load live segmentation & pose models.'
        );
      });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      scene.dispose();
      threeSceneRef.current = null;
    };
  }, [stream]);

  useEffect(() => {
    return () => {
      vtonAbortRef.current?.abort();
      revokeActiveResultUrl();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, [revokeActiveResultUrl]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        vtonAbortRef.current?.abort();
        stopCamera();
        onClose();
        return;
      }

      const target = event.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (!isTyping && event.key.toLowerCase() === 'r' && streamRef.current) {
        handleRemeasure();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleRemeasure, onClose, stopCamera]);

  const handleToggleTailorFitMode = () => {
    const nextMode: TailorFitMode =
      tailorFitMode === 'tailored' ? 'regular' : 'tailored';
    setTailorFitMode(nextMode);
    if (tailorSnapshot.measurement) {
      const nextRec = getPakistaniTailorSize(
        tailorSnapshot.measurement.shoulderCm,
        heightCm,
        nextMode
      ).size;
      const mappedCatalogSize = toAvailableCatalogSize(
        nextRec,
        activeProduct.sizes
      );
      onSelectSize(activeProduct.id, mappedCatalogSize);
    }
  };

  const handleCopyTailorSlip = async () => {
    const measuredLine = tailorSnapshot.measurement
      ? `Body Shoulder: ${tailorSnapshot.measurement.shoulderCm.toFixed(1)} cm (${cmToInches(
          tailorSnapshot.measurement.shoulderCm
        ).toFixed(1)}") | Recommended Size: ${effectiveRecommendedSize ?? activeTailorSlip.size}\n`
      : '';

    const slipText =
      `VTON Smart Tailor Slip (Size ${activeTailorSlip.size} · ${activeTailorSlip.fitLabel})\n` +
      `Height: ${Math.round(heightCm)} cm | ${measuredLine}` +
      `Teera (Shoulder): ${activeTailorSlip.teeraRange}\n` +
      `Chaati (Chest): ${activeTailorSlip.chestRange}\n` +
      `Lambai (Kameez): ${activeTailorSlip.kameezLength}\n` +
      `Shalwar: ${activeTailorSlip.shalwarLength}\n` +
      `Gala (Collar): ${activeTailorSlip.collar}`;

    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(slipText);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      const ta = document.createElement('textarea');
      ta.value = slipText;
      ta.setAttribute('readonly', 'true');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        copied = true;
      } catch {
        // Ignore
      }
      document.body.removeChild(ta);
    }

    if (copied) {
      setTailorSlipCopied(true);
      window.setTimeout(() => setTailorSlipCopied(false), 2000);
    }
  };

  const handleClose = () => {
    vtonAbortRef.current?.abort();
    stopCamera();
    onClose();
  };

  const captureCleanWebcamCanvas = useCallback((): HTMLCanvasElement | null => {
    const videoEl = videoRef.current;
    if (!videoEl || videoEl.videoWidth <= 0 || videoEl.readyState < 2) {
      return null;
    }
    const { width: stageW, height: stageH } = stageSizeRef.current;
    const safeStageW = Math.max(1, stageW);
    const safeStageH = Math.max(1, stageH);
    const targetW = Math.min(1024, Math.max(640, safeStageW));
    const targetH = Math.round((targetW * safeStageH) / safeStageW);

    const out = document.createElement('canvas');
    out.width = targetW;
    out.height = targetH;
    const ctx = out.getContext('2d');
    if (!ctx) return null;

    const { drawW, drawH, offsetX, offsetY } = getObjectCoverRect(
      videoEl.videoWidth,
      videoEl.videoHeight,
      targetW,
      targetH
    );

    ctx.save();
    if (facingModeRef.current === 'user') {
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(videoEl, offsetX, offsetY, drawW, drawH);
    ctx.restore();

    return out;
  }, []);

  const executeAiTryOn = useCallback(
    async (
      personCanvas: HTMLCanvasElement,
      productOverride?: Product,
      colorOverride?: ColorOption
    ) => {
      const targetProduct = productOverride ?? activeProduct;
      const targetColor =
        colorOverride ??
        selectedColors[targetProduct.id] ??
        targetProduct.colors[0];

      vtonAbortRef.current?.abort();
      const controller = new AbortController();
      vtonAbortRef.current = controller;

      setIsGeneratingAi(true);
      setAiElapsedSec(0);
      setAiError(null);
      setViewMode('ai-photo');

      const requestedKey = `${targetProduct.id}:${targetColor.hex}`;
      capturedNormPoseRef.current = latestNormPoseRef.current;
      setAiProgress({
        stage: 'preparing',
        modelLabel: 'Open-Source HD AI',
        message: 'Preparing clean frame & garment prompt...',
      });

      try {
        const result = await runOpenSourceVton({
          personCanvas,
          garmentType: targetProduct.category,
          garmentName: targetProduct.name,
          garmentCategoryLabel: targetProduct.categoryLabel,
          fabric: targetProduct.fabric,
          fit: targetProduct.fit,
          colorName: targetColor.name,
          colorHex: targetColor.hex,
          imageUrl: targetProduct.imageUrl,
          preserveOriginalColor: targetProduct.preserveOriginalColor,
          provider: vtonProvider,
          gpuServerUrl: gpuServerUrl.trim() || undefined,
          hfToken,
          signal: controller.signal,
          onProgress: (progress) => setAiProgress(progress),
        });

        if (controller.signal.aborted) return;

        revokeActiveResultUrl();
        activeResultUrlRef.current = result.imageUrl;
        setAiResult(result);
        setLastAiGarmentKey(requestedKey);

        // Extract synthesized garment in background for optional AI-Baked Live Try-On
        const poseSnapshot = capturedNormPoseRef.current;
        setIsBakingAiLive(true);
        extractAiGarmentLayer(result.imageUrl, poseSnapshot)
          .then((layer) => {
            if (controller.signal.aborted) return;
            bakedAiCacheRef.current.set(requestedKey, layer);
            setBakedAiKeys((prev) => {
              const next = new Set(prev);
              next.add(requestedKey);
              return next;
            });
          })
          .catch(() => {
            // Optional background bake; static HD AI photo remains available.
          })
          .finally(() => {
            setIsBakingAiLive(false);
          });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setAiError(
          err instanceof Error
            ? err.message
            : 'Open-Source AI Try-On generation failed.'
        );
      } finally {
        setIsGeneratingAi(false);
        setAiProgress(null);
      }
    },
    [
      activeProduct,
      gpuServerUrl,
      hfToken,
      revokeActiveResultUrl,
      selectedColors,
      vtonProvider,
    ]
  );

  const handleTestGpuConnection = useCallback(async () => {
    const trimmed = gpuServerUrl.trim();
    if (!trimmed) {
      setGpuHealth({
        ok: false,
        error: 'Paste your Colab trycloudflare.com URL first.',
      });
      return;
    }
    setIsCheckingGpu(true);
    try {
      const res = await checkVtonGpuHealth(trimmed);
      setGpuHealth(res);
      if (res.ok) {
        setVtonProvider('colab-gpu');
      }
    } catch (err) {
      setGpuHealth({
        ok: false,
        error: err instanceof Error ? err.message : 'Health check failed.',
      });
    } finally {
      setIsCheckingGpu(false);
    }
  }, [gpuServerUrl]);

  const handleWearAiLive = useCallback(() => {
    const cached = bakedAiCacheRef.current.get(currentGarmentKey);
    const scene = threeSceneRef.current;
    if (!cached || !scene) return;
    setCustom3dMode(false);
    setLiveEngine('photo2d');
    setRenderMode('3d');
    scene.setBakedAiGarment(cached);
    setActiveBakedAiKey(currentGarmentKey);
    setViewMode('live');
  }, [currentGarmentKey]);

  const handleResetBakedAiLive = useCallback(() => {
    const scene = threeSceneRef.current;
    if (scene) {
      scene.clearBakedAiGarment(activeProduct.category, activeColor.hex);
      scene.setBuiltInGarment(
        activeProduct.category,
        activeColor.hex,
        false,
        activeProduct.imageUrl,
        Boolean(activeProduct.preserveOriginalColor)
      );
    }
    setActiveBakedAiKey(null);
  }, [activeColor.hex, activeProduct]);

  useEffect(() => {
    if (
      !autoStreamAi ||
      !stream ||
      !gpuServerUrl.trim() ||
      viewMode !== 'ai-photo' ||
      isGeneratingAi ||
      Boolean(aiError)
    ) {
      return;
    }
    const id = window.setTimeout(() => {
      const fresh = captureCleanWebcamCanvas();
      if (fresh) {
        capturedPersonCanvasRef.current = fresh;
        setCapturedPersonUrl(fresh.toDataURL('image/jpeg', 0.92));
        void executeAiTryOn(fresh);
      }
    }, 1500);
    return () => window.clearTimeout(id);
  }, [
    aiError,
    autoStreamAi,
    captureCleanWebcamCanvas,
    executeAiTryOn,
    gpuServerUrl,
    isGeneratingAi,
    stream,
    viewMode,
  ]);

  const handleGenerateAiPhoto = useCallback(async () => {
    let personCanvas = capturedPersonCanvasRef.current;

    if (stream && !isStaticAiStage) {
      const freshCanvas = captureCleanWebcamCanvas();
      if (!freshCanvas) {
        setAiError('Webcam frame is not ready yet. Wait a second and try again.');
        return;
      }
      capturedPersonCanvasRef.current = freshCanvas;
      setCapturedPersonUrl(freshCanvas.toDataURL('image/jpeg', 0.92));
      personCanvas = freshCanvas;
    } else if (!personCanvas && stream) {
      const freshCanvas = captureCleanWebcamCanvas();
      if (freshCanvas) {
        capturedPersonCanvasRef.current = freshCanvas;
        setCapturedPersonUrl(freshCanvas.toDataURL('image/jpeg', 0.92));
        personCanvas = freshCanvas;
      }
    }

    if (!personCanvas) {
      setAiError('Enable the live camera or upload a photo first.');
      return;
    }

    await executeAiTryOn(personCanvas);
  }, [captureCleanWebcamCanvas, executeAiTryOn, isStaticAiStage, stream]);

  const handlePhotoUploadForAi = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        capturedPersonCanvasRef.current = canvas;
        setCapturedPersonUrl(canvas.toDataURL('image/jpeg', 0.92));
        revokeActiveResultUrl();
        setAiResult(null);
        setAiError(null);
        void executeAiTryOn(canvas);
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setAiError('Could not read the selected photo file.');
    };
    img.src = url;
  };

  const handleCancelAi = () => {
    vtonAbortRef.current?.abort();
    setIsGeneratingAi(false);
    setAiProgress(null);
    setAiError(null);
    if (stream) {
      setViewMode('live');
    }
  };

  const handleSwitchMode = (nextMode: StudioViewMode) => {
    setAiError(null);
    if (nextMode === 'live') {
      setViewMode('live');
      return;
    }
    if (nextMode === 'ai-photo') {
      if (aiResult && lastAiGarmentKey === currentGarmentKey) {
        setViewMode('ai-photo');
      } else {
        void handleGenerateAiPhoto();
      }
      return;
    }
    setViewMode('original');
  };

  const handleSidebarSelectProduct = (productId: string) => {
    if (customGlbName) {
      handleResetBuiltInModel();
    }
    onSelectProduct(productId);
    const nextProd = products.find((p) => p.id === productId);
    if (
      nextProd &&
      viewMode === 'ai-photo' &&
      capturedPersonCanvasRef.current
    ) {
      const nextCol = selectedColors[nextProd.id] ?? nextProd.colors[0];
      void executeAiTryOn(capturedPersonCanvasRef.current, nextProd, nextCol);
    }
  };

  const handleSidebarSelectColor = (productId: string, color: ColorOption) => {
    onSelectColor(productId, color);
    if (
      productId === activeProduct.id &&
      viewMode === 'ai-photo' &&
      capturedPersonCanvasRef.current
    ) {
      void executeAiTryOn(capturedPersonCanvasRef.current, activeProduct, color);
    }
  };

  const handleGlbUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!threeSceneRef.current) {
      setGlbError('Start the live camera first before loading a custom .glb model.');
      return;
    }

    setGlbError(null);
    try {
      await threeSceneRef.current.loadCustomGlb(
        file,
        activeColor.hex,
        tintCustomGlb
      );
      setCustomGlbName(file.name);
      setCustom3dMode(true);
      setRenderMode('3d');
      setViewMode('live');
    } catch {
      setGlbError('Could not parse this .glb/.gltf file. Try a standard glTF binary (.glb).');
    }
  };

  const handleResetBuiltInModel = () => {
    setCustomGlbName(null);
    setGlbError(null);
    setCustom3dMode(false);
    threeSceneRef.current?.clearCustomGlb(
      activeProduct.category,
      activeColor.hex
    );
    threeSceneRef.current?.setBuiltInGarment(
      activeProduct.category,
      activeColor.hex,
      false,
      activeProduct.imageUrl,
      Boolean(activeProduct.preserveOriginalColor)
    );
  };

  const handleSidebarDropShirt = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsSidebarDragOver(false);
    if (!onApplyDroppedGarment) return;
    setSidebarDropBusy(true);
    setSidebarDropErr(null);
    try {
      const rawUrl = await resolveDataTransferToDataUrl(event.dataTransfer);
      const processedDataUrl = await processDataUrlBackground(rawUrl, true);
      const droppedProd = buildDroppedTryOnProduct({
        name: 'External Dropped Shirt',
        category: activeProduct.category,
        sleeveType: activeProduct.sleeve_type,
        processedDataUrl,
      });
      onApplyDroppedGarment(droppedProd);
    } catch (err) {
      setSidebarDropErr(
        err instanceof Error ? err.message : 'Could not load dropped shirt.'
      );
    } finally {
      setSidebarDropBusy(false);
    }
  };

  const handleCaptureScreenshot = () => {
    if (aiResult && viewMode === 'ai-photo') {
      const link = document.createElement('a');
      link.href = aiResult.imageUrl;
      const slug = `${activeProduct.id}-${activeColor.name.toLowerCase().replace(/\s+/g, '-')}`;
      link.download = `vton-ai-${slug}.png`;
      link.click();
      setScreenshotSaved(true);
      window.setTimeout(() => setScreenshotSaved(false), 2200);
      return;
    }

    const { width: stageW, height: stageH } = stageSizeRef.current;
    if (stageW <= 0 || stageH <= 0 || !stream) return;

    const out = document.createElement('canvas');
    out.width = stageW;
    out.height = stageH;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    if (!custom3dMode && liveEngine === 'main-webgl2' && liveCompositeCanvasRef.current) {
      ctx.drawImage(liveCompositeCanvasRef.current, 0, 0, stageW, stageH);
    } else if (!custom3dMode && threeCanvasRef.current) {
      ctx.drawImage(threeCanvasRef.current, 0, 0, stageW, stageH);
      if (showSkeleton && overlay2dCanvasRef.current) {
        ctx.drawImage(overlay2dCanvasRef.current, 0, 0, stageW, stageH);
      }
    } else {
      const videoEl = videoRef.current;
      const threeCanvas = threeCanvasRef.current;
      const overlayCanvas = overlay2dCanvasRef.current;
      if (!videoEl || !threeCanvas || !overlayCanvas || videoEl.videoWidth <= 0) {
        return;
      }

      const { drawW, drawH, offsetX, offsetY } = getObjectCoverRect(
        videoEl.videoWidth,
        videoEl.videoHeight,
        stageW,
        stageH
      );
      ctx.save();
      if (facingModeRef.current === 'user') {
        ctx.translate(stageW, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(videoEl, offsetX, offsetY, drawW, drawH);
      ctx.restore();

      if (viewMode === 'live' && renderMode === '3d') {
        ctx.drawImage(threeCanvas, 0, 0, stageW, stageH);
      }
      ctx.drawImage(overlayCanvas, 0, 0, stageW, stageH);
    }

    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.beginPath();
    ctx.roundRect(14, stageH - 44, 300, 30, 8);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.fillText(
      `VTON Studio · ${activeProduct.name} (${activeSize})`,
      24,
      stageH - 25
    );
    ctx.restore();

    const dataUrl = out.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = dataUrl;
    const slug = `${activeProduct.id}-${activeColor.name.toLowerCase().replace(/\s+/g, '-')}`;
    link.download = `vton-live-${slug}.png`;
    link.click();

    setScreenshotSaved(true);
    window.setTimeout(() => setScreenshotSaved(false), 2200);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-0 backdrop-blur-xs sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Virtual Try-On Studio"
    >
      <div className="flex h-[100dvh] max-h-[100dvh] w-full max-w-6xl flex-col overflow-hidden rounded-none bg-white shadow-2xl sm:h-auto sm:max-h-[94dvh] sm:rounded-2xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 sm:px-5 sm:py-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-600 text-white">
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-slate-900 sm:text-base">
                Virtual Try-On Studio
              </h2>
              <p className="truncate text-[11px] text-slate-500 sm:text-xs">
                Applying:{' '}
                <span className="font-medium text-slate-800">
                  {activeProduct.name}
                </span>{' '}
                · {activeColor.name} · Size {activeSize}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Try-On Studio"
            className="shrink-0 cursor-pointer rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Split Body */}
        <div className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12">
          {/* Left: Synchronized Real-Time Clothing Replacement + HD AI Stage */}
          <div className="flex flex-col justify-between bg-slate-950 p-2.5 sm:p-4 lg:col-span-8">
            <div
              ref={stageRef}
              className="relative flex min-h-[340px] w-full flex-col overflow-hidden rounded-xl bg-slate-900 ring-1 ring-white/10 sm:block sm:min-h-0 sm:aspect-[4/3]"
            >
              <input
                ref={photoUploadInputRef}
                type="file"
                accept="image/*"
                onChange={handlePhotoUploadForAi}
                className="hidden"
              />

              {stream ? (
                <>
                  {/* Raw video is shown directly in Custom 3D mode or while models are loading */}
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    onLoadedMetadata={(e) => {
                      const h = e.currentTarget.videoHeight;
                      setCamResLabel(
                        h >= 1000 ? '1080p' : h >= 700 ? '720p' : '480p'
                      );
                    }}
                    className={`h-full w-full object-cover ${
                      facingMode === 'user' ? '-scale-x-100' : ''
                    } ${
                      isStaticAiStage ||
                      (!custom3dMode && trackerStatus === 'ready')
                        ? 'pointer-events-none opacity-0'
                        : ''
                    }`}
                  />

                  {/* origin/main default: WebGL2 8×8 Articulated Mesh canvas */}
                  <canvas
                    ref={liveCompositeCanvasRef}
                    className={`pointer-events-none absolute inset-0 h-full w-full object-cover ${
                      isStaticAiStage ||
                      custom3dMode ||
                      liveEngine !== 'main-webgl2' ||
                      trackerStatus !== 'ready'
                        ? 'hidden'
                        : ''
                    }`}
                  />

                  {/* WebGL 3D Rigged (360°) / Photo Blend / Custom 3D .glb canvas */}
                  <canvas
                    ref={threeCanvasRef}
                    className={`pointer-events-none absolute inset-0 h-full w-full ${
                      isStaticAiStage ||
                      (!custom3dMode &&
                        (liveEngine === 'main-webgl2' ||
                          trackerStatus !== 'ready')) ||
                      (custom3dMode && renderMode !== '3d')
                        ? 'hidden'
                        : ''
                    }`}
                  />
                  <canvas
                    ref={overlay2dCanvasRef}
                    className={`pointer-events-none absolute inset-0 h-full w-full ${
                      isStaticAiStage ||
                      (!custom3dMode &&
                        (liveEngine === 'main-webgl2' || !showSkeleton))
                        ? 'hidden'
                        : ''
                    }`}
                  />
                </>
              ) : (
                !isStaticAiStage && (
                  <div className="flex min-h-[340px] flex-1 flex-col items-center justify-center px-4 py-6 text-center sm:h-full sm:px-6">
                    <div className="mb-2.5 rounded-2xl bg-white/5 p-2.5 ring-1 ring-white/10 sm:mb-3 sm:p-3">
                      <GarmentPreview
                        type={activeProduct.category}
                        colorHex={activeColor.hex}
                        className="h-24 w-24 sm:h-36 sm:w-36"
                      />
                    </div>
                    <h3 className="text-base font-semibold text-white">
                      {isStartingCamera
                        ? 'Opening Live Camera...'
                        : `Try On ${activeProduct.name}`}
                    </h3>
                    <p className="mt-1 max-w-md text-xs text-slate-300">
                      Enable your camera for instant real-time clothing replacement,
                      or upload any photo for HD AI diffusion try-on.
                    </p>

                    {cameraError && (
                      <p className="mt-3 max-w-md rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                        {cameraError}
                      </p>
                    )}

                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => void startCamera(facingMode)}
                        disabled={isStartingCamera}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <Camera className="h-4 w-4" />
                        {isStartingCamera ? 'Starting Camera...' : 'Enable Live Camera'}
                      </button>

                      <button
                        type="button"
                        onClick={() => photoUploadInputRef.current?.click()}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20"
                      >
                        <ImagePlus className="h-4 w-4" />
                        Upload Photo for AI
                      </button>
                    </div>
                  </div>
                )
              )}

              {/* Static HD AI Photo / Captured Original Overlay */}
              {isStaticAiStage && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950">
                  {aiResult && viewMode === 'ai-photo' ? (
                    <img
                      src={aiResult.imageUrl}
                      alt="HD Open-Source AI Virtual Try-On Result"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    capturedPersonUrl && (
                      <img
                        src={capturedPersonUrl}
                        alt="Captured person frame"
                        className="h-full w-full object-cover"
                      />
                    )
                  )}

                  {isGeneratingAi && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/60 px-6 text-center backdrop-blur-xs">
                      <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-slate-900/90 p-5 shadow-2xl">
                        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-teal-500/20 text-teal-400">
                          <Loader2 className="h-6 w-6 animate-spin" />
                        </div>
                        <h4 className="mt-3 text-sm font-bold text-white">
                          {aiProgress?.modelLabel ?? 'Open-Source HD AI'}
                        </h4>
                        <p className="mt-1 text-xs text-slate-300">
                          {aiProgress?.message ?? 'Running diffusion try-on...'}
                        </p>
                        <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400">
                          <span>Elapsed: {aiElapsedSec}s</span>
                          <button
                            type="button"
                            onClick={handleCancelAi}
                            className="cursor-pointer font-semibold text-rose-300 hover:text-rose-200"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {aiError && !isGeneratingAi && (
                    <div className="absolute inset-x-6 top-14 rounded-xl border border-rose-500/40 bg-rose-950/95 p-4 text-xs text-rose-100 shadow-xl backdrop-blur-md">
                      <div className="font-semibold text-rose-200">
                        Open-Source AI Try-On Error
                      </div>
                      <p className="mt-1 leading-relaxed">{aiError}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handleGenerateAiPhoto}
                          className="cursor-pointer rounded-lg bg-teal-600 px-3 py-1.5 font-semibold text-white hover:bg-teal-500"
                        >
                          Retry HD AI Photo
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowTokenInput(true)}
                          className="cursor-pointer rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 font-medium text-white hover:bg-white/20"
                        >
                          Add HF Token
                        </button>
                        {stream && (
                          <button
                            type="button"
                            onClick={() => handleSwitchMode('live')}
                            className="cursor-pointer rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 font-medium text-white hover:bg-white/20"
                          >
                            Back to Live Try-On
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Non-overlapping Top Mode Bar & Status Strip (stacked above camera on mobile, floating top corners on desktop) */}
              {(stream || isStaticAiStage) && (
                <div className="order-first z-10 flex flex-wrap items-center justify-between gap-1.5 border-b border-white/10 bg-slate-950/90 p-2 sm:pointer-events-none sm:absolute sm:inset-x-3 sm:top-3 sm:order-none sm:border-b-0 sm:bg-transparent sm:p-0">
                  {(stream || isStaticAiStage) && (
                    <div className="flex flex-wrap items-center gap-1.5 sm:pointer-events-auto">
                      {stream && (
                        <button
                          type="button"
                          onClick={() => handleSwitchMode('live')}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold shadow backdrop-blur-md transition sm:gap-1.5 sm:px-3 sm:text-xs ${
                            viewMode === 'live' && !isGeneratingAi
                              ? 'bg-emerald-600/95 text-white'
                              : 'bg-slate-900/85 text-slate-200 ring-1 ring-white/20 hover:bg-slate-800'
                          }`}
                        >
                          <span
                            className={`h-2 w-2 rounded-full bg-white ${
                              viewMode === 'live' ? 'animate-pulse' : 'opacity-60'
                            }`}
                          />
                          <Video className="h-3.5 w-3.5" />
                          <span>Live</span>
                          <span className="hidden sm:inline">Real-Time</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleSwitchMode('ai-photo')}
                        disabled={isGeneratingAi}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold shadow backdrop-blur-md transition disabled:opacity-60 sm:gap-1.5 sm:px-3 sm:text-xs ${
                          viewMode === 'ai-photo'
                            ? 'bg-teal-600/95 text-white'
                            : 'bg-slate-900/85 text-slate-200 ring-1 ring-white/20 hover:bg-slate-800'
                        }`}
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        HD AI
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          handleSwitchMode(
                            viewMode === 'original' ? 'live' : 'original'
                          )
                        }
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold shadow backdrop-blur-md transition sm:gap-1.5 sm:px-3 sm:text-xs ${
                          viewMode === 'original'
                            ? 'bg-amber-500 text-slate-950'
                            : 'bg-slate-900/85 text-slate-200 ring-1 ring-white/20 hover:bg-slate-800'
                        }`}
                      >
                        <SplitSquareHorizontal className="h-3.5 w-3.5" />
                        Original
                      </button>

                      {viewMode === 'live' && stream && !isGeneratingAi && (
                        <button
                          type="button"
                          onClick={() => setShowSkeleton((v) => !v)}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold shadow backdrop-blur-md transition sm:gap-1.5 sm:px-3 sm:text-xs ${
                            showSkeleton
                              ? 'bg-cyan-600/90 text-white hover:bg-cyan-500'
                              : 'bg-slate-900/85 text-slate-200 ring-1 ring-white/20 hover:bg-slate-800'
                          }`}
                        >
                          {showSkeleton ? (
                            <Eye className="h-3.5 w-3.5" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5" />
                          )}
                          <span>AR HUD: {showSkeleton ? 'ON' : 'OFF'}</span>
                        </button>
                      )}

                      {viewMode === 'ai-photo' &&
                        stream &&
                        gpuServerUrl.trim() && (
                          <button
                            type="button"
                            onClick={() => setAutoStreamAi((v) => !v)}
                            className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold shadow backdrop-blur-md transition sm:gap-1.5 sm:px-3 sm:text-xs ${
                              autoStreamAi
                                ? 'bg-emerald-500 text-slate-950'
                                : 'bg-slate-900/85 text-slate-200 ring-1 ring-white/20 hover:bg-slate-800'
                            }`}
                          >
                            <span
                              className={`h-2 w-2 rounded-full ${
                                autoStreamAi
                                  ? 'animate-pulse bg-slate-950'
                                  : 'bg-emerald-400'
                              }`}
                            />
                            <span>
                              Auto-Stream AI: {autoStreamAi ? 'ON' : 'OFF'}
                            </span>
                          </button>
                        )}
                    </div>
                  )}

                  {(stream || (aiResult && viewMode === 'ai-photo')) && (
                    <div
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold text-white shadow backdrop-blur-md sm:px-3 sm:text-xs ${
                        viewMode === 'ai-photo' && aiResult
                          ? 'bg-teal-600/95'
                          : trackerStatus === 'loading'
                            ? 'bg-amber-600/90'
                            : trackerStatus === 'error'
                              ? 'bg-rose-600/90'
                              : tailorSnapshot.stage === 'POSTURE_CHECK'
                                ? 'bg-amber-600/90'
                                : tailorSnapshot.stage === 'BODY_MEASUREMENT'
                                  ? 'bg-sky-600/90'
                                  : poseDetected
                                    ? 'bg-emerald-600/90'
                                    : 'bg-slate-800/85 ring-1 ring-white/20'
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full bg-white ${
                          trackerStatus === 'loading' ||
                          (viewMode === 'live' && poseDetected)
                            ? 'animate-pulse'
                            : ''
                        }`}
                      />
                      {viewMode === 'ai-photo' && aiResult
                        ? `${aiResult.modelUsed} · ${aiResult.elapsedSeconds}s`
                        : trackerStatus === 'loading'
                          ? 'Loading Live Cloth AI...'
                          : trackerStatus === 'error'
                            ? 'Model Load Error'
                            : viewMode === 'original'
                              ? `Original Camera · ${fps} FPS`
                              : tailorSnapshot.stage === 'POSTURE_CHECK'
                                ? `Posture Check · ${fps} FPS`
                                : tailorSnapshot.stage === 'BODY_MEASUREMENT'
                                  ? tailorSnapshot.awaitingConfirmation
                                    ? `Measurement Locked · ${fps} FPS`
                                    : `Scanning ${Math.round(tailorSnapshot.scanProgress * 100)}% · ${fps} FPS`
                                  : poseDetected
                                    ? `LIVE ${camResLabel} · ${fps} FPS`
                                    : `Live Active · ${fps} FPS`}
                    </div>
                  )}
                </div>
              )}

              {/* Smart Tailor 3-Stage Live Camera HUD */}
              {stream &&
                viewMode === 'live' &&
                trackerStatus === 'ready' &&
                !isStaticAiStage && (
                  <>
                    {/* Stage 1: Upper-Body & Waist Gate HUD */}
                    {tailorSnapshot.stage === 'POSTURE_CHECK' && (
                      <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 flex justify-center sm:inset-x-8 sm:bottom-20">
                        <div className="w-full max-w-lg rounded-2xl border border-amber-400/50 bg-slate-950/88 p-2.5 text-center text-white shadow-2xl backdrop-blur-md sm:p-4">
                          <div className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-300 sm:gap-1.5 sm:px-2.5 sm:text-[11px]">
                            <AlertTriangle className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                            Stage 1 · Upper-Body &amp; Waist Check
                          </div>
                          <p className="mt-1.5 text-xs font-semibold text-white sm:mt-2 sm:text-sm">
                            {tailorSnapshot.posture.prompt || POSTURE_PROMPT_MESSAGE}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center justify-center gap-1 text-[10px] sm:mt-3 sm:gap-1.5 sm:text-[11px]">
                            {[
                              {
                                label: 'Shoulders',
                                ok: tailorSnapshot.posture.shouldersOk,
                              },
                              {
                                label: 'Waist',
                                ok: tailorSnapshot.posture.waistOk,
                              },
                              {
                                label: 'In Frame',
                                ok: tailorSnapshot.posture.inFrameOk,
                              },
                              {
                                label: 'Upright Posture',
                                ok: tailorSnapshot.posture.uprightOk,
                              },
                            ].map((item) => (
                              <span
                                key={item.label}
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium ${
                                  item.ok
                                    ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40'
                                    : 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-400/30'
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    item.ok ? 'bg-emerald-400' : 'bg-amber-400'
                                  }`}
                                />
                                {item.label}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Stage 2: 3-Second (~30 Frames) Body Measurement Scan & Pre-Try-On Confirmation */}
                    {tailorSnapshot.stage === 'BODY_MEASUREMENT' && (
                      <div className="absolute inset-x-2.5 bottom-2.5 flex justify-center sm:inset-x-8 sm:bottom-20">
                        {tailorSnapshot.awaitingConfirmation &&
                        tailorSnapshot.measurement ? (
                          <div className="w-full max-w-lg rounded-2xl border border-teal-400/60 bg-slate-950/92 p-3 text-center text-white shadow-2xl backdrop-blur-md sm:p-4">
                            <div className="inline-flex items-center gap-1.5 rounded-full bg-teal-500/20 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-teal-300">
                              <Ruler className="h-3.5 w-3.5" />
                              Measurement Complete
                            </div>
                            <p className="mt-2 text-base font-bold text-white">
                              Shoulder Width:{' '}
                              {tailorSnapshot.measurement.shoulderCm.toFixed(1)}{' '}
                              cm (
                              {cmToInches(
                                tailorSnapshot.measurement.shoulderCm
                              ).toFixed(1)}
                              &Prime;) | Recommended Size:{' '}
                              {effectiveRecommendedSize ??
                                tailorSnapshot.measurement.recommendedSize}
                            </p>
                            <p className="mt-1 text-[11px] text-slate-300">
                              Calibrated via{' '}
                              {tailorSnapshot.measurement.scaleMethod ===
                              'ankle-nose'
                                ? 'Full-Body Nose-to-Ankle Scale'
                                : 'Head/Eye-Width Fallback Scale'}{' '}
                              ({tailorSnapshot.measurement.userHeightCm.toFixed(
                                0
                              )}{' '}
                              cm) · Preparing tailored garment...
                            </p>
                            <div className="mt-3 flex items-center justify-center gap-2">
                              <button
                                type="button"
                                onClick={handleProceedToTryOn}
                                className="cursor-pointer rounded-xl bg-teal-500 px-4 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-teal-400"
                              >
                                Dress Me Now
                              </button>
                              <button
                                type="button"
                                onClick={handleRemeasure}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                Re-measure (R)
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="pointer-events-none w-full max-w-md rounded-2xl border border-sky-400/50 bg-slate-950/88 p-4 text-center text-white shadow-2xl backdrop-blur-md">
                            <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/20 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                              <Ruler className="h-3.5 w-3.5" />
                              Stage 2 · Smart Tailor Scan
                            </div>
                            <p className="mt-1.5 text-sm font-semibold text-white">
                              Hold still — averaging shoulder &amp; torso
                              measurements...
                            </p>
                            <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                              <div
                                className="h-full rounded-full bg-gradient-to-r from-sky-400 to-teal-400 transition-all duration-100"
                                style={{
                                  width: `${Math.round(
                                    tailorSnapshot.scanProgress * 100
                                  )}%`,
                                }}
                              />
                            </div>
                            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-300">
                              <span>
                                {tailorSnapshot.scanSamples} /{' '}
                                {tailorSnapshot.scanTargetSamples} frames
                              </span>
                              <span>
                                {Math.max(
                                  0,
                                  (SCAN_TARGET_DURATION_MS -
                                    tailorSnapshot.scanElapsedMs) /
                                    1000
                                ).toFixed(1)}
                                s remaining
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Stage 3: TRY_ON Measurement & Fit HUD */}
                    {tailorSnapshot.stage === 'TRY_ON' &&
                      tailorSnapshot.measurement && (
                        <>
                          {tailorSnapshot.poseLostDuringTryOn && (
                            <div className="pointer-events-none absolute inset-x-4 bottom-20 flex justify-center">
                              <div className="rounded-xl border border-amber-400/40 bg-slate-950/85 px-4 py-2 text-xs font-semibold text-amber-200 shadow-lg backdrop-blur-md">
                                Step back into camera view to resume try-on.
                              </div>
                            </div>
                          )}

                          <div className="hidden flex-wrap items-center justify-end gap-1.5 sm:absolute sm:right-3 sm:bottom-3 sm:flex">
                            <div className="pointer-events-none rounded-xl bg-slate-950/85 px-3 py-1.5 text-[11px] font-semibold text-white ring-1 ring-white/15 backdrop-blur-md">
                              Shoulder Width:{' '}
                              {tailorSnapshot.measurement.shoulderCm.toFixed(1)}{' '}
                              cm (
                              {cmToInches(
                                tailorSnapshot.measurement.shoulderCm
                              ).toFixed(1)}
                              &Prime;) | Recommended Size:{' '}
                              {effectiveRecommendedSize ??
                                tailorSnapshot.measurement.recommendedSize}
                            </div>
                            <button
                              type="button"
                              onClick={handleRemeasure}
                              title="Reset to Posture Check (R)"
                              className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-slate-900/90 px-3 py-1.5 text-[11px] font-semibold text-teal-300 ring-1 ring-teal-400/35 backdrop-blur-md transition hover:bg-slate-800"
                            >
                              <RefreshCw className="h-3 w-3" />
                              Re-measure (R)
                            </button>
                          </div>
                        </>
                      )}
                  </>
                )}

              {trackerError && !isStaticAiStage && (
                <div className="absolute inset-x-4 top-14 rounded-lg border border-rose-500/40 bg-rose-950/90 px-3 py-2 text-xs text-rose-100">
                  {trackerError}
                </div>
              )}

              {viewMode === 'ai-photo' &&
                aiResult &&
                !isGeneratingAi &&
                !aiError && (
                  <div className="absolute right-3 bottom-3 flex flex-wrap items-center justify-end gap-2">
                    {stream &&
                      !garmentChangedSinceLastAi &&
                      (bakedAiKeys.has(currentGarmentKey) ? (
                        <button
                          type="button"
                          onClick={handleWearAiLive}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 px-3.5 py-2 text-xs font-bold text-slate-950 shadow-xl transition hover:from-emerald-300 hover:to-teal-300"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Wear AI Shirt Live
                        </button>
                      ) : isBakingAiLive ? (
                        <div className="inline-flex items-center gap-1.5 rounded-xl bg-slate-950/85 px-3 py-2 text-xs font-semibold text-teal-200 ring-1 ring-white/15 backdrop-blur-md">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Preparing Live Layer...
                        </div>
                      ) : null)}

                    {garmentChangedSinceLastAi && (
                      <button
                        type="button"
                        onClick={handleGenerateAiPhoto}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-teal-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-xl transition hover:bg-teal-400"
                      >
                        <Wand2 className="h-3.5 w-3.5" />
                        Render {activeColor.name} {activeProduct.categoryLabel} in HD AI
                      </button>
                    )}
                  </div>
                )}

              {/* Bottom-left Applied Garment HUD Pill (desktop overlay; rendered cleanly below stage on phones) */}
              <div className="pointer-events-none hidden items-center gap-2.5 rounded-xl bg-slate-950/80 px-3 py-2 text-xs text-white ring-1 ring-white/15 backdrop-blur-md sm:absolute sm:bottom-3 sm:left-3 sm:flex">
                <span
                  className="h-4 w-4 rounded-full border border-white/40"
                  style={{ backgroundColor: activeColor.hex }}
                />
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                    <span>
                      {customGlbName ? `Custom: ${customGlbName}` : activeProduct.name}
                    </span>
                    {tailorSnapshot.stage === 'TRY_ON' &&
                      tailorSnapshot.measurement && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            fitProfile.isTooTight
                              ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50'
                              : fitProfile.status === 'loose'
                                ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50'
                                : 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/50'
                          }`}
                        >
                          {fitProfile.badgeText}
                        </span>
                      )}
                  </div>
                  <div className="text-[11px] text-slate-300">
                    {activeColor.name} · Size {activeSize} ·{' '}
                    {activeProduct.sleeve_type === 'half'
                      ? 'Half Sleeve'
                      : 'Full Sleeve'}{' '}
                    ·{' '}
                    {viewMode === 'ai-photo' && aiResult
                      ? 'HD Diffusion Photo'
                      : viewMode === 'original'
                        ? 'Original Feed'
                        : custom3dMode
                          ? 'Custom 3D Mesh'
                          : activeBakedAiKey === currentGarmentKey
                            ? 'AI-Baked Live'
                            : liveEngine === 'main-webgl2'
                              ? 'WebGL2 8×8 Live'
                              : liveEngine === 'rigged3d' &&
                                  !activeProduct.preserveOriginalColor
                                ? '3D Rigged (360°)'
                                : 'Photo Blend'}
                    {activeBakedAiKey === currentGarmentKey &&
                      viewMode === 'live' &&
                      !custom3dMode && (
                        <button
                          type="button"
                          onClick={handleResetBakedAiLive}
                          className="pointer-events-auto ml-2 inline-flex cursor-pointer items-center rounded-full bg-emerald-500/25 px-2 py-0.5 text-[10px] font-bold text-emerald-200 ring-1 ring-emerald-400/50 hover:bg-emerald-500/35"
                        >
                          Reset
                        </button>
                      )}
                  </div>
                </div>
              </div>

              {screenshotSaved && (
                <div className="absolute right-3 bottom-14 inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white shadow-lg">
                  <Check className="h-3.5 w-3.5" />
                  Saved image!
                </div>
              )}
            </div>

            {/* Mobile-only Applied Garment & Measurement Summary Bar (keeps live phone camera uncluttered) */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-900/90 px-3 py-2 text-xs text-white sm:hidden">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/40"
                  style={{ backgroundColor: activeColor.hex }}
                />
                <div className="min-w-0">
                  <div className="truncate font-semibold">
                    {customGlbName ? `Custom: ${customGlbName}` : activeProduct.name}
                  </div>
                  <div className="truncate text-[11px] text-slate-300">
                    {activeColor.name} · Size {activeSize} ·{' '}
                    {activeProduct.sleeve_type === 'half' ? 'Half' : 'Full'}
                  </div>
                </div>
              </div>
              {tailorSnapshot.stage === 'TRY_ON' &&
                tailorSnapshot.measurement && (
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-lg bg-slate-800 px-2 py-1 text-[10px] font-semibold text-teal-300">
                      {tailorSnapshot.measurement.shoulderCm.toFixed(1)} cm (
                      {cmToInches(
                        tailorSnapshot.measurement.shoulderCm
                      ).toFixed(1)}
                      &Prime;) ·{' '}
                      {effectiveRecommendedSize ??
                        tailorSnapshot.measurement.recommendedSize}
                    </span>
                    <button
                      type="button"
                      onClick={handleRemeasure}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[10px] font-semibold text-white ring-1 ring-white/15"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Re-scan
                    </button>
                  </div>
                )}
            </div>

            {cameraError && stream && (
              <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs text-amber-200">
                <span>{cameraError}</span>
                <button
                  type="button"
                  onClick={() => setCameraError(null)}
                  aria-label="Dismiss camera warning"
                  className="shrink-0 cursor-pointer rounded p-0.5 text-amber-200/80 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Bottom Action Bar */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-teal-400" />
                Live shirt replacement runs 100% locally in-browser at{' '}
                {fps || 30} FPS.
              </span>

              <div className="flex flex-wrap items-center gap-2">
                {(stream || capturedPersonUrl) && !isGeneratingAi && (
                  <button
                    type="button"
                    onClick={handleGenerateAiPhoto}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-500 to-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 shadow transition hover:from-teal-400 hover:to-emerald-400"
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    {aiResult ? 'Update HD AI Photo' : 'Generate HD AI Photo'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => photoUploadInputRef.current?.click()}
                  disabled={isGeneratingAi}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  Upload Photo
                </button>

                {(stream || aiResult) && (
                  <button
                    type="button"
                    onClick={handleCaptureScreenshot}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white ring-1 ring-white/15 transition hover:bg-slate-700"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {viewMode === 'ai-photo' && aiResult
                      ? 'Download AI Look'
                      : 'Screenshot'}
                  </button>
                )}

                {stream && (
                  <button
                    type="button"
                    onClick={() => void switchCamera()}
                    disabled={isSwitchingCamera || isStartingCamera}
                    title={`Switch to ${facingMode === 'user' ? 'Back' : 'Front'} Camera`}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <SwitchCamera className="h-3.5 w-3.5" />
                    <span>
                      {isSwitchingCamera ? 'Switching...' : 'Switch Camera'}
                    </span>
                    <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-teal-300">
                      {facingMode === 'user' ? 'Front' : 'Back'}
                    </span>
                  </button>
                )}

                {stream && (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
                  >
                    <CameraOff className="h-3.5 w-3.5" />
                    Stop Camera
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Right: Customization, Live Fit & Open-Source HD AI */}
          <aside className="flex flex-col justify-between border-t border-slate-200 bg-slate-50 p-4 lg:col-span-4 lg:border-t-0 lg:border-l">
            <div className="space-y-4">
              {/* Garment Switcher */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Switch Garment (Live Instant)
                </h3>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {products.map((item) => {
                    const itemColor = selectedColors[item.id] ?? item.colors[0];
                    const selected = !customGlbName && item.id === activeProduct.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSidebarSelectProduct(item.id)}
                        className={`flex cursor-pointer items-center gap-2 rounded-xl border p-2 text-left transition ${
                          selected
                            ? 'border-teal-600 bg-white ring-2 ring-teal-600/20'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <GarmentPreview
                          type={item.category}
                          colorHex={itemColor.hex}
                          imageUrl={item.imageUrl}
                          preserveOriginalColor={item.preserveOriginalColor}
                          className="h-9 w-9 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-slate-900">
                            {item.name}
                          </div>
                          <div className="truncate text-[11px] text-slate-500">
                            {item.price > 0
                              ? `PKR ${item.price.toLocaleString()}`
                              : item.categoryLabel}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Color Swatches */}
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold uppercase tracking-wider text-slate-500">
                    Color
                  </span>
                  <span className="font-medium text-slate-700">
                    {activeColor.name}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {activeProduct.colors.map((color) => {
                    const isSelected = color.hex === activeColor.hex;
                    const isOriginal = color.hex.toLowerCase() === 'original';
                    return (
                      <button
                        key={color.name}
                        type="button"
                        title={color.name}
                        aria-label={`Apply color ${color.name}`}
                        onClick={() =>
                          handleSidebarSelectColor(activeProduct.id, color)
                        }
                        className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-slate-300 transition ${
                          isSelected
                            ? 'scale-110 ring-2 ring-slate-900 ring-offset-2'
                            : 'hover:scale-105'
                        }`}
                        style={
                          isOriginal
                            ? {
                                background:
                                  'conic-gradient(#f43f5e, #f59e0b, #10b981, #3b82f6, #a855f7, #f43f5e)',
                              }
                            : { backgroundColor: color.hex }
                        }
                      >
                        {isSelected && (
                          <Check
                            className={`h-3.5 w-3.5 ${
                              color.hex.toUpperCase() === '#F8FAFC' ||
                              color.hex.toUpperCase() === '#FAF8F5' ||
                              color.hex.toUpperCase() === '#D6C7B2'
                                ? 'text-slate-900'
                                : 'text-white'
                            }`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Drag & Drop External Shirt directly inside Studio */}
              {onApplyDroppedGarment && (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsSidebarDragOver(true);
                  }}
                  onDragLeave={() => setIsSidebarDragOver(false)}
                  onDrop={handleSidebarDropShirt}
                  className={`rounded-xl border-2 border-dashed p-3 text-center transition ${
                    isSidebarDragOver
                      ? 'border-teal-600 bg-teal-50'
                      : 'border-slate-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-left">
                    <div>
                      <div className="text-xs font-semibold text-slate-800">
                        {sidebarDropBusy
                          ? 'Importing shirt...'
                          : 'Drag & Drop External Shirt'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Drop from another website or file
                      </div>
                    </div>
                    {onOpenDropModal && (
                      <button
                        type="button"
                        onClick={onOpenDropModal}
                        className="shrink-0 cursor-pointer rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-700"
                      >
                        Drop / URL
                      </button>
                    )}
                  </div>
                  {sidebarDropErr && (
                    <p className="mt-1.5 text-left text-[11px] text-rose-600">
                      {sidebarDropErr}
                    </p>
                  )}
                </div>
              )}

              {/* Collar & Fit Alignment */}
              <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-800">
                    Collar &amp; Fit Alignment
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setScaleAdjust(1.0);
                      setYOffsetPx(0);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 font-medium text-teal-700 hover:text-teal-800"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </button>
                </div>
                <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span className="w-16">Scale ({scaleAdjust.toFixed(2)}x)</span>
                  <input
                    type="range"
                    min="0.8"
                    max="1.35"
                    step="0.02"
                    value={scaleAdjust}
                    onChange={(e) => setScaleAdjust(parseFloat(e.target.value))}
                    className="flex-1 accent-teal-600"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span className="w-16">Offset ({yOffsetPx}px)</span>
                  <input
                    type="range"
                    min="-50"
                    max="50"
                    step="2"
                    value={yOffsetPx}
                    onChange={(e) => setYOffsetPx(parseInt(e.target.value, 10))}
                    className="flex-1 accent-teal-600"
                  />
                </label>
              </div>

              {/* Live Engine Switcher */}
              <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-2.5 text-[11px]">
                <div className="font-semibold text-slate-800">Live Engine</div>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-0.5 font-semibold">
                  {(
                    [
                      { id: 'main-webgl2', label: 'WebGL2 8×8' },
                      { id: 'rigged3d', label: '3D Rigged' },
                      { id: 'photo2d', label: 'Photo Blend' },
                    ] as const
                  ).map((eng) => (
                    <button
                      key={eng.id}
                      type="button"
                      onClick={() => setLiveEngine(eng.id)}
                      className={`cursor-pointer rounded-md px-1.5 py-1 text-[10px] transition ${
                        liveEngine === eng.id
                          ? 'bg-teal-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {eng.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Open-Source HD AI Diffusion & Free Colab T4 GPU Server Settings */}
              <div className="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-950">
                    <Wand2 className="h-3.5 w-3.5 text-emerald-700" />
                    HD AI Try-On (Colab / HF)
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowTokenInput((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-emerald-800 hover:underline"
                  >
                    <KeyRound className="h-3 w-3" />
                    {hfToken
                      ? 'HF Token Set'
                      : serverHasHfToken
                        ? 'Server HF Token Ready'
                        : 'Optional HF Token'}
                  </button>
                </div>

                {/* Free Google Colab T4 GPU Server */}
                <div className="space-y-1.5 rounded-lg border border-emerald-200/80 bg-white/80 p-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-emerald-950">
                      Colab T4 GPU Server (Free)
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        gpuHealth?.ok
                          ? 'text-emerald-700'
                          : gpuHealth
                            ? 'text-rose-600'
                            : 'text-slate-500'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          gpuHealth?.ok
                            ? 'bg-emerald-500'
                            : gpuHealth
                              ? 'bg-rose-500'
                              : 'bg-slate-300'
                        }`}
                      />
                      {gpuHealth?.ok
                        ? `${gpuHealth.gpu ?? 'GPU'} (${gpuHealth.latencyMs ?? 0}ms)`
                        : gpuHealth
                          ? 'Offline'
                          : 'Not connected'}
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="url"
                      value={gpuServerUrl}
                      onChange={(e) => {
                        setGpuServerUrl(e.target.value);
                        setGpuHealth(null);
                      }}
                      placeholder="https://xxxx.trycloudflare.com"
                      className="min-w-0 flex-1 rounded-md border border-emerald-300 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleTestGpuConnection()}
                      disabled={isCheckingGpu}
                      className="shrink-0 cursor-pointer rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-60"
                    >
                      {isCheckingGpu ? '...' : 'Connect'}
                    </button>
                  </div>
                  {gpuHealth && !gpuHealth.ok && gpuHealth.error && (
                    <p className="text-[10px] text-rose-600">{gpuHealth.error}</p>
                  )}
                  <p className="text-[10px] leading-snug text-slate-600">
                    Open <code>colab/FASHN_VTON_Colab_Server.ipynb</code> on free
                    Colab T4 GPU, run all, and paste the tunnel URL above.
                  </p>
                </div>

                <label className="block text-[11px] text-emerald-900">
                  <span className="font-medium">Open-Source Model</span>
                  <select
                    value={vtonProvider}
                    onChange={(e) =>
                      setVtonProvider(e.target.value as VtonProviderId)
                    }
                    className="mt-1 w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none"
                  >
                    <option value="auto">
                      Auto (Colab GPU → FASHN v1.5 → IDM-VTON)
                    </option>
                    <option value="colab-gpu">
                      Colab T4 GPU · FASHN v1.5 (Fastest, Best)
                    </option>
                    <option value="fashn-vton">
                      FASHN VTON v1.5 (Apache-2.0 · Best Blend)
                    </option>
                    <option value="idm-vton">IDM-VTON (ECCV 2024 · Free)</option>
                    <option value="leffa">Leffa (CVPR 2025 · MIT)</option>
                    <option value="nymbo-vton">
                      IDM-VTON Mirror (ZeroGPU Backup)
                    </option>
                    <option value="qwen-lightning">
                      Qwen-Image-Edit Lightning (HF Token)
                    </option>
                    <option value="flux-kontext">
                      FLUX.1 Kontext [dev] (HF Token)
                    </option>
                  </select>
                </label>

                {showTokenInput && (
                  <div className="space-y-1 pt-0.5">
                    <input
                      type="password"
                      value={hfToken}
                      onChange={(e) => setHfToken(e.target.value)}
                      placeholder="hf_xxxxxxxxxxxxxxxxxxxx"
                      className="w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none"
                    />
                    <p className="text-[10px] leading-snug text-emerald-800">
                      Optional: paste a free <code>hf_...</code> Read token from
                      huggingface.co/settings/tokens for Qwen / FLUX Kontext.
                    </p>
                  </div>
                )}
              </div>

              {/* Optional Custom 3D .GLB Mode */}
              <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <Layers className="h-3.5 w-3.5 text-slate-500" />
                    Custom 3D .glb Mode
                  </span>
                  <button
                    type="button"
                    onClick={() => setCustom3dMode((v) => !v)}
                    className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                      custom3dMode
                        ? 'bg-teal-600 text-white'
                        : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                    }`}
                  >
                    {custom3dMode ? 'ON' : 'OFF'}
                  </button>
                </div>

                {custom3dMode && (
                  <div className="space-y-2 border-t border-slate-100 pt-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-slate-600">
                        Renderer
                      </span>
                      <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setRenderMode('3d')}
                          className={`cursor-pointer rounded-md px-2.5 py-1 transition ${
                            renderMode === '3d'
                              ? 'bg-slate-900 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          3D Three.js
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenderMode('2d')}
                          className={`cursor-pointer rounded-md px-2.5 py-1 transition ${
                            renderMode === '2d'
                              ? 'bg-slate-900 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          2D Overlay
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".glb,.gltf"
                        onChange={handleGlbUpload}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {customGlbName ? 'Replace .glb' : 'Upload .glb Model'}
                      </button>
                      {customGlbName && (
                        <button
                          type="button"
                          onClick={handleResetBuiltInModel}
                          className="cursor-pointer rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                        >
                          Use Live Cloth
                        </button>
                      )}
                    </div>
                    {customGlbName && (
                      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-600">
                        <input
                          type="checkbox"
                          checked={tintCustomGlb}
                          onChange={(e) => setTintCustomGlb(e.target.checked)}
                          className="rounded accent-teal-600"
                        />
                        Tint uploaded .glb with selected color
                      </label>
                    )}
                    {glbError && (
                      <p className="text-[11px] text-rose-600">{glbError}</p>
                    )}
                  </div>
                )}
              </div>

              {/* Smart Tailor Body Measurement & Size Fit */}
              <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-teal-900">
                    <Ruler className="h-3.5 w-3.5 text-teal-700" />
                    Smart Tailor Sizing
                  </span>
                  <label className="flex items-center gap-1 text-[11px] text-slate-600">
                    Height:
                    <input
                      type="number"
                      min={120}
                      max={220}
                      value={heightCm}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (!Number.isNaN(val)) {
                          setHeightCm(val);
                        }
                      }}
                      onBlur={() =>
                        setHeightCm((prev) =>
                          Math.max(
                            120,
                            Math.min(220, prev || DEFAULT_USER_HEIGHT_CM)
                          )
                        )
                      }
                      className="w-14 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-center text-[11px] font-semibold text-slate-900"
                    />
                    cm
                  </label>
                </div>

                {/* 3-Stage Indicator */}
                <div className="mt-2 grid grid-cols-3 gap-1 text-[10px] font-semibold">
                  {(
                    [
                      { id: 'POSTURE_CHECK', label: '1. Posture' },
                      { id: 'BODY_MEASUREMENT', label: '2. Measure' },
                      { id: 'TRY_ON', label: '3. Try-On' },
                    ] as const
                  ).map((step) => {
                    const isCurrent = tailorSnapshot.stage === step.id;
                    const isDone =
                      (step.id === 'POSTURE_CHECK' &&
                        tailorSnapshot.stage !== 'POSTURE_CHECK') ||
                      (step.id === 'BODY_MEASUREMENT' &&
                        tailorSnapshot.stage === 'TRY_ON');
                    return (
                      <div
                        key={step.id}
                        className={`rounded-md px-1.5 py-1 text-center ${
                          isCurrent
                            ? 'bg-teal-600 text-white'
                            : isDone
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-white text-slate-500 ring-1 ring-slate-200'
                        }`}
                      >
                        {step.label}
                      </div>
                    );
                  })}
                </div>

                {tailorSnapshot.measurement ? (
                  <div className="mt-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        Shoulder Width:{' '}
                        {tailorSnapshot.measurement.shoulderCm.toFixed(1)} cm (
                        {cmToInches(
                          tailorSnapshot.measurement.shoulderCm
                        ).toFixed(1)}
                        &Prime;) | Recommended Size:{' '}
                        {effectiveRecommendedSize ??
                          tailorSnapshot.measurement.recommendedSize}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleToggleTailorFitMode}
                          title="Click to toggle between Tailored Body Fit and Regular Fit (+1.2cm ease & +2&quot; chest)"
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold transition ${
                            tailorFitMode === 'regular'
                              ? 'bg-teal-700 text-white ring-1 ring-teal-800 hover:bg-teal-800'
                              : 'bg-emerald-100 text-emerald-900 ring-1 ring-emerald-400 hover:bg-emerald-200'
                          }`}
                        >
                          {tailorFitMode === 'regular'
                            ? 'Regular Fit'
                            : 'Tailored Body Fit'}
                        </button>

                        {(fitProfile.isTooTight ||
                          fitProfile.status === 'loose') && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              fitProfile.isTooTight
                                ? 'bg-amber-100 text-amber-900 ring-1 ring-amber-400'
                                : 'bg-sky-100 text-sky-900 ring-1 ring-sky-400'
                            }`}
                          >
                            {fitProfile.isTooTight && (
                              <AlertTriangle className="h-3 w-3" />
                            )}
                            {fitProfile.badgeText}
                          </span>
                        )}
                      </div>

                      {stream && (
                        <button
                          type="button"
                          onClick={handleRemeasure}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-teal-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-teal-800 transition hover:bg-teal-100"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Re-measure (R)
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 space-y-1.5">
                    <p className="text-[11px] leading-relaxed text-slate-600">
                      {tailorSnapshot.stage === 'BODY_MEASUREMENT'
                        ? `Scanning upper-body & waist (${tailorSnapshot.scanSamples}/${tailorSnapshot.scanTargetSamples} frames)...`
                        : POSTURE_PROMPT_MESSAGE}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={handleToggleTailorFitMode}
                        title="Click to toggle between Tailored Body Fit and Regular Fit (+1.2cm ease & +2&quot; chest)"
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold transition ${
                          tailorFitMode === 'regular'
                            ? 'bg-teal-700 text-white ring-1 ring-teal-800 hover:bg-teal-800'
                            : 'bg-emerald-100 text-emerald-900 ring-1 ring-emerald-400 hover:bg-emerald-200'
                        }`}
                      >
                        {tailorFitMode === 'regular'
                          ? 'Regular Fit'
                          : 'Tailored Body Fit'}
                      </button>
                      <span className="text-[10px] font-medium text-teal-800/80">
                        {tailorFitMode === 'regular'
                          ? '+1.2cm ease · +2" chest'
                          : 'Click fit pill to toggle ease'}
                      </span>
                    </div>
                  </div>
                )}

                <div className="mt-2.5 grid grid-cols-5 gap-1.5">
                  {PAKISTANI_TAILOR_SIZES.map((size) => {
                    const isSelected = size === activeSize;
                    const isRecommended = effectiveRecommendedSize === size;
                    return (
                      <button
                        key={size}
                        type="button"
                        onClick={() => onSelectSize(activeProduct.id, size)}
                        className={`relative cursor-pointer rounded-lg border py-1 text-xs font-semibold transition ${
                          isSelected
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'
                        }`}
                      >
                        {size}
                        {isRecommended && (
                          <span
                            className={`block text-[9px] font-bold ${
                              isSelected ? 'text-teal-300' : 'text-teal-700'
                            }`}
                          >
                            Rec
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Darzi / Pakistani Tailor Measurement Slip (Inches) */}
                <div className="mt-2.5 rounded-lg border border-teal-200/90 bg-white/95 p-2.5 shadow-2xs">
                  <div className="flex items-center justify-between gap-2 border-b border-teal-100 pb-1.5">
                    <div className="min-w-0">
                      <span className="block truncate text-[11px] font-bold text-teal-950">
                        Darzi / Tailor Slip · Size {activeTailorSlip.size}
                      </span>
                      <span className="block text-[10px] text-slate-500">
                        {activeTailorSlip.fitLabel} · Height{' '}
                        {Math.round(heightCm)} cm
                        {activeTailorSlip.heightAdjustmentIn !== 0
                          ? ` (${
                              activeTailorSlip.heightAdjustmentIn > 0 ? '+' : ''
                            }${activeTailorSlip.heightAdjustmentIn}" length)`
                          : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyTailorSlip()}
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold transition ${
                        tailorSlipCopied
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-teal-200 bg-teal-50/70 text-teal-800 hover:bg-teal-100'
                      }`}
                    >
                      {tailorSlipCopied ? (
                        <>
                          <Check className="h-3 w-3" />
                          Copied!
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy Tailor Slip
                        </>
                      )}
                    </button>
                  </div>

                  <div className="mt-2 grid grid-cols-2 gap-1.5 text-[10.5px]">
                    <div className="col-span-2 flex items-center justify-between gap-2 rounded bg-teal-50/60 px-2 py-1">
                      <span className="text-slate-600">Teera (Shoulder)</span>
                      <span className="shrink-0 whitespace-nowrap font-bold text-slate-900 tabular-nums">
                        {activeTailorSlip.teeraRange}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 rounded bg-teal-50/60 px-2 py-1">
                      <span className="text-slate-600">Chaati (Chest)</span>
                      <span className="shrink-0 whitespace-nowrap font-bold text-slate-900 tabular-nums">
                        {activeTailorSlip.chestRange}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 rounded bg-teal-50/60 px-2 py-1">
                      <span className="text-slate-600">Gala (Collar)</span>
                      <span className="shrink-0 whitespace-nowrap font-bold text-slate-900 tabular-nums">
                        {activeTailorSlip.collar}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 rounded bg-teal-50/60 px-2 py-1">
                      <span className="text-slate-600">Lambai (Kameez)</span>
                      <span className="shrink-0 whitespace-nowrap font-bold text-slate-900 tabular-nums">
                        {activeTailorSlip.kameezLength}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1 rounded bg-teal-50/60 px-2 py-1">
                      <span className="text-slate-600">Shalwar</span>
                      <span className="shrink-0 whitespace-nowrap font-bold text-slate-900 tabular-nums">
                        {activeTailorSlip.shalwarLength}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 flex gap-2 border-t border-slate-200 pt-3">
              {!stream && !capturedPersonUrl ? (
                <button
                  type="button"
                  onClick={() => void startCamera(facingMode)}
                  disabled={isStartingCamera}
                  className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-700 disabled:opacity-60"
                >
                  <Camera className="h-4 w-4" />
                  {isStartingCamera ? 'Starting...' : 'Start Camera'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleGenerateAiPhoto}
                  disabled={isGeneratingAi}
                  className="inline-flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-700 disabled:opacity-60"
                >
                  <Wand2 className="h-4 w-4" />
                  {isGeneratingAi ? 'Generating...' : 'HD AI Photo'}
                </button>
              )}
              <button
                type="button"
                onClick={handleClose}
                className="cursor-pointer rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800"
              >
                Done
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
