"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SmartTailorStateMachine = exports.CONFIRMATION_HOLD_MS = exports.SCAN_TARGET_FRAMES = exports.SCAN_TARGET_DURATION_MS = exports.POSTURE_PROMPT_MESSAGE = void 0;
exports.evaluateStandingPosture = evaluateStandingPosture;
const sizeEstimator_1 = require("./sizeEstimator");
exports.POSTURE_PROMPT_MESSAGE = 'Please stand straight in full camera view to take your measurements.';
exports.SCAN_TARGET_DURATION_MS = 3000;
exports.SCAN_TARGET_FRAMES = 30;
exports.CONFIRMATION_HOLD_MS = 1800;
function evaluateStandingPosture(pose) {
    if (!pose || !pose.detected || !pose.isFreshFrame) {
        return {
            passed: false,
            reason: 'no_pose',
            shouldersOk: false,
            hipsOk: false,
            kneesOk: false,
            inFrameOk: false,
            uprightOk: false,
            torsoLenPx: 0,
            thighLenPx: 0,
            thighTorsoRatio: 0,
            prompt: exports.POSTURE_PROMPT_MESSAGE,
        };
    }
    const shouldersOk = pose.rawShouldersVisible;
    const hipsOk = pose.rawHipsVisible;
    const kneesOk = pose.rawKneesVisible;
    const inFrameOk = pose.rawInFrame;
    const torsoLenPx = pose.rawTorsoLenPx;
    const thighLenPx = pose.rawThighLenPx;
    const thighTorsoRatio = torsoLenPx > 0 ? thighLenPx / torsoLenPx : 0;
    const uprightOk = torsoLenPx > 0 && thighTorsoRatio >= 0.7;
    if (!shouldersOk || !hipsOk || !kneesOk) {
        return {
            passed: false,
            reason: 'low_visibility',
            shouldersOk,
            hipsOk,
            kneesOk,
            inFrameOk,
            uprightOk,
            torsoLenPx,
            thighLenPx,
            thighTorsoRatio,
            prompt: exports.POSTURE_PROMPT_MESSAGE,
        };
    }
    if (!inFrameOk) {
        return {
            passed: false,
            reason: 'out_of_frame',
            shouldersOk,
            hipsOk,
            kneesOk,
            inFrameOk,
            uprightOk,
            torsoLenPx,
            thighLenPx,
            thighTorsoRatio,
            prompt: exports.POSTURE_PROMPT_MESSAGE,
        };
    }
    if (!uprightOk) {
        return {
            passed: false,
            reason: 'sitting',
            shouldersOk,
            hipsOk,
            kneesOk,
            inFrameOk,
            uprightOk,
            torsoLenPx,
            thighLenPx,
            thighTorsoRatio,
            prompt: exports.POSTURE_PROMPT_MESSAGE,
        };
    }
    return {
        passed: true,
        reason: 'ok',
        shouldersOk,
        hipsOk,
        kneesOk,
        inFrameOk,
        uprightOk,
        torsoLenPx,
        thighLenPx,
        thighTorsoRatio,
        prompt: 'Standing posture verified.',
    };
}
function average(nums) {
    if (nums.length === 0)
        return 0;
    let sum = 0;
    for (let i = 0; i < nums.length; i++) {
        sum += nums[i];
    }
    return sum / nums.length;
}
class SmartTailorStateMachine {
    stage = 'POSTURE_CHECK';
    consecutivePostureFrames = 0;
    scanStartMs = null;
    scanLastValidMs = null;
    shoulderSamples = [];
    torsoSamples = [];
    cmPerPxSamples = [];
    ankleMethodCount = 0;
    headFallbackCount = 0;
    awaitingConfirmation = false;
    confirmationStartMs = null;
    measurement = null;
    reset() {
        this.stage = 'POSTURE_CHECK';
        this.clearScanBuffers();
        this.awaitingConfirmation = false;
        this.confirmationStartMs = null;
        this.measurement = null;
    }
    clearScanBuffers() {
        this.consecutivePostureFrames = 0;
        this.scanStartMs = null;
        this.scanLastValidMs = null;
        this.shoulderSamples = [];
        this.torsoSamples = [];
        this.cmPerPxSamples = [];
        this.ankleMethodCount = 0;
        this.headFallbackCount = 0;
    }
    proceedToTryOn() {
        if (this.measurement) {
            this.awaitingConfirmation = false;
            this.confirmationStartMs = null;
            this.stage = 'TRY_ON';
        }
    }
    getStage() {
        return this.stage;
    }
    getMeasurement() {
        return this.measurement;
    }
    update(pose, userHeightCm = sizeEstimator_1.DEFAULT_USER_HEIGHT_CM, nowMs = performance.now()) {
        const posture = evaluateStandingPosture(pose);
        const heightCm = (0, sizeEstimator_1.clampHeightCm)(userHeightCm);
        if (this.stage === 'POSTURE_CHECK') {
            if (posture.passed && pose) {
                this.consecutivePostureFrames += 1;
                if (this.consecutivePostureFrames >= 3) {
                    this.stage = 'BODY_MEASUREMENT';
                    this.scanStartMs = nowMs;
                    this.scanLastValidMs = nowMs;
                    this.recordScanSample(pose, heightCm);
                }
            }
            else {
                this.consecutivePostureFrames = 0;
            }
            return this.snapshot(posture, nowMs, false);
        }
        if (this.stage === 'BODY_MEASUREMENT') {
            if (this.awaitingConfirmation) {
                if (this.confirmationStartMs !== null &&
                    nowMs - this.confirmationStartMs >= exports.CONFIRMATION_HOLD_MS) {
                    this.awaitingConfirmation = false;
                    this.confirmationStartMs = null;
                    this.stage = 'TRY_ON';
                }
                return this.snapshot(posture, nowMs, false);
            }
            if (posture.passed && pose) {
                this.scanLastValidMs = nowMs;
                this.recordScanSample(pose, heightCm);
                const elapsed = this.scanStartMs !== null ? nowMs - this.scanStartMs : 0;
                if (elapsed >= exports.SCAN_TARGET_DURATION_MS &&
                    this.shoulderSamples.length >= exports.SCAN_TARGET_FRAMES) {
                    const avgShoulderPx = average(this.shoulderSamples);
                    const avgTorsoHeightPx = average(this.torsoSamples);
                    const avgCmPerPx = average(this.cmPerPxSamples);
                    const shoulderCm = (0, sizeEstimator_1.calculateShoulderCm)(avgShoulderPx, avgCmPerPx);
                    const recommendedSize = (0, sizeEstimator_1.mapShoulderCmToSize)(shoulderCm);
                    this.measurement = {
                        avgShoulderPx,
                        avgTorsoHeightPx,
                        avgCmPerPx,
                        shoulderCm,
                        recommendedSize,
                        userHeightCm: heightCm,
                        sampleCount: this.shoulderSamples.length,
                        scaleMethod: this.ankleMethodCount >= this.headFallbackCount
                            ? 'ankle-nose'
                            : 'head-eye-fallback',
                    };
                    this.awaitingConfirmation = true;
                    this.confirmationStartMs = nowMs;
                }
            }
            else {
                // Resilient 650ms grace window against single-frame tracking dips
                const missedMs = this.scanLastValidMs !== null ? nowMs - this.scanLastValidMs : 9999;
                if (missedMs > 650) {
                    this.stage = 'POSTURE_CHECK';
                    this.clearScanBuffers();
                }
            }
            return this.snapshot(posture, nowMs, false);
        }
        // TRY_ON state: keep locked measurement resiliently if user briefly leaves frame
        const poseLostDuringTryOn = !pose || !pose.detected;
        return this.snapshot(posture, nowMs, poseLostDuringTryOn);
    }
    recordScanSample(pose, heightCm) {
        const shoulderPx = pose.rawShoulderWidthPx > 0
            ? pose.rawShoulderWidthPx
            : pose.shoulderWidth;
        const torsoPx = pose.rawTorsoLenPx > 0 ? pose.rawTorsoLenPx : pose.torsoHeight;
        const { cmPerPx, method } = (0, sizeEstimator_1.computeCmPerPx)(pose, heightCm);
        this.shoulderSamples.push(shoulderPx);
        this.torsoSamples.push(torsoPx);
        this.cmPerPxSamples.push(cmPerPx);
        if (method === 'ankle-nose') {
            this.ankleMethodCount += 1;
        }
        else {
            this.headFallbackCount += 1;
        }
    }
    snapshot(posture, nowMs, poseLostDuringTryOn) {
        const scanElapsedMs = this.stage === 'BODY_MEASUREMENT' && this.scanStartMs !== null
            ? this.awaitingConfirmation
                ? exports.SCAN_TARGET_DURATION_MS
                : Math.max(0, nowMs - this.scanStartMs)
            : 0;
        const timeProgress = Math.min(1, scanElapsedMs / exports.SCAN_TARGET_DURATION_MS);
        const frameProgress = Math.min(1, this.shoulderSamples.length / exports.SCAN_TARGET_FRAMES);
        const scanProgress = this.stage === 'BODY_MEASUREMENT'
            ? this.awaitingConfirmation
                ? 1
                : Math.min(timeProgress, frameProgress)
            : this.stage === 'TRY_ON'
                ? 1
                : 0;
        return {
            stage: this.stage,
            posture,
            scanProgress,
            scanSamples: this.shoulderSamples.length,
            scanTargetSamples: exports.SCAN_TARGET_FRAMES,
            scanElapsedMs,
            awaitingConfirmation: this.awaitingConfirmation,
            measurement: this.measurement,
            poseLostDuringTryOn,
        };
    }
}
exports.SmartTailorStateMachine = SmartTailorStateMachine;
