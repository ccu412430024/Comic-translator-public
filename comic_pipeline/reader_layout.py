"""Keep textured balloon lettering and small text anchored to source geometry."""
from .bubble_cleanup import uniform_bubble_background

SOURCE_LAYOUT_POLICY = "source-background-small-text-v2"
TEXTURED_TEXT_BOUNDS = "textured-bubble-text-bounds"
SMALL_TEXT_BOUNDS = "small-text-bounds"


def small_text_block(block):
    x1, y1, x2, y2 = block["bbox"]
    scale = max(1, float(block.get("source_layout_scale", block.get("render_scale", 1))))
    return min(x2-x1, y2-y1)/scale < 14


def prepare_layout(original, blocks):
    selected = []
    for block in blocks:
        # Use the source page height, not thumbnail reduction, so a small word
        # stays small when the reader switches between one and two pages.
        block["source_layout_scale"] = max(1, float(block.get("render_scale",1)), original.shape[0]/1000)
        if block.get("layout_region_policy") in (TEXTURED_TEXT_BOUNDS, SMALL_TEXT_BOUNDS):
            block.pop("layout_region_policy")
        if (block.get("preserve_original") or not block.get("translation", "").strip()
                or block.get("layout_bbox") or block.get("layout_regions")):
            continue
        if small_text_block(block):
            block["layout_region_policy"] = SMALL_TEXT_BOUNDS
            selected.append(block["id"])
            continue
        if not block.get("bubble_bbox"):
            continue
        # A window or white highlight within a transparent balloon is artwork,
        # not a measured balloon interior. Its connected component can change
        # after inpainting or resampling and collapse the chosen lettering area.
        if not uniform_bubble_background(original, block):
            block["layout_region_policy"] = TEXTURED_TEXT_BOUNDS
            selected.append(block["id"])
    return selected
