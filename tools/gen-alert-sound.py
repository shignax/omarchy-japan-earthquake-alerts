#!/usr/bin/env python3
# Regenerates sounds/alert.oga, a two-tone "ding-dong" bell played twice (G5 -> E5).
# Usage: python3 tools/gen-alert-sound.py && ffmpeg -i alert.wav -c:a libvorbis -q:a 5 sounds/alert.oga
import math, struct, wave, sys
SR = 44100

def note(buf, start, freq, dur, amp, decay, partials):
    s0 = int(start * SR)
    for i in range(int(dur * SR)):
        t = i / SR
        attack = min(1.0, t / 0.008)          # 8 ms soft attack, no click
        env = attack * math.exp(-decay * t)
        v = sum(a * math.sin(2 * math.pi * freq * m * t) * math.exp(-decay * (m - 1) * 0.6 * t)
                for m, a in partials)
        if s0 + i < len(buf):
            buf[s0 + i] += amp * env * v

def write(name, length, events, partials, decay):
    buf = [0.0] * int(length * SR)
    for start, freq in events:
        note(buf, start, freq, length - start, 0.32, decay, partials)
    peak = max(abs(x) for x in buf) or 1
    tail = int(0.05 * SR)
    with wave.open(name, "w") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        frames = bytearray()
        for i, x in enumerate(buf):
            fade = min(1.0, (len(buf) - i) / tail)
            frames += struct.pack("<h", int(x / peak * 0.8 * fade * 32767))
        w.writeframes(bytes(frames))

bell = [(1, 1.0), (2, 0.35), (2.76, 0.18), (5.4, 0.06)]
G5, E5 = 783.99, 659.25
write("alert.wav", 3.4, [(0, G5), (0.45, E5), (1.5, G5), (1.95, E5)], bell, 2.2)
