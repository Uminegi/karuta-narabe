"""撮影した画像にかかる効果。画像は0〜1の float32（RGB）で扱う。"""

import cv2
import numpy as np


def apply_effects(image: np.ndarray, card_mask: np.ndarray, card_centers: np.ndarray, args, rng_for) -> np.ndarray:
    if args.light_gradient > 0:
        image = image * light_gradient(image.shape, args.light_gradient, rng_for("light"))
    if args.hand_shadow > 0:
        image = image * (1 - args.hand_shadow * hand_shadow(image.shape, rng_for("hand")))[..., None]
    if args.glare > 0:
        image = image + args.glare * glare(card_mask, card_centers, rng_for("glare"))[..., None]
    if args.color_temp != 0:
        t = args.color_temp
        image = image * np.array([1 + 0.22 * t, 1 + 0.03 * t, 1 - 0.28 * t], np.float32)
    # 白飛びした所は、ぼける前に明るさが止まる
    image = np.clip(image, 0, 1).astype(np.float32)
    if args.defocus > 0:
        image = cv2.filter2D(image, -1, disk_kernel(args.defocus))
    if args.motion_blur > 0:
        image = cv2.filter2D(image, -1, line_kernel(args.motion_blur, rng_for("motion").uniform(0, np.pi)))
    if args.noise > 0:
        image = image + rng_for("noise").normal(0, args.noise / 255, image.shape).astype(np.float32)
    return np.clip(image, 0, 1)


def light_gradient(shape, strength: float, rng) -> np.ndarray:
    """片側から照らしたような明るさのムラ。一番暗い所で (1 - strength) 倍"""
    h, w = shape[:2]
    a = rng.uniform(0, 2 * np.pi)
    y, x = np.mgrid[-1 : 1 : h * 1j, -1 : 1 : w * 1j].astype(np.float32)
    ramp = (x * np.cos(a) + y * np.sin(a)) / (abs(np.cos(a)) + abs(np.sin(a)))
    return (1 - strength * (0.5 + 0.5 * ramp))[..., None].astype(np.float32)


def hand_shadow(shape, rng) -> np.ndarray:
    """手前からかがみ込んだ体と、伸ばした腕の大きな影"""
    h, w = shape[:2]
    shadow = np.zeros((h, w), np.float32)
    body = (int(w * rng.uniform(0.2, 0.8)), int(h * rng.uniform(0.95, 1.1)))
    axes = (int(w * rng.uniform(0.18, 0.28)), int(h * rng.uniform(0.35, 0.5)))
    cv2.ellipse(shadow, body, axes, float(rng.uniform(-20, 20)), 0, 360, 1, -1)
    hand = (int(w * rng.uniform(0.2, 0.8)), int(h * rng.uniform(0.35, 0.55)))
    cv2.line(shadow, body, hand, 1, int(w * 0.07))
    cv2.circle(shadow, hand, int(w * 0.05), 1, -1)
    return cv2.GaussianBlur(shadow, (0, 0), w * 0.012)


def glare(card_mask: np.ndarray, card_centers: np.ndarray, rng) -> np.ndarray:
    """照明の反射。つやのある札で強く、床では弱い"""
    h, w = card_mask.shape
    y, x = np.mgrid[:h, :w].astype(np.float32)
    total = np.zeros((h, w), np.float32)
    for center in rng.choice(card_centers, int(rng.integers(1, 4)), replace=False):
        cx, cy = center + rng.normal(0, w * 0.01, 2)
        rx, ry = w * rng.uniform(0.02, 0.06, 2)
        total += np.exp(-(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2)).astype(np.float32)
    return total * (0.15 + 0.85 * card_mask.astype(np.float32) / 255)


def disk_kernel(radius: float) -> np.ndarray:
    n = int(np.ceil(radius))
    y, x = np.mgrid[-n : n + 1, -n : n + 1]
    kernel = np.clip(radius + 0.5 - np.hypot(x, y), 0, 1).astype(np.float32)
    return kernel / kernel.sum()


def line_kernel(length: float, angle: float) -> np.ndarray:
    n = int(np.ceil(length / 2))
    kernel = np.zeros((2 * n + 1, 2 * n + 1), np.float32)
    for t in np.linspace(-length / 2, length / 2, 8 * n + 1):
        x, y = n + t * np.cos(angle), n + t * np.sin(angle)
        x0, y0 = min(int(x), 2 * n - 1), min(int(y), 2 * n - 1)
        fx, fy = x - x0, y - y0
        kernel[y0 : y0 + 2, x0 : x0 + 2] += np.outer([1 - fy, fy], [1 - fx, fx])
    return kernel / kernel.sum()
