from copy import deepcopy
from types import SimpleNamespace
import unittest

import numpy as np
from PIL import Image

from comic_pipeline.reader import ReaderProcessor
from comic_pipeline.reader_orientation import tall_horizontal_candidates, confirm_vertical_text
from test_reader_processing import FakeEngine


def block():
    return dict(id="b0001", bbox=[30, 10, 90, 220], orientation="horizontal",
                translation="明天再來吧。", source_text="明日また来よう。", preserve_original=False)


class ReaderOrientationTests(unittest.TestCase):
    def test_vertical_text_mask_corrects_a_tall_horizontal_misclassification(self):
        probability = np.zeros((240, 120), np.float32)
        probability[25:200, 40:55] = 1
        probability[25:180, 70:85] = 1
        boxes = [block()]
        self.assertEqual(confirm_vertical_text(probability, tall_horizontal_candidates(boxes)), ["b0001"])
        self.assertEqual(boxes[0]["orientation"], "vertical")

    def test_separate_horizontal_rows_retain_horizontal_direction(self):
        probability = np.zeros((240, 120), np.float32)
        for y in (25, 65, 105, 145, 185):
            probability[y:y+10, 38:83] = 1
        boxes = [block()]
        self.assertEqual(confirm_vertical_text(probability, tall_horizontal_candidates(boxes)), [])
        self.assertEqual(boxes[0]["orientation"], "horizontal")

    def test_empty_dense_and_non_japanese_candidates_do_not_force_a_direction(self):
        for value in (0, 1):
            boxes = [block()]
            self.assertEqual(confirm_vertical_text(np.full((240, 120), value, np.float32), boxes), [])
        english = dict(block(), source_text="Meet me tomorrow")
        preserved = dict(block(), preserve_original=True)
        self.assertEqual(tall_horizontal_candidates([english, preserved]), [])

    def test_normal_reader_entry_rechecks_old_cached_directions_without_retranslating(self):
        class Engine(FakeEngine):
            def detect(self, pixels):
                return [SimpleNamespace(xyxy=[30, 10, 90, 220], bubble_xyxy=None,
                    direction="horizontal", font_color=[0, 0, 0], text_class="text_free")]
        class Translator:
            requests = []
            def translate(self, blocks):
                calls["translate"] += 1
                return {row["id"]: "明天再來吧。" for row in blocks}
        class CTD:
            def predict(self, pixels):
                calls["ctd"] += 1
                probability = np.zeros(pixels.shape[:2], np.float32)
                probability[25:200, 40:55] = 1
                probability[25:180, 70:85] = 1
                return probability, {}
        calls = dict(translate=0, ctd=0)
        processor = ReaderProcessor(Engine(), lambda *_: Translator())
        processor.upgrades.ctd = CTD()
        settings = dict(key="", model="test", cleaning="hybrid-lama", layout="contour")
        image = Image.new("RGB", (120, 240), "white")
        first = processor.process(image, "standard", "test", settings, lambda *_: None)
        second = processor.process(image, "standard", "test", settings, lambda *_: None)
        self.assertEqual(first["blocks"][0]["orientation"], "vertical")
        self.assertEqual(second["blocks"][0]["orientation"], "vertical")
        self.assertEqual(first["metrics"]["orientation_corrections"], ["b0001"])
        self.assertTrue(second["metrics"]["translation_cached"])
        self.assertEqual(calls, dict(translate=1, ctd=1))


if __name__ == "__main__":
    unittest.main()
