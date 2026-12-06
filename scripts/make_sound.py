"""Synthesizes deterministic 48 kHz stereo test-cell audio from shot.json curves.

Outputs:
  out/aethel_x1_sound_48k.wav       (full 22.00 s)
  out/aethel_x1_play_sound_48k.wav  (hero cut starting at frame 195, t = 8.083333 s)
"""
import json
import os
import numpy as np
from scipy import signal
from scipy.io import wavfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOT = json.load(open(os.path.join(ROOT, "shot.json"), encoding="utf-8"))

SR = 48000
FPS = int(SHOT.get("fps", 24))
NF = int(SHOT.get("frames", 528))
DUR = NF / FPS  # 22.00 s
N = int(round(DUR * SR))
HERO_START_S = 194.0 / FPS  # frame 195 = 8.083333 s


def eval_curve(name, t):
    keys = SHOT["curves"][name]
    out = np.empty_like(t)
    out[t <= keys[0][0]] = keys[0][1]
    for (t0, v0), (t1, v1) in zip(keys, keys[1:]):
        m = (t > t0) & (t <= t1)
        u = (t[m] - t0) / max(t1 - t0, 1e-9)
        u = u * u * (3.0 - 2.0 * u)
        out[m] = v0 + (v1 - v0) * u
    out[t > keys[-1][0]] = keys[-1][1]
    return out


def bp(x, lo, hi, order=3):
    sos = signal.butter(order, [lo / (SR * 0.5), hi / (SR * 0.5)], btype="band", output="sos")
    return signal.sosfilt(sos, x)


def lp(x, cutoff, order=3):
    sos = signal.butter(order, cutoff / (SR * 0.5), btype="low", output="sos")
    return signal.sosfilt(sos, x)


def main():
    rng = np.random.default_rng(42)
    t = np.arange(N, dtype=np.float64) / SR

    fan = eval_curve("fan_spin", t)
    noz = eval_curve("nozzle_area", t)
    ab = eval_curve("afterburner", t)
    heat = eval_curve("heat_glow", t)
    d_noz = np.abs(np.gradient(noz, 1.0 / SR))

    # 1. Test-cell room tone (60/120 Hz fluorescent/ventilation hum + air draft)
    room_hum = 0.012 * np.sin(2 * np.pi * 60.0 * t) + 0.007 * np.sin(2 * np.pi * 120.0 * t)
    draft_l = lp(rng.standard_normal(N), 140.0) * 0.018
    draft_r = lp(rng.standard_normal(N), 140.0) * 0.018

    # 2. 28-blade fan & HP turbine whine + intake air rush
    f_blade = 420.0 + 1150.0 * fan  # ~707 Hz idle -> 1570 Hz max
    ph1 = 2.0 * np.pi * np.cumsum(f_blade) / SR
    ph2 = 2.0 * np.pi * np.cumsum(f_blade * 2.02) / SR
    whine = (0.045 * np.sin(ph1) + 0.022 * np.sin(ph2)) * (0.25 + 0.75 * fan)
    # Duck turbine whine slightly during roaring AB so the roar dominates
    whine *= (1.0 - 0.35 * np.clip(ab, 0.0, 1.0))
    rush_l = bp(rng.standard_normal(N), 240.0, 2600.0) * (0.04 + 0.14 * (fan ** 1.6))
    rush_r = bp(rng.standard_normal(N), 240.0, 2600.0) * (0.04 + 0.14 * (fan ** 1.6))

    # 3. Hydraulic nozzle actuation servo + detent clicks
    act_env = np.clip(d_noz * 1.4, 0.0, 1.0)
    servo = 0.032 * act_env * np.sin(2 * np.pi * 310.0 * t)
    servo_noise = bp(rng.standard_normal(N), 700.0, 2400.0) * 0.03 * act_env

    # 4. Afterburner ignition BOOM at t = 8.458s (frame 204)
    t_boom = 8.458
    boom = np.zeros(N, dtype=np.float64)
    m_boom = t >= t_boom
    tb = t[m_boom] - t_boom
    f_drop = 28.0 + 95.0 * np.exp(-tb / 0.18)
    ph_boom = 2.0 * np.pi * np.cumsum(f_drop) / SR
    boom[m_boom] = (
        0.95 * np.sin(ph_boom) * np.exp(-tb / 0.42) * (1.0 - np.exp(-tb / 0.008))
        + 0.45 * lp(rng.standard_normal(np.sum(m_boom)), 900.0) * np.exp(-tb / 0.25)
    )

    # 5. Supersonic afterburner roar & Mach-diamond crackle (8.45s - 19.15s)
    ab_env = np.clip(ab, 0.0, 1.35) ** 0.75
    sub_l = lp(rng.standard_normal(N), 95.0) * 0.78 * ab_env
    sub_r = lp(rng.standard_normal(N), 95.0) * 0.78 * ab_env
    mid_l = bp(rng.standard_normal(N), 120.0, 1450.0) * 0.52 * ab_env
    mid_r = bp(rng.standard_normal(N), 120.0, 1450.0) * 0.52 * ab_env

    # Characteristic supersonic "tearing" crackle (amplitude-modulated 2.2-7.5 kHz bursts)
    mod = 0.4 + 0.6 * np.clip(lp(np.abs(rng.standard_normal(N)), 48.0) * 2.5, 0.0, 1.5)
    crackle_l = bp(rng.standard_normal(N), 2200.0, 7500.0) * 0.22 * (ab_env ** 1.1) * mod
    crackle_r = bp(rng.standard_normal(N), 2200.0, 7500.0) * 0.22 * (ab_env ** 1.1) * mod

    # Fuel-cutoff sputter pops (17.2s - 19.15s)
    sputter = np.zeros(N, dtype=np.float64)
    for ts in (17.45, 17.82, 18.18, 18.48, 18.80, 19.04):
        idx = int(ts * SR)
        k = min(N - idx, int(0.14 * SR))
        if k > 0:
            tk = np.arange(k) / SR
            sputter[idx:idx + k] += 0.35 * np.sin(2 * np.pi * (65.0 * np.exp(-tk / 0.05) + 32.0) * tk) * np.exp(-tk / 0.045)

    # 6. Post-burn thermal contraction ticks (19.2s - 21.8s)
    ticks_l = np.zeros(N, dtype=np.float64)
    ticks_r = np.zeros(N, dtype=np.float64)
    for i in range(18):
        ts = 19.25 + rng.uniform(0.0, 2.5)
        idx = int(ts * SR)
        k = min(N - idx, int(0.06 * SR))
        if k > 0:
            tk = np.arange(k) / SR
            freq = rng.uniform(2400.0, 5200.0)
            ping = 0.035 * np.sin(2 * np.pi * freq * tk) * np.exp(-tk / 0.012) * heat[idx]
            if i % 2 == 0:
                ticks_l[idx:idx + k] += ping
            else:
                ticks_r[idx:idx + k] += ping

    # Mix L/R
    mono_common = room_hum + whine + servo + servo_noise + boom + sputter
    mix_l = mono_common + draft_l + rush_l + sub_l + mid_l + crackle_l + ticks_l
    mix_r = mono_common + draft_r + rush_r + sub_r + mid_r + crackle_r + ticks_r

    # Short concrete test-cell stereo slapback / early reflections
    for delay_ms, gain_l, gain_r in ((19, 0.22, 0.14), (37, 0.12, 0.19), (71, 0.08, 0.06)):
        d = int(SR * delay_ms / 1000.0)
        mix_l[d:] += mix_r[:-d] * gain_l
        mix_r[d:] += mix_l[:-d] * gain_r

    stereo = np.stack([mix_l, mix_r], axis=1)

    # Smooth fade-in / fade-out (40 ms) + soft tanh limiter to -1.0 dBFS
    fade_n = int(0.04 * SR)
    stereo[:fade_n] *= np.linspace(0.0, 1.0, fade_n)[:, None]
    stereo[-fade_n:] *= np.linspace(1.0, 0.0, fade_n)[:, None]

    stereo = np.tanh(stereo * 1.32) * 0.944  # -0.5 dBFS ceiling (~+2.5 dB loudness boost)
    peak_db = 20.0 * np.log10(np.max(np.abs(stereo)) + 1e-12)
    rms_db = 20.0 * np.log10(np.sqrt(np.mean(stereo ** 2)) + 1e-12)
    print(f"[sound] full 22.00s: peak={peak_db:.2f} dBFS, rms={rms_db:.2f} dBFS")

    pcm = np.int16(np.clip(stereo, -1.0, 1.0) * 32767)
    out_full = os.path.join(ROOT, "out", "aethel_x1_sound_48k.wav")
    out_play = os.path.join(ROOT, "out", "aethel_x1_play_sound_48k.wav")
    wavfile.write(out_full, SR, pcm)

    start_idx = int(round(HERO_START_S * SR))
    pcm_play = pcm[start_idx:].copy()
    fade_p = int(0.02 * SR)
    pcm_play[:fade_p] = (pcm_play[:fade_p] * np.linspace(0.0, 1.0, fade_p)[:, None]).astype(np.int16)
    wavfile.write(out_play, SR, pcm_play)
    print(f"[sound] wrote {out_full} ({len(pcm)/SR:.3f}s) and {out_play} ({len(pcm_play)/SR:.3f}s)")


if __name__ == "__main__":
    main()
