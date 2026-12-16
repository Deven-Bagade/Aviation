"""
Train the two XGBoost models and export them to ONNX for in-browser
inference (onnxruntime-web):

  public/models/ai/classifier_xgb/   fault classifier (10 classes)
  public/models/ai/rul_xgb/          remaining-useful-life regressor (hours)

Each folder gets model.onnx, meta.json (inputs/outputs) and results.json
(test metrics + confusion matrix, shown on the AI Analysis page).

Free tooling only:
    pip install xgboost scikit-learn onnx onnxmltools onnxruntime

Usage (after `npm run ai:dataset`):
    python scripts/train_xgb.py
"""

import json
import os
import time

import numpy as np
import onnxruntime as ort
import xgboost as xgb
from onnxmltools import convert_xgboost
from onnxmltools.convert.common.data_types import FloatTensorType
from sklearn.metrics import (accuracy_score, classification_report, confusion_matrix,
                             f1_score, mean_absolute_error, mean_squared_error, r2_score)
from sklearn.model_selection import train_test_split

ROOT = os.path.join(os.path.dirname(__file__), "..")
DATA = os.path.join(ROOT, "datasets", "telemetry_train.json")
OUT = os.path.join(ROOT, "public", "models", "ai")
LABELS = json.load(open(os.path.join(ROOT, "src", "ai", "faultLabels.json")))
FEATURES = [f["key"] for f in json.load(open(os.path.join(ROOT, "src", "ai", "featureConfig.json")))["features"]]

print("Loading", DATA)
rows = json.load(open(DATA))
X = np.array([r["features"] for r in rows], dtype=np.float32)
y = np.array([r["faultIndex"] for r in rows], dtype=np.int64)
deg = np.array([r["degradation"] / 100.0 for r in rows], dtype=np.float32)
rul = np.array([r["rulHours"] for r in rows], dtype=np.float32)
print(f"{len(rows)} samples, {X.shape[1]} features")


def to_onnx(model, n_inputs, path):
    onx = convert_xgboost(model, initial_types=[("input", FloatTensorType([None, n_inputs]))], target_opset=15)
    with open(path, "wb") as f:
        f.write(onx.SerializeToString())
    return ort.InferenceSession(path, providers=["CPUExecutionProvider"])


# ------------------------------------------------------------------ classifier
Xtr, Xte, ytr, yte = train_test_split(X, y, test_size=0.2, random_state=7, stratify=y)
clf = xgb.XGBClassifier(
    objective="multi:softprob", num_class=len(LABELS), n_estimators=220, max_depth=6,
    learning_rate=0.12, subsample=0.9, colsample_bytree=0.9, eval_metric="mlogloss", n_jobs=4,
)
t0 = time.time()
clf.fit(Xtr, ytr)
train_time = time.time() - t0
pred = clf.predict(Xte)
acc = accuracy_score(yte, pred)
print(f"Classifier accuracy {acc:.4f}  ({train_time:.1f}s)")

cdir = os.path.join(OUT, "classifier_xgb")
os.makedirs(cdir, exist_ok=True)
sess = to_onnx(clf, X.shape[1], os.path.join(cdir, "model.onnx"))
names = [o.name for o in sess.get_outputs()]
onnx_probs = sess.run(None, {"input": Xte[:500]})[1]
onnx_probs = np.array([[p[i] for i in range(len(LABELS))] for p in onnx_probs]) if isinstance(onnx_probs, list) else onnx_probs
assert np.allclose(onnx_probs, clf.predict_proba(Xte[:500]), atol=1e-4), "ONNX classifier mismatch"

t0 = time.time()
for _ in range(200):
    sess.run(None, {"input": Xte[:1]})
latency_ms = (time.time() - t0) / 200 * 1000

json.dump({
    "labels": LABELS, "features": FEATURES, "input_name": "input",
    "label_output_name": names[0], "probability_output_name": names[1],
    "note": "Trained by scripts/train_xgb.py on data from src/simulation/telemetryEngine.ts."
}, open(os.path.join(cdir, "meta.json"), "w"), indent=2)

report = classification_report(yte, pred, target_names=LABELS, output_dict=True, zero_division=0)
importance = clf.feature_importances_.tolist()
json.dump({
    "algorithm": "xgboost", "task": "fault_classifier",
    "n_train": int(len(Xtr)), "n_test": int(len(Xte)),
    "metrics": {
        "accuracy": acc,
        "macro_f1": f1_score(yte, pred, average="macro"),
        "weighted_f1": f1_score(yte, pred, average="weighted"),
        "per_class_report": report,
        "confusion_matrix": confusion_matrix(yte, pred, labels=list(range(len(LABELS)))).tolist(),
        "train_time_sec": train_time,
        "inference_latency_ms": latency_ms,
    },
    "feature_importance": dict(zip(FEATURES, importance)),
}, open(os.path.join(cdir, "results.json"), "w"), indent=2)

# ------------------------------------------------------------------ RUL regressor
Xr = np.hstack([X, deg[:, None]])
Xtr, Xte, ytr, yte = train_test_split(Xr, rul, test_size=0.2, random_state=7)
reg = xgb.XGBRegressor(n_estimators=300, max_depth=7, learning_rate=0.08, subsample=0.9,
                       colsample_bytree=0.9, n_jobs=4)
t0 = time.time()
# Remaining life spans 0..5000 h, so the model learns log(1 + hours).
reg.fit(Xtr, np.log1p(ytr))
train_time = time.time() - t0
p = np.expm1(reg.predict(Xte)).clip(0, 5000)
rmse = float(np.sqrt(mean_squared_error(yte, p)))
mae = float(mean_absolute_error(yte, p))
r2 = float(r2_score(yte, p))
print(f"RUL  RMSE {rmse:.2f} h  MAE {mae:.2f} h  R2 {r2:.4f}  ({train_time:.1f}s)")

rdir = os.path.join(OUT, "rul_xgb")
os.makedirs(rdir, exist_ok=True)
sess = to_onnx(reg, Xr.shape[1], os.path.join(rdir, "model.onnx"))
onnx_p = sess.run(None, {"input": Xte[:500]})[0].ravel()
assert np.allclose(onnx_p, reg.predict(Xte[:500]), atol=1e-3, rtol=1e-3), "ONNX RUL mismatch"
mask = yte < 500
mae_short = float(mean_absolute_error(yte[mask], p[mask])) if mask.any() else None

json.dump({
    "features": FEATURES + ["degradation"], "input_name": "input",
    "output_name": sess.get_outputs()[0].name, "output_unit": "hours",
    "output_transform": "log1p",
    "degradation_scaling": "overallDegradation / 100 (0..1)",
    "note": "Trained by scripts/train_xgb.py on data from src/simulation/telemetryEngine.ts."
}, open(os.path.join(rdir, "meta.json"), "w"), indent=2)
json.dump({
    "algorithm": "xgboost", "task": "rul_estimator",
    "n_train": int(len(Xtr)), "n_test": int(len(Xte)),
    "metrics": {"test_rmse_hours": rmse, "test_mae_hours": mae, "test_r2": r2,
                "test_r2_log": float(r2_score(np.log1p(yte), np.log1p(p))),
                "test_mae_hours_under_500h": mae_short,
                "train_time_sec": train_time},
    "feature_importance": dict(zip(FEATURES + ["degradation"], reg.feature_importances_.tolist())),
}, open(os.path.join(rdir, "results.json"), "w"), indent=2)

print("Saved ONNX models to", OUT)
