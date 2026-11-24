"""Confirm contradictory Japanese text directions using isolated CTD text."""
import numpy as np

from .upstream import configure

ORIENTATION_POLICY = "ctd-text-mask-v1"


def tall_horizontal_candidates(blocks):
    return [
        block for block in blocks
        if block.get("orientation") == "horizontal"
        and not block.get("preserve_original")
        and block.get("translation", "").strip()
        and block["bbox"][3] - block["bbox"][1] >= 1.8 * (block["bbox"][2] - block["bbox"][0])
        and any("\u3040" <= char <= "\u30ff" or "\u3400" <= char <= "\u9fff"
                for char in block.get("source_text", ""))
    ]


def confirm_vertical_text(probability, candidates):
    configure()
    from modules.detection.heuristic_lines.core import _detect_lines_and_direction_in_crop
    corrected = []
    for block in candidates:
        x1, y1, x2, y2 = block["bbox"]
        mask = probability[y1:y2, x1:x2] > .3
        if mask.sum() < 16 or mask.mean() > .85:
            continue
        isolated = np.repeat(np.where(mask, 0, 255).astype(np.uint8)[:, :, None], 3, axis=2)
        try:
            lines, direction = _detect_lines_and_direction_in_crop(isolated, "ja")
        except (IndexError, ValueError):
            continue
        if direction == "vertical" and lines:
            block.update(orientation="vertical", orientation_source="ctd-text-mask")
            corrected.append(block["id"])
    return corrected
