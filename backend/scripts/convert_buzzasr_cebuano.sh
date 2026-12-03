#!/usr/bin/env bash
set -euo pipefail

# One-time converter: converts BuzzASR/cebuano (MIT, EMNLP 2026) into CTranslate2 INT8
# so TranscriptiBuddy can run it directly via faster-whisper on CPU with no PyTorch at runtime.

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT_DIR="${1:-$PROJECT_ROOT/data/models/buzzasr-cebuano-ct2}"
TMP_VENV="/tmp/tbuddy_ct2_conv_venv"
TMP_HF_CACHE="/tmp/tbuddy_ct2_hf_cache"

if [[ -f "$OUT_DIR/model.bin" ]]; then
  echo "Already converted: $OUT_DIR"
  exit 0
fi

cleanup() {
  rm -rf "$TMP_VENV" "$TMP_HF_CACHE"
}
trap cleanup EXIT

echo "[1/3] Creating temporary converter virtualenv..."
python3 -m venv "$TMP_VENV"
"$TMP_VENV/bin/pip" install --quiet --upgrade pip
"$TMP_VENV/bin/pip" install --quiet --index-url https://download.pytorch.org/whl/cpu torch
"$TMP_VENV/bin/pip" install --quiet "ctranslate2==4.9.1" "transformers>=4.48" "huggingface_hub>=0.27" "safetensors"

echo "[2/3] Downloading BuzzASR/cebuano and converting to CTranslate2 INT8..."
mkdir -p "$(dirname "$OUT_DIR")"
HF_HOME="$TMP_HF_CACHE" "$TMP_VENV/bin/ct2-transformers-converter" \
  --model BuzzASR/cebuano \
  --output_dir "$OUT_DIR" \
  --quantization int8 \
  --copy_files tokenizer.json preprocessor_config.json README.md \
  --force

echo "[3/3] Done! Converted model saved to: $OUT_DIR"
ls -lh "$OUT_DIR"
