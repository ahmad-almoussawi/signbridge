import os
import json
import random
from collections import defaultdict

import torch
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader
from torchvision import models, transforms
from PIL import Image

# ── Config ────────────────────────────────────────────────────────────────
DATASET_DIR   = "dataset"
IMG_SIZE      = 224
BATCH_SIZE    = 32
EPOCHS        = 20
LR            = 1e-4
VAL_SPLIT     = 0.10
TEST_SPLIT    = 0.10
SEED          = 42
DEVICE        = "cuda" if torch.cuda.is_available() else "cpu"
WEIGHTS_OUT   = "model_weights.pth"
LABEL_MAP_OUT = "label_map.json"

random.seed(SEED)
torch.manual_seed(SEED)

def gather_class_groups(dataset_dir):
    """
    Returns: {word: [group, group, ...]} where each group is a list of
    filepaths (1 raw image + its augmented siblings).
    """
    class_groups = defaultdict(list)
    for word in sorted(os.listdir(dataset_dir)):
        word_dir = os.path.join(dataset_dir, word)
        if not os.path.isdir(word_dir):
            continue

        raw_dir = os.path.join(word_dir, "raw")
        aug_dir = os.path.join(word_dir, "augmented")
        if not os.path.isdir(raw_dir):
            continue

        aug_files = []
        if os.path.isdir(aug_dir):
            aug_files = [f for f in os.listdir(aug_dir)
                         if f.lower().endswith((".jpg", ".jpeg", ".png"))]

        raw_files = sorted(f for f in os.listdir(raw_dir)
                            if f.lower().endswith((".jpg", ".jpeg", ".png")))

        for raw_fname in raw_files:
            base = os.path.splitext(raw_fname)[0]  # e.g. "hello_0007"
            group = [os.path.join(raw_dir, raw_fname)]
            # Any augmented file named "<base>_<tag>.jpg" belongs to this group
            for aug_fname in aug_files:
                if aug_fname.startswith(base + "_"):
                    group.append(os.path.join(aug_dir, aug_fname))
            class_groups[word].append(group)

    return class_groups


def split_groups(groups, val_frac, test_frac):
    """Split a list of groups (each a list of filepaths) into train/val/test,
    keeping every group intact within a single split."""
    groups = groups[:]
    random.shuffle(groups)
    n = len(groups)
    n_val = max(1, int(n * val_frac))
    n_test = max(1, int(n * test_frac))
    val_groups = groups[:n_val]
    test_groups = groups[n_val:n_val + n_test]
    train_groups = groups[n_val + n_test:]

    # Flatten groups back into plain file lists
    train = [f for g in train_groups for f in g]
    val   = [f for g in val_groups for f in g]
    test  = [f for g in test_groups for f in g]
    return train, val, test


# ── Dataset ────────────────────────────────────────────────────────────────
class HandCropDataset(Dataset):
    def __init__(self, samples, label_to_idx, transform):
        # samples: list of (filepath, label_str)
        self.samples = samples
        self.label_to_idx = label_to_idx
        self.transform = transform

    def __len__(self):
        return len(self.samples)

    def __getitem__(self, idx):
        path, label = self.samples[idx]
        img = Image.open(path).convert("RGB")
        img = self.transform(img)
        return img, self.label_to_idx[label]


train_transform = transforms.Compose([
    transforms.Resize((IMG_SIZE, IMG_SIZE)),
    transforms.ToTensor(),
    transforms.Normalize(mean=[0.485, 0.456, 0.406],
                          std=[0.229, 0.224, 0.225]),
])

eval_transform = train_transform  # crops are already augmented on disk


def build_datasets():
    class_groups = gather_class_groups(DATASET_DIR)
    if not class_groups:
        raise RuntimeError(f"No classes found in '{DATASET_DIR}'. "
                            f"Run collect_data.py first.")

    labels = sorted(class_groups.keys())
    label_to_idx = {label: i for i, label in enumerate(labels)}

    train_samples, val_samples, test_samples = [], [], []
    for label, groups in class_groups.items():
        n_images = sum(len(g) for g in groups)
        if len(groups) < 10:
            print(f"Warning: class '{label}' only has {len(groups)} raw images "
                  f"({n_images} total with augmentation).")
        tr, va, te = split_groups(groups, VAL_SPLIT, TEST_SPLIT)
        train_samples += [(f, label) for f in tr]
        val_samples   += [(f, label) for f in va]
        test_samples  += [(f, label) for f in te]

    print(f"Classes: {labels}")
    print(f"Train/Val/Test sizes: {len(train_samples)}/{len(val_samples)}/{len(test_samples)}")

    train_ds = HandCropDataset(train_samples, label_to_idx, train_transform)
    val_ds   = HandCropDataset(val_samples,   label_to_idx, eval_transform)
    test_ds  = HandCropDataset(test_samples,  label_to_idx, eval_transform)

    return train_ds, val_ds, test_ds, label_to_idx


# ── Model ────────────────────────────────────────────────────────────────
def build_model(num_classes):
    model = models.resnet18(weights=models.ResNet18_Weights.IMAGENET1K_V1)
    model.fc = nn.Linear(model.fc.in_features, num_classes)
    return model.to(DEVICE)


# ── Train / eval loops ──────────────────────────────────────────────────
def run_epoch(model, loader, criterion, optimizer=None):
    is_train = optimizer is not None
    model.train() if is_train else model.eval()

    total_loss, correct, total = 0.0, 0, 0
    torch.set_grad_enabled(is_train)

    for imgs, labels in loader:
        imgs, labels = imgs.to(DEVICE), labels.to(DEVICE)

        if is_train:
            optimizer.zero_grad()

        outputs = model(imgs)
        loss = criterion(outputs, labels)

        if is_train:
            loss.backward()
            optimizer.step()

        total_loss += loss.item() * imgs.size(0)
        preds = outputs.argmax(dim=1)
        correct += (preds == labels).sum().item()
        total += labels.size(0)

    return total_loss / total, correct / total


def main():
    train_ds, val_ds, test_ds, label_to_idx = build_datasets()
    num_classes = len(label_to_idx)

    train_loader = DataLoader(train_ds, batch_size=BATCH_SIZE, shuffle=True, num_workers=2)
    val_loader   = DataLoader(val_ds,   batch_size=BATCH_SIZE, shuffle=False, num_workers=2)
    test_loader  = DataLoader(test_ds,  batch_size=BATCH_SIZE, shuffle=False, num_workers=2)

    model = build_model(num_classes)
    criterion = nn.CrossEntropyLoss()
    optimizer = torch.optim.Adam(model.parameters(), lr=LR)

    best_val_acc = 0.0

    print(f"\nTraining on device: {DEVICE}\n")
    for epoch in range(1, EPOCHS + 1):
        train_loss, train_acc = run_epoch(model, train_loader, criterion, optimizer)
        val_loss, val_acc = run_epoch(model, val_loader, criterion, optimizer=None)

        print(f"Epoch {epoch:02d}/{EPOCHS} | "
              f"train_loss={train_loss:.4f} train_acc={train_acc:.3f} | "
              f"val_loss={val_loss:.4f} val_acc={val_acc:.3f}")

        if val_acc > best_val_acc:
            best_val_acc = val_acc
            torch.save(model.state_dict(), WEIGHTS_OUT)
            print(f"  -> saved new best model (val_acc={val_acc:.3f})")

    # ── Final test evaluation using best saved weights ────────────────────
    model.load_state_dict(torch.load(WEIGHTS_OUT, map_location=DEVICE))
    test_loss, test_acc = run_epoch(model, test_loader, criterion, optimizer=None)
    print(f"\nFinal test accuracy: {test_acc:.3f} (loss={test_loss:.4f})")

    # ── Save label map (idx -> word) ──────────────────────────────────────
    idx_to_label = {str(i): label for label, i in label_to_idx.items()}
    with open(LABEL_MAP_OUT, "w") as f:
        json.dump(idx_to_label, f, indent=2)

    print(f"\nSaved weights to '{WEIGHTS_OUT}'")
    print(f"Saved label map to '{LABEL_MAP_OUT}'")


if __name__ == "__main__":
    main()