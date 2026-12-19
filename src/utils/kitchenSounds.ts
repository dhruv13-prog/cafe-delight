let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioCtx();
  }
  return sharedAudioContext;
}

function playTone(
  ctx: AudioContext,
  frequency: number,
  startOffsetSeconds: number,
  durationSeconds: number,
  waveform: OscillatorType,
  peakGain: number,
): void {
  const startAt = ctx.currentTime + startOffsetSeconds;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = waveform;
  osc.frequency.setValueAtTime(frequency, startAt);

  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.linearRampToValueAtTime(peakGain, startAt + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSeconds);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + durationSeconds + 0.02);
}

function runWithUnlockedAudio(playback: (ctx: AudioContext) => void): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(() => {
        if (ctx.state === 'running') {
          playback(ctx);
        }
      })
      .catch(() => {
        // Ignore browser autoplay restrictions until user interacts with the page
      });
    return;
  }

  playback(ctx);
}

/** Unlock browser Web Audio playback on a user gesture (click/tap/keydown). */
export function unlockKitchenAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {
      // Ignore until next user gesture
    });
  }
}

/**
 * O2 — POS Double Chime: clean rising two-tone alert (C5 -> G5 + shimmer)
 * played when a new customer order arrives on the kitchen dashboard.
 */
export function playNewOrderSound(volume = 0.85): void {
  runWithUnlockedAudio((ctx) => {
    playTone(ctx, 523.25, 0, 0.22, 'triangle', volume * 0.48);
    playTone(ctx, 783.99, 0.14, 0.42, 'sine', volume * 0.52);
    playTone(ctx, 1567.98, 0.14, 0.25, 'sine', volume * 0.15);
  });
}

/**
 * W4 — Soft Vibraphone Chord: warm two-note harmonic swell (D5 + A5)
 * played when a customer submits a Call Waiter / service request.
 */
export function playWaiterCallSound(volume = 0.85, delaySeconds = 0): void {
  runWithUnlockedAudio((ctx) => {
    playTone(ctx, 587.33, delaySeconds, 0.55, 'sine', volume * 0.32);
    playTone(ctx, 880, delaySeconds + 0.04, 0.55, 'sine', volume * 0.28);
  });
}
