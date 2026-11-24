import io
from types import SimpleNamespace
import unittest

import numpy as np
from PIL import Image

from comic_pipeline.reader import ReaderProcessor
from comic_pipeline.reader_frame import FRAME_POLICY, content_bounds
from comic_pipeline.work_memory import WorkMemory
from test_reader_processing import FakeEngine


class FrameEngine(FakeEngine):
    def __init__(self):
        super().__init__()
        self.shapes = []

    def detect(self, pixels):
        self.calls["detect"] += 1
        self.shapes.append(pixels.shape)
        return [
            SimpleNamespace(xyxy=box, bubble_xyxy=bubble, direction="vertical",
                            font_color=[0, 0, 0], text_class="text_bubble")
            for box, bubble in [
                ([20, 30, 70, 180], [5, 5, 95, 235]),
                ([120, 30, 170, 180], [105, 5, 195, 235]),
            ]
        ]

    def recognize(self, pixels, blocks):
        self.calls["ocr"] += 1
        return ["明日会おう。"] * len(blocks)


class FrameTranslator:
    requests = []
    memory_delta = {}

    def set_page_image(self, image):
        self.image_size = image.size

    def set_memory_context(self, context):
        self.context = context

    def translate(self, blocks):
        self.boxes = [list(block["bbox"]) for block in blocks]
        return {block["id"]: "明天見。" for block in blocks}


def identity(width, left):
    return dict(book_ref="ichicomi:episode:12207421984336824152", pages=[
        dict(index=8, bbox=[(left+100)/width, .1, (left+200)/width, .9]),
        dict(index=9, bbox=[left/width, .1, (left+100)/width, .9]),
    ])


def settings(page=None, **extra):
    return dict(key="test-key", model="gemini-3.5-flash-lite", layout="rectangle",
                cleaning="standard", page_identity=page, **extra)


class ReaderFrameTests(unittest.TestCase):
    def setUp(self):
        self.content = Image.new("RGB", (200, 240), "white")
        self.canvas = Image.new("RGB", (400, 300), "#b9c2ce")
        self.canvas.paste(self.content, (100, 30))

    def test_full_pipeline_matches_compact_content_and_restores_canvas_coordinates(self):
        translator = FrameTranslator()
        processor = ReaderProcessor(FrameEngine(), lambda *_: translator)
        options = settings(identity(400, 100))
        result = processor.process(self.canvas, "standard", "gemini", options, lambda *_: None)
        self.assertEqual(processor.engine.shapes, [(240, 200, 3)])
        self.assertEqual(translator.image_size, (200, 240))
        self.assertEqual(translator.boxes, [[120, 30, 170, 180], [20, 30, 70, 180]])
        self.assertEqual(result["blocks"][0]["bbox"], [220, 60, 270, 210])
        self.assertEqual(result["blocks"][0]["bubble_bbox"], [205, 35, 295, 265])
        with Image.open(io.BytesIO(result["image"])) as rendered:
            pixels = np.array(rendered)
        np.testing.assert_array_equal(pixels[:30], np.array(self.canvas)[:30])
        np.testing.assert_array_equal(pixels[:, :100], np.array(self.canvas)[:, :100])
        compact = ReaderProcessor(FrameEngine(), lambda *_: FrameTranslator()).process(
            self.content, "standard", "gemini", settings(), lambda *_: None)
        with Image.open(io.BytesIO(compact["image"])) as expected:
            np.testing.assert_array_equal(pixels[30:270, 100:300], np.array(expected))
        repeated = processor.process(self.canvas, "standard", "gemini", options, lambda *_: None)
        self.assertTrue(repeated["metrics"]["translation_cached"])
        self.assertTrue(repeated["metrics"]["cleaning_cached"])
        self.assertEqual(repeated["blocks"], result["blocks"])
        self.assertEqual(repeated["image"], result["image"])

    def test_memory_cache_survives_canvas_change_and_retains_physical_page_assignment(self):
        memory = WorkMemory(":memory:")
        self.addCleanup(memory.close)
        work = memory.create("測試作品")
        processor = ReaderProcessor(FrameEngine(), lambda *_: FrameTranslator(), memory=memory)
        first = processor.process(self.canvas, "standard", "gemini",
            settings(identity(400, 100), work_id=work["id"]), lambda *_: None)
        commit = first["_memory_commit"]
        self.assertIn(":frame="+FRAME_POLICY, commit["mode"])
        self.assertEqual(commit["image_size"], (200, 240))
        self.assertEqual(commit["blocks"][0]["bbox"], [120, 30, 170, 180])
        self.assertEqual(commit["page_identity"]["pages"][0]["bbox"], [.5, 0, 1, 1])
        self.assertTrue(memory.commit_page(commit))
        records = memory.export(work["id"])["pages"]
        self.assertEqual(len(records), 2)
        assigned = {r["page_key"].split(":")[-1]: r["blocks"][0]["bbox"] for r in records}
        self.assertEqual(assigned, {"8": [120, 30, 170, 180], "9": [20, 30, 70, 180]})
        engine = FrameEngine()
        def unexpected(*_):
            raise AssertionError("Saved canonical translation should be reused")
        restored = ReaderProcessor(engine, unexpected, memory=memory)
        wider = Image.new("RGB", (800, 300), "#b9c2ce")
        wider.paste(self.content, (300, 30))
        second = restored.process(wider, "standard", "gemini",
            settings(identity(800, 300), work_id=work["id"]), lambda *_: None)
        self.assertTrue(second["metrics"]["translation_cached"])
        self.assertEqual(engine.calls["detect"], 0)
        self.assertEqual(second["blocks"][0]["bbox"], [420, 60, 470, 210])
        self.assertEqual(second["metrics"]["width"], 800)

    def test_previous_processing_policy_is_not_reused_for_cropped_reader_frame(self):
        memory = WorkMemory(":memory:")
        self.addCleanup(memory.close)
        work = memory.create("測試作品")
        local = dict(book_ref="ichicomi:episode:12207421984336824152", pages=[
            dict(index=8, bbox=[.5, 0, 1, 1]), dict(index=9, bbox=[0, 0, .5, 1])])
        original = ReaderProcessor(FrameEngine(), lambda *_: FrameTranslator(), memory=memory)
        saved = original.process(self.content, "standard", "gemini",
            settings(local, work_id=work["id"]), lambda *_: None)
        memory.commit_page(saved["_memory_commit"])
        fresh = ReaderProcessor(FrameEngine(), lambda *_: FrameTranslator(), memory=memory)
        result = fresh.process(self.canvas, "standard", "gemini",
            settings(identity(400, 100), work_id=work["id"]), lambda *_: None)
        self.assertFalse(result["metrics"]["translation_cached"])
        self.assertEqual(fresh.engine.calls["detect"], 1)

    def test_missing_reader_bounds_preserves_the_entire_input(self):
        processor = ReaderProcessor(FrameEngine(), lambda *_: FrameTranslator())
        result = processor.process(self.canvas, "standard", "gemini", settings(), lambda *_: None)
        self.assertEqual(processor.engine.shapes, [(300, 400, 3)])
        self.assertFalse(result["metrics"]["processing_frame"]["cropped"])
        self.assertEqual(result["blocks"][0]["bbox"], [120, 30, 170, 180])

    def test_fractional_native_bounds_round_outwards(self):
        page = dict(book_ref="ichicomi:episode:12207421984336824152", pages=[
            dict(index=8, bbox=[.5001967549042203, 0, .7771546388459095, 1]),
            dict(index=9, bbox=[.22323887096253112, 0, .5001967549042203, 1])])
        self.assertEqual(content_bounds(page, (2541, 1000)), (567, 0, 1975, 1000))


if __name__ == "__main__":
    unittest.main()
