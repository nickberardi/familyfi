#!/usr/bin/env python3
"""Make the alert sounds (src/lib/alert-sounds.ts): synthesized here, no recordings or samples.

Writes each sound as 16-bit mono WAV into native/familyfi-alerts/android/src/main/res/raw (Android)
and converts it to CAF (linear PCM) in native/familyfi-alerts/sounds (iOS). Needs numpy and ffmpeg.
Run it again only to change a sound; its output is committed.

  python3 scripts/alert-sounds.py
"""
import subprocess
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent / "native" / "familyfi-alerts"
RAW = ROOT / "android" / "src" / "main" / "res" / "raw"
CAF = ROOT / "sounds"
RATE = 44100


def hz(midi):
    return 440 * 2 ** ((midi - 69) / 12)


def note(freq, dur, amp=1.0, decay=6.0, partials=((1, 1.0), (2, 0.35), (3, 0.12)), attack=0.004):
    t = np.arange(int(RATE * dur)) / RATE
    tone = sum(a * np.sin(2 * np.pi * freq * m * t) * np.exp(-decay * m**0.5 * t) for m, a in partials)
    return amp * tone * np.minimum(1, t / attack)


def mix(parts, total):
    out = np.zeros(int(RATE * total))
    for start, sig in parts:
        i = int(RATE * start)
        out[i : i + len(sig)] += sig[: len(out) - i]
    return out


def save(name, signal, peak):
    signal = signal / np.max(np.abs(signal)) * peak
    fade = int(RATE * 0.03)
    signal[-fade:] *= np.linspace(1, 0, fade)
    wav = RAW / f"{name}.wav"
    with wave.open(str(wav), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(RATE)
        out.writeframes((signal * 32767).astype("<i2").tobytes())
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-c:a", "pcm_s16le", str(CAF / f"{name}.caf")], check=True)


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    CAF.mkdir(parents=True, exist_ok=True)

    # A child's ask: a bright two-note call, played twice; urgent, but rounded.
    bell = ((1, 1.0), (2.0, 0.25), (3.0, 0.08), (5.4, 0.04))
    ask = []
    for start in (0, 0.42):
        ask += [(start, note(hz(88), 0.5, 1.0, 7, bell)), (start + 0.12, note(hz(95), 0.6, 0.9, 6, bell))]
    save("familyfi_ask", mix(ask, 1.25), 0.89)

    # A yes: a quick rising chime, C E G C, with a soft chord after.
    mallet = ((1, 1.0), (4.0, 0.18), (10, 0.03))
    yes = [(i * 0.085, note(hz(n), 0.7, 1.0 - 0.08 * i, 7, mallet)) for i, n in enumerate((84, 88, 91, 96))]
    yes += [(0.34, note(hz(88), 0.6, 0.35, 7, mallet)), (0.34, note(hz(91), 0.6, 0.35, 7, mallet))]
    save("familyfi_me_yes", mix(yes, 1.1), 0.89)

    # A no: two soft lower notes, a fourth apart, quieter.
    soft = ((1, 1.0), (2, 0.12))
    no = [(0, note(hz(81), 0.6, 1.0, 5, soft, attack=0.025)), (0.22, note(hz(76), 0.8, 0.9, 4.5, soft, attack=0.025))]
    save("familyfi_me_no", mix(no, 1.05), 0.6)


if __name__ == "__main__":
    main()
