"""Regenerate the portable review page using the bundled evaluation and dataset."""
import itertools
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
def read(path):
    return json.loads((root / path).read_text())

models = "public/models/ai/"
clf = read(models + "classifier_xgb/results.json")
life = read(models + "rul_xgb/results.json")
meta = read(models + "classifier_xgb/meta.json")
rows = read("datasets/telemetry_train.json")
cases = {}
channels = ["cht", "oilPressure", "vibration", "rpm"]
indices = [meta["features"].index(key) for key in channels]
offset = 0
for label, group in itertools.groupby(rows, key=lambda row: row["faultIndex"]):
    batch = list(group)
    name = meta["labels"][label]
    if name not in cases and len(batch) >= 32:
        cases[name] = {"start": offset, "signals": [[round(row["features"][i], 4) for i in indices] for row in batch[:32]]}
    offset += len(batch)
assert set(cases) == set(meta["labels"])
matrix = clf["metrics"]["confusion_matrix"]
assert sum(map(sum, matrix)) == clf["n_test"]
payload = dict(cases=cases, labels=meta["labels"], matrix=matrix, count=clf["n_test"],
               accuracy=clf["metrics"]["accuracy"], mae=life["metrics"]["test_mae_hours"],
               rmse=life["metrics"]["test_rmse_hours"])
template = (root / "pitch/template.html").read_text()
(root / "public/pitch.html").write_text(template.replace("/*DATA*/null", json.dumps(payload, separators=(",", ":"))))
