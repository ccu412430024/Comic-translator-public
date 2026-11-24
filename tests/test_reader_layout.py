from copy import deepcopy
from types import SimpleNamespace
import unittest

import numpy as np
from PIL import Image, ImageDraw

from comic_pipeline.reader import ReaderProcessor
from comic_pipeline.reader_layout import prepare_layout, TEXTURED_TEXT_BOUNDS
from comic_pipeline.rendering import choose_region, default_font, render
from test_reader_processing import FakeEngine


def balloon():
    image = Image.new("RGB", (200, 240), "#777777")
    pen = ImageDraw.Draw(image)
    pen.ellipse((20, 10, 180, 230), fill="white", outline="black", width=3)
    for x in range(35, 100, 4):
        pen.line((x, 35, x, 205), fill="#555555", width=2)
    return np.array(image)


def block(**changes):
    result = dict(id="one", bbox=[70, 45, 135, 200], bubble_bbox=[20, 10, 181, 231],
                  source_text="明日は一緒に出かけましょう", translation="明天一起去逛逛吧……", orientation="vertical")
    result.update(changes)
    return result


class ReaderLayoutTests(unittest.TestCase):
    def test_textured_balloon_uses_original_text_bounds_despite_changed_white_components(self):
        original = balloon()
        entry = block()
        self.assertEqual(prepare_layout(original, [entry]), ["one"])
        fonts = []
        for offset in (0, 8, 20):
            cleaned = original.copy()
            cleaned[35:210, 95+offset:115+offset] = 255
            box, method, safe = choose_region(cleaned, entry)
            self.assertEqual(box, entry["bbox"])
            self.assertEqual(method, "source-text-bounds")
            self.assertIsNone(safe)
            result, info = render(cleaned, [entry], default_font())
            fonts.append(info[0]["font_size"])
            self.assertEqual("".join(info[0]["lines"]), entry["translation"])
            self.assertFalse(info[0]["clipped"])
            changed = np.any(np.asarray(result) != cleaned, axis=2)
            permitted = np.zeros(changed.shape, bool)
            x1, y1, x2, y2 = entry["bbox"]
            permitted[y1:y2, x1:x2] = True
            self.assertFalse(np.any(changed & ~permitted))
        self.assertEqual(len(set(fonts)), 1)
        self.assertGreaterEqual(fonts[0], 18)

    def test_uniform_balloon_retains_its_contour_and_explicit_layout_remains_authoritative(self):
        image = Image.new("RGB", (200, 240), "#777777")
        ImageDraw.Draw(image).ellipse((20, 10, 180, 230), fill="white", outline="black", width=3)
        original = np.array(image)
        entry = block()
        self.assertEqual(prepare_layout(original, [entry]), [])
        self.assertEqual(choose_region(original, entry)[1], "bubble-component")
        explicit = block(layout_bbox=[80, 50, 130, 190])
        self.assertEqual(prepare_layout(balloon(), [explicit]), [])
        self.assertEqual(choose_region(balloon(), explicit)[0], explicit["layout_bbox"])

    def test_reuse_recalculates_source_policy_and_preserved_text_is_not_reclassified(self):
        entry = block(layout_region_policy=TEXTURED_TEXT_BOUNDS)
        self.assertEqual(prepare_layout(np.full((240, 200, 3), 255, np.uint8), [entry]), [])
        self.assertNotIn("layout_region_policy", entry)
        entries = [block(preserve_original=True), block(translation=""), block(bubble_bbox=None)]
        self.assertEqual(prepare_layout(balloon(), entries), [])
        self.assertTrue(all("layout_region_policy" not in row for row in entries))

    def test_reader_uses_source_background_even_when_cleaner_returns_a_uniform_image(self):
        calls = dict(translate=0)
        class Engine(FakeEngine):
            def detect(self, pixels):
                return [SimpleNamespace(xyxy=[70, 45, 135, 200], bubble_xyxy=[20, 10, 181, 231],
                    direction="vertical", font_color=[0, 0, 0], text_class="text_bubble")]
            def clean(self, pixels, mask):
                return np.full_like(pixels, 255)
        class Translator:
            requests = []
            def translate(self, blocks):
                calls["translate"] += 1
                return {row["id"]: block()["translation"] for row in blocks}
        processor = ReaderProcessor(Engine(), lambda *_: Translator())
        settings = dict(key="", model="test", cleaning="standard", layout="contour")
        image = Image.fromarray(balloon())
        first = processor.process(image, "standard", "test", settings, lambda *_: None)
        second = processor.process(image, "standard", "test", settings, lambda *_: None)
        for result in (first, second):
            self.assertEqual(result["metrics"]["layout_geometry"]["source_text_ids"], ["b0001"])
            self.assertEqual(result["metrics"]["lettering"][0]["region_method"], "source-text-bounds")
            self.assertGreaterEqual(result["metrics"]["lettering"][0]["font_size"], 18)
        self.assertTrue(second["metrics"]["translation_cached"])
        self.assertTrue(second["metrics"]["cleaning_cached"])
        self.assertEqual(calls["translate"], 1)

    def test_free_text_does_not_shrink_into_a_white_sliver_after_cleanup(self):
        original=np.full((200,120,3),255,np.uint8)
        divided=original.copy();divided[20:180,49:51]=0
        entry=block(bbox=[20,20,80,180],bubble_bbox=None,translation='我們明天見。')
        fonts=[]
        for pixels in (original,divided):
            box,method,_=choose_region(pixels,entry)
            self.assertEqual(box,entry['bbox'])
            _,info=render(pixels,[entry],default_font())
            fonts.append(info[0]['font_size'])
            self.assertFalse(info[0]['overflow'])
            self.assertFalse(info[0]['clipped'])
        self.assertEqual(fonts[0],fonts[1])


if __name__ == "__main__":
    unittest.main()
