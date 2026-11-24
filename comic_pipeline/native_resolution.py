"""Separate native page pixels from the bounded analysis coordinate space."""
from copy import deepcopy
import hashlib
import json
import math

from PIL import Image

NATIVE_POLICY = "native-pages-v1"
ANALYSIS_LONG_SIDE = 1600


def decode_native(value, identity, decode_image):
    if value is None:
        return {}
    if not isinstance(value, dict) or not identity:
        raise ValueError("原始頁圖需要有效的閱讀器頁面資料")
    image = decode_image(value.get("image"))
    pages = value.get("pages")
    expected = {p["index"] for p in identity["pages"]}
    if not isinstance(pages, list) or not 1 <= len(pages) <= 2 or len(pages) != len(expected):
        raise ValueError("原始頁圖與目前頁面未能對應")
    checked = []
    for page in pages:
        if not isinstance(page, dict) or type(page.get("index")) is not int:
            raise ValueError("原始頁圖索引無效")
        box = page.get("bbox")
        if not isinstance(box, list) or len(box) != 4 or any(type(n) is not int for n in box):
            raise ValueError("原始頁圖範圍無效")
        x1, y1, x2, y2 = box
        if not (0 <= x1 < x2 <= image.width and 0 <= y1 < y2 <= image.height):
            raise ValueError("原始頁圖範圍超出圖片")
        if any(min(x2,p["bbox"][2]) > max(x1,p["bbox"][0]) and
               min(y2,p["bbox"][3]) > max(y1,p["bbox"][1]) for p in checked):
            raise ValueError("原始頁圖範圍不可重疊")
        checked.append(dict(index=page["index"], bbox=list(box)))
    if {p["index"] for p in checked} != expected:
        raise ValueError("原始頁圖與目前頁面未能對應")
    native_identity = deepcopy(identity)
    native_identity["pages"] = [dict(index=p["index"], bbox=[v/(image.width if i%2==0 else image.height)
        for i,v in enumerate(p["bbox"])]) for p in checked]
    digest = hashlib.sha256(image.tobytes()+json.dumps(checked,sort_keys=True).encode()).hexdigest()
    return dict(_native_image=image, _native_pages=checked, _native_identity=native_identity,
                _native_digest=digest)


def analysis_image(source):
    scale = min(1, ANALYSIS_LONG_SIDE/max(source.size))
    size = tuple(max(16,round(n*scale)) for n in source.size)
    return source.resize(size, Image.Resampling.LANCZOS) if size != source.size else source


def scale_blocks(blocks, analysis_size, native_size):
    result = deepcopy(blocks)
    sx, sy = native_size[0]/analysis_size[0], native_size[1]/analysis_size[1]
    def box(value):
        return [max(0,math.floor(value[0]*sx)), max(0,math.floor(value[1]*sy)),
                min(native_size[0],math.ceil(value[2]*sx)), min(native_size[1],math.ceil(value[3]*sy))]
    for block in result:
        block["render_scale"] = max(sx, sy)
        for key in ("bbox", "bubble_bbox", "layout_bbox"):
            if block.get(key) is not None:
                block[key] = box(block[key])
        for region in block.get("layout_regions", []):
            region["bbox"] = box(region["bbox"])
    return result
