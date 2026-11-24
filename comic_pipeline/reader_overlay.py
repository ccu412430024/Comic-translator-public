"""Lossless sparse overlays leave the reader's unchanged artwork visible."""
import io
import time

import numpy as np
from PIL import Image

OVERLAY_POLICY = "changed-pixels-v1"


def make_overlay(original, rendered):
    started = time.perf_counter()
    with Image.open(io.BytesIO(rendered)) as opened:
        if opened.size != original.size:
            raise ValueError("Rendered image does not match its source frame")
        pixels = np.array(opened.convert("RGB"))
    changed = np.any(pixels != np.asarray(original.convert("RGB")), axis=2)
    # Zero RGB as well as alpha outside edits: no duplicate page background is
    # needed in this PNG, and transparent pixels compress to very little data.
    rgba = np.zeros((*changed.shape, 4), np.uint8)
    rgba[changed, :3] = pixels[changed]
    rgba[changed, 3] = 255
    output = io.BytesIO()
    Image.fromarray(rgba).save(output, format="PNG")
    count = int(np.count_nonzero(changed))
    return output.getvalue(), dict(policy=OVERLAY_POLICY, changed_pixels=count,
        unchanged_pixels=int(changed.size-count), changed_fraction=count/changed.size,
        seconds=round(time.perf_counter()-started, 4))
