"""Explicit model download script for MORII local faster-whisper STT.

Models are never downloaded automatically during normal app startup.
Run this script manually to cache Whisper weights locally:
  python stt_service/download_model.py --model small
"""

import argparse
import os
import sys


def main() -> int:
    parser = argparse.ArgumentParser(description="Download faster-whisper model weights locally.")
    parser.add_argument(
        "--model",
        default=os.getenv("STT_MODEL", "small"),
        choices=["base", "small", "medium"],
        help="Whisper model size (default: small)",
    )
    args = parser.parse_args()

    try:
        from faster_whisper import download_model
    except ImportError:
        print("Error: faster-whisper is not installed. Run: pip install -r stt_service/requirements.txt", file=sys.stderr)
        return 1

    print(f"Downloading faster-whisper '{args.model}' model...")
    path = download_model(args.model)
    print(f"Model '{args.model}' cached locally at: {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
