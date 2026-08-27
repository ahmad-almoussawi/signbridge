import os
import json
import time
import urllib.request

import cv2
import numpy as np
import torch
import torch.nn as nn
from torchvision import models, transforms
from PIL import Image

import mediapipe as mp
from mediapipe.tasks import python as mp_tasks
from mediapipe.tasks.python import vision as mp_vision

CROP_SIZE     = 224
CAM_INDEX     = 0
WEIGHTS_PATH  = "model_weights.pth"
LABEL_MAP_PATH = "label_map.json"

TOP_FACTOR    = 1.4
BOTTOM_FACTOR = 1.9
SIDE_FACTOR   = 1.6

CONFIDENCE_THRESHOLD = 0.60 
PREDICT_EVERY_N_FRAMES = 3  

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

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"

LEFT_SHOULDER, RIGHT_SHOULDER, NOSE = 11, 12, 0


def ensure_models():
    os.makedirs(MODELS_DIR, exist_ok=True)
    for path, url in [(POSE_MODEL_PATH, POSE_MODEL_URL),
                       (HAND_MODEL_PATH, HAND_MODEL_URL)]:
        if not os.path.exists(path):
            print(f"Downloading model: {os.path.basename(path)} ...")
            urllib.request.urlretrieve(url, path)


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
    side = max(box_w, box_h)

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


def load_model(num_classes):
    model = models.resnet18(weights=None)
    model.fc = nn.Linear(model.fc.in_features, num_classes)
    model.load_state_dict(torch.load(WEIGHTS_PATH, map_location=DEVICE))
    model.to(DEVICE)
    model.eval()
    return model


infer_transform = transforms.Compose([
    transforms.Resize((CROP_SIZE, CROP_SIZE)),
    transforms.ToTensor(),
    transforms.Normalize(mean=[0.485, 0.456, 0.406],
                          std=[0.229, 0.224, 0.225]),
])


def predict(model, crop_bgr, idx_to_label):
    img_rgb = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2RGB)
    pil_img = Image.fromarray(img_rgb)
    tensor = infer_transform(pil_img).unsqueeze(0).to(DEVICE)

    with torch.no_grad():
        logits = model(tensor)
        probs = torch.softmax(logits, dim=1)[0]
        conf, idx = torch.max(probs, dim=0)

    label = idx_to_label[str(idx.item())]
    return label, conf.item()


def main():
    if not os.path.exists(WEIGHTS_PATH) or not os.path.exists(LABEL_MAP_PATH):
        print(f"Missing '{WEIGHTS_PATH}' or '{LABEL_MAP_PATH}'. Run train.py first.")
        return

    with open(LABEL_MAP_PATH) as f:
        idx_to_label = json.load(f)
    num_classes = len(idx_to_label)
    print(f"Loaded {num_classes} classes: {list(idx_to_label.values())}")

    model = load_model(num_classes)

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

    cap = cv2.VideoCapture(CAM_INDEX)
    if not cap.isOpened():
        print("Could not open camera.")
        return

    ts_ms = 0
    frame_i = 0
    last_label, last_conf = "-", 0.0

    print("Running live test. Press 'q' to quit.")

    with mp_vision.PoseLandmarker.create_from_options(pose_options) as pose_landmarker, \
         mp_vision.HandLandmarker.create_from_options(hand_options) as hand_landmarker:

        while True:
            ok, frame = cap.read()
            if not ok:
                continue

            frame = cv2.flip(frame, 1)
            h, w = frame.shape[:2]

            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)

            ts_ms += 33
            pose_result = pose_landmarker.detect_for_video(mp_image, ts_ms)
            hand_result = hand_landmarker.detect_for_video(mp_image, ts_ms)

            disp = frame.copy()
            has_pose = len(pose_result.pose_landmarks) > 0
            has_hand = len(hand_result.hand_landmarks) > 0

            if has_pose and has_hand:
                crop = crop_upper_body(frame, pose_result.pose_landmarks[0], w, h)

                if crop is not None:
                    frame_i += 1
                    if frame_i % PREDICT_EVERY_N_FRAMES == 0:
                        last_label, last_conf = predict(model, crop, idx_to_label)

                    # Small preview of exactly what the model sees
                    preview = cv2.resize(crop, (140, 140))
                    disp[10:150, w - 150:w - 10] = preview
                    cv2.rectangle(disp, (w - 150, 10), (w - 10, 150), (126, 179, 247), 1)

            if last_conf >= CONFIDENCE_THRESHOLD:
                text = f"{last_label}  ({last_conf:.2f})"
                color = (0, 255, 140)
            else:
                text = f"uncertain  ({last_conf:.2f})"
                color = (0, 140, 255)

            cv2.putText(disp, text, (30, 50),
                        cv2.FONT_HERSHEY_SIMPLEX, 1.1, color, 3)

            cv2.imshow("Live Test", disp)
            if cv2.waitKey(1) & 0xFF == ord('q'):
                break

    cap.release()
    cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
