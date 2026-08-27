"""
collect_data.py
"""

import os
import time
import random
import urllib.request
import cv2
import numpy as np
import mediapipe as mp
from mediapipe.tasks import python as mp_tasks
from mediapipe.tasks.python import vision as mp_vision

# ── Config ────────────────────────────────────────────────────────────────
DATASET_DIR   = "dataset"
RAW_COUNT     = 100
COUNTDOWN_SEC = 3
CROP_SIZE     = 224    
CAM_INDEX     = 0


TOP_FACTOR    = 1.4   
BOTTOM_FACTOR = 1.9   
SIDE_FACTOR   = 1.6  

MIRROR_AUGMENT = True   

# ── Tasks API model files (auto-downloaded, cached locally) ───────────────
MODELS_DIR = "models"
POSE_MODEL_PATH = os.path.join(MODELS_DIR, "pose_landmarker_lite.task")
HAND_MODEL_PATH = os.path.join(MODELS_DIR, "hand_landmarker.task")

POSE_MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/"
    "pose_landmarker_lite/float16/latest/pose_landmarker_lite.task"
)
HAND_MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/"
    "hand_landmarker/float16/latest/hand_landmarker.task"
)


def ensure_models():
    """Download the pose/hand .task model files on first run, if missing."""
    os.makedirs(MODELS_DIR, exist_ok=True)
    for path, url in [(POSE_MODEL_PATH, POSE_MODEL_URL),
                       (HAND_MODEL_PATH, HAND_MODEL_URL)]:
        if not os.path.exists(path):
            print(f"Downloading model: {os.path.basename(path)} ...")
            urllib.request.urlretrieve(url, path)
            print(f"  -> saved to {path}")


def ensure_dirs(word):
    raw_dir = os.path.join(DATASET_DIR, word, "raw")
    aug_dir = os.path.join(DATASET_DIR, word, "augmented")
    os.makedirs(raw_dir, exist_ok=True)
    os.makedirs(aug_dir, exist_ok=True)
    return raw_dir, aug_dir


LEFT_SHOULDER  = 11
RIGHT_SHOULDER = 12
NOSE           = 0


def crop_upper_body(frame, pose_landmarks, w, h):

    left_sh, right_sh, nose = pose_landmarks[LEFT_SHOULDER], pose_landmarks[RIGHT_SHOULDER], pose_landmarks[NOSE]

    if min(left_sh.visibility, right_sh.visibility, nose.visibility) < 0.5:
        return None

    shoulder_mid_x = (left_sh.x + right_sh.x) / 2 * w
    shoulder_mid_y = (left_sh.y + right_sh.y) / 2 * h
    shoulder_width_px = abs(left_sh.x - right_sh.x) * w
    if shoulder_width_px <= 1:
        return None

    nose_y_px = nose.y * h

    top    = nose_y_px - shoulder_width_px * TOP_FACTOR
    bottom = shoulder_mid_y + shoulder_width_px * BOTTOM_FACTOR
    left   = shoulder_mid_x - shoulder_width_px * SIDE_FACTOR
    right  = shoulder_mid_x + shoulder_width_px * SIDE_FACTOR

    box_w, box_h = right - left, bottom - top
    side = max(box_w, box_h)  # keep it square

    cx, cy = (left + right) / 2, (top + bottom) / 2
    sx, sy = cx - side / 2, cy - side / 2

    sx = max(0, min(sx, w - side))
    sy = max(0, min(sy, h - side))
    s = min(side, w, h)

    sx, sy, s = int(sx), int(sy), int(s)
    if s <= 0:
        return None

    crop = frame[sy:sy + s, sx:sx + s]
    if crop.size == 0:
        return None

    return cv2.resize(crop, (CROP_SIZE, CROP_SIZE))


SESSIONS = [
    (40, "Sit normally, centered, at your usual distance."),
    (30, "Move a little farther back from the camera, keep the sign centered."),
    (30, "Change the lighting a bit (move a lamp, face a window, etc.), stay at this distance."),
]


def wait_for_space(cap, word, message):
    """Pause and wait for SPACE before starting the next session. Returns False if user quit."""
    while True:
        ok, frame = cap.read()
        if not ok:
            continue
        frame = cv2.flip(frame, 1)
        disp = frame.copy()
        cv2.putText(disp, message, (30, 40),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.75, (255, 255, 255), 2)
        cv2.putText(disp, "Press SPACE when ready", (30, 80),
                    cv2.FONT_HERSHEY_SIMPLEX, 1.0, (0, 140, 255), 3)
        cv2.putText(disp, f"Word: {word}", (30, 120),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2)
        cv2.imshow("Data Collection", disp)
        key = cv2.waitKey(1) & 0xFF
        if key == ord(' '):
            return True
        if key == ord('q'):
            return False


def run_countdown(cap, word, seconds, message):
    """Show an instruction + countdown before a session starts. Returns False if user quit."""
    start_time = time.time()
    while time.time() - start_time < seconds:
        ok, frame = cap.read()
        if not ok:
            continue
        frame = cv2.flip(frame, 1)
        remaining = seconds - (time.time() - start_time)
        disp = frame.copy()
        cv2.putText(disp, message, (30, 40),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.75, (255, 255, 255), 2)
        cv2.putText(disp, f"Starting in: {remaining:0.1f}s", (30, 80),
                    cv2.FONT_HERSHEY_SIMPLEX, 1.1, (0, 140, 255), 3)
        cv2.putText(disp, f"Word: {word}", (30, 120),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2)
        cv2.imshow("Data Collection", disp)
        if cv2.waitKey(1) & 0xFF == ord('q'):
            return False
    return True


def run_capture_session(cap, pose_landmarker, hand_landmarker, raw_dir, word,
                         frame_count, start_index, timestamp_state):
    """Captures frame_count raw images, numbered starting at start_index. Returns count saved."""
    saved = 0
    while saved < frame_count:
        ok, frame = cap.read()
        if not ok:
            continue

        frame = cv2.flip(frame, 1)  # mirror preview so it feels natural to the user
        h, w = frame.shape[:2]

        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)

        # Tasks API VIDEO mode requires a strictly increasing timestamp (ms)
        timestamp_state["ms"] += 33  # ~30fps step; exact value doesn't matter, just increasing
        ts = timestamp_state["ms"]

        pose_result = pose_landmarker.detect_for_video(mp_image, ts)
        hand_result = hand_landmarker.detect_for_video(mp_image, ts)

        disp = frame.copy()

        has_pose = len(pose_result.pose_landmarks) > 0
        has_hand = len(hand_result.hand_landmarks) > 0

        if has_pose and has_hand:
            crop = crop_upper_body(frame, pose_result.pose_landmarks[0], w, h)
            if crop is not None:
                idx = start_index + saved
                fname = os.path.join(raw_dir, f"{word}_{idx:04d}.jpg")
                cv2.imwrite(fname, crop)
                saved += 1

        cv2.putText(disp, f"Word: {word}  |  {saved}/{frame_count} (this session)", (30, 50),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 255, 140), 2)
        cv2.imshow("Data Collection", disp)

        if cv2.waitKey(1) & 0xFF == ord('q'):
            break

    return saved


def capture_raw_images(word):
    """
    Runs SESSIONS in sequence (varying distance/lighting between them) so the
    100 raw images captured for this word aren't just 100 near-identical
    copies of one exact pose/lighting instant.
    """
    raw_dir, _ = ensure_dirs(word)

    cap = cv2.VideoCapture(CAM_INDEX)
    if not cap.isOpened():
        print("Could not open camera.")
        return 0

    ensure_models()

    pose_options = mp_vision.PoseLandmarkerOptions(
        base_options=mp_tasks.BaseOptions(model_asset_path=POSE_MODEL_PATH),
        running_mode=mp_vision.RunningMode.VIDEO,
        num_poses=1,
        min_pose_detection_confidence=0.6,
        min_tracking_confidence=0.6,
    )
    hand_options = mp_vision.HandLandmarkerOptions(
        base_options=mp_tasks.BaseOptions(model_asset_path=HAND_MODEL_PATH),
        running_mode=mp_vision.RunningMode.VIDEO,
        num_hands=2,
        min_hand_detection_confidence=0.6,
        min_tracking_confidence=0.6,
    )

    timestamp_state = {"ms": 0}

    with mp_vision.PoseLandmarker.create_from_options(pose_options) as pose_landmarker, \
         mp_vision.HandLandmarker.create_from_options(hand_options) as hand_landmarker:

        existing_count = len([f for f in os.listdir(raw_dir) if f.lower().endswith(".jpg")])
        if existing_count > 0:
            print(f"Found {existing_count} existing raw images for '{word}' — "
                  f"new images will be added, not overwritten.")

        total_saved = existing_count
        session_saved_total = 0
        for i, (frame_count, message) in enumerate(SESSIONS):
            if i > 0:
                # Pause between sessions — don't auto-advance, wait for the user
                proceed = wait_for_space(cap, word, message)
                if not proceed:
                    break

            proceed = run_countdown(cap, word, COUNTDOWN_SEC, message)
            if not proceed:
                break

            saved = run_capture_session(
                cap, pose_landmarker, hand_landmarker, raw_dir, word,
                frame_count, total_saved, timestamp_state,
            )
            total_saved += saved
            session_saved_total += saved

            if saved < frame_count:
                # user pressed 'q' mid-session
                break

    cap.release()
    cv2.destroyAllWindows()
    return session_saved_total


# ── Augmentation ─────────────────────────────────────────────────────────
def augment_mirror(img):
    return cv2.flip(img, 1)


def augment_contrast(img):
    alpha = random.uniform(1.25, 1.6)   # contrast multiplier
    return np.clip(img.astype(np.float32) * alpha, 0, 255).astype(np.uint8)


def augment_brightness(img):
    beta = random.uniform(-35, 35)      # brightness offset
    return np.clip(img.astype(np.float32) + beta, 0, 255).astype(np.uint8)


def augment_color_jitter(img):
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV).astype(np.float32)
    hsv[..., 0] = (hsv[..., 0] + random.uniform(-10, 10)) % 180  # hue shift
    hsv[..., 1] = np.clip(hsv[..., 1] * random.uniform(0.7, 1.3), 0, 255)  # saturation
    hsv = hsv.astype(np.uint8)
    return cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR)


def generate_augmented(word):
    raw_dir, aug_dir = ensure_dirs(word)
    raw_files = sorted(f for f in os.listdir(raw_dir) if f.lower().endswith(".jpg"))

    if not raw_files:
        print(f"No raw images found for '{word}', skipping augmentation.")
        return 0

    count = 0
    for fname in raw_files:
        img = cv2.imread(os.path.join(raw_dir, fname))
        if img is None:
            continue

        variants = {
            "contrast":   augment_contrast(img),
            "brightness": augment_brightness(img),
            "color":      augment_color_jitter(img),
        }
        if MIRROR_AUGMENT:
            variants["mirror"] = augment_mirror(img)

        base = os.path.splitext(fname)[0]
        for tag, variant_img in variants.items():
            out_name = f"{base}_{tag}.jpg"
            cv2.imwrite(os.path.join(aug_dir, out_name), variant_img)
            count += 1

    return count


# ── Main ──────────────────────────────────────────────────────────────────
def main():
    print("=== ASL Static Word — Data Collection ===")
    print("Type 'quit' at any time to exit.\n")

    while True:
        word = input("Enter the word label to record (or 'quit'): ").strip().lower()
        if word in ("quit", "exit"):
            break
        if not word:
            continue

        print(f"\nRecording '{word}' — 3 short sessions (40 + 30 + 30 = 100 frames), "
              f"varying distance/lighting between them. Watch the camera window "
              f"for instructions before each session.")
        saved = capture_raw_images(word)
        print(f"Captured {saved} raw images for '{word}'.")

        if saved == 0:
            print("No images captured — skipping augmentation.\n")
            continue

        print("Generating augmented copies (mirror/contrast/brightness/color)...")
        aug_count = generate_augmented(word)
        print(f"Generated {aug_count} augmented images for '{word}'.")
        print(f"Total for '{word}': {saved + aug_count} images.\n")

    print("Done. Dataset saved under ./dataset/<word>/{raw,augmented}/")


if __name__ == "__main__":
    main()