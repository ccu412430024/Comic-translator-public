"""Normalize reader-provided page bounds while retaining the display canvas."""
from copy import deepcopy
import math

from .page_identity import validate_identity

FRAME_POLICY = "reader-page-bounds-v1"


def content_bounds(identity, size):
    width, height = size
    if identity is None:
        return (0, 0, width, height)
    identity = validate_identity(identity)
    boxes = [page["bbox"] for page in identity["pages"]]
    # Round outwards to retain antialiased pixels at fractional page edges.
    return (
        max(0, math.floor(min(box[0] for box in boxes) * width)),
        max(0, math.floor(min(box[1] for box in boxes) * height)),
        min(width, math.ceil(max(box[2] for box in boxes) * width)),
        min(height, math.ceil(max(box[3] for box in boxes) * height)),
    )


def identity_in_bounds(identity, bounds, size):
    left, top, right, bottom = bounds
    width, height = size
    result = deepcopy(identity)
    for page in result["pages"]:
        x1, y1, x2, y2 = page["bbox"]
        page["bbox"] = [
            max(0.0, min(1.0, (x1 * width - left) / (right - left))),
            max(0.0, min(1.0, (y1 * height - top) / (bottom - top))),
            max(0.0, min(1.0, (x2 * width - left) / (right - left))),
            max(0.0, min(1.0, (y2 * height - top) / (bottom - top))),
        ]
    return result


def canvas_blocks(blocks, bounds):
    left, top = bounds[:2]
    result = deepcopy(blocks)
    for block in result:
        for key in ("bbox", "bubble_bbox"):
            if block.get(key) is not None:
                x1, y1, x2, y2 = block[key]
                block[key] = [x1 + left, y1 + top, x2 + left, y2 + top]
    return result
