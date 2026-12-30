#!/usr/bin/env python3
"""Проверка движения в готовых кадрах рилса.

    python3 proverka.py <папка кадров> [--fps 30]

Сравнивает кадр i и i+12 (0,4 с). Если поменялось меньше 1,5 % пикселей,
кадр считается «стоящим». Отрезок, где кадр стоит дольше 1 с, — это ✗:
пауза превратилась в стоп-кадр (правило 4 в README). Выход 0 всегда,
итог печатается; render2.js с --strict превращает ✗ в код 2.
"""
import sys, os, glob
import numpy as np
from PIL import Image

STEP, LIMIT, MAX_STILL = 12, 1.5, 1.0   # кадров, % пикселей, секунд


def load(path):
    im = Image.open(path).convert('L').resize((270, 480))
    return np.asarray(im, dtype=np.int16)


def main():
    args = sys.argv[1:]
    fps = 30
    if '--fps' in args:
        fps = int(args[args.index('--fps') + 1])
    folder = args[0]
    files = sorted(glob.glob(os.path.join(folder, '*.jpg')))
    if len(files) <= STEP:
        print('движение: мало кадров'); return
    frames = [load(f) for f in files]
    change = []
    for i in range(len(frames) - STEP):
        d = np.abs(frames[i] - frames[i + STEP]) > 12
        change.append(100.0 * d.mean())
    bad, start = [], None
    for i, c in enumerate(change + [100.0]):
        if c < LIMIT and start is None:
            start = i
        elif c >= LIMIT and start is not None:
            if (i - start) / fps >= MAX_STILL:
                bad.append((start / fps, (i + STEP) / fps))
            start = None
    low = min(change)
    if not bad:
        print('движение ✓ (минимум %.1f%% за 0,4 с)' % low)
    for a, b in bad:
        print('движение ✗ %.1f–%.1f с: кадр стоит (меньше %.1f%% за 0,4 с) — нужна камера или действие внутри героя' % (a, b, LIMIT))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main() or 0)
