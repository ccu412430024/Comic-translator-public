import io
import unittest

import numpy as np
from PIL import Image

from comic_pipeline.reader import ReaderService, png_bytes
from comic_pipeline.reader_overlay import make_overlay
from test_reader import FakeProcessor, payload, finished


class ReaderOverlayTests(unittest.TestCase):
    def test_sparse_overlay_reconstructs_full_result_without_covering_unchanged_artwork(self):
        rng=np.random.default_rng(41)
        original=Image.fromarray(rng.integers(0,256,(80,100,3),dtype=np.uint8))
        rendered=np.array(original)
        rendered[20:45,30:60]=[250,240,230]
        flat=Image.fromarray(rendered)
        encoded,metrics=make_overlay(original,png_bytes(flat))
        overlay=Image.open(io.BytesIO(encoded))
        rgba=np.array(overlay)
        changed=np.any(rendered!=np.asarray(original),axis=2)
        self.assertEqual(overlay.mode,"RGBA")
        np.testing.assert_array_equal(rgba[:,:,3]>0,changed)
        self.assertTrue(np.all(rgba[~changed]==0))
        combined=Image.alpha_composite(original.convert("RGBA"),overlay).convert("RGB")
        np.testing.assert_array_equal(np.asarray(combined),rendered)
        self.assertEqual(metrics["changed_pixels"],int(changed.sum()))

    def test_unchanged_page_is_fully_transparent_and_wrong_geometry_is_rejected(self):
        original=Image.new("RGB",(100,80),"white")
        data,metrics=make_overlay(original,png_bytes(original))
        self.assertIsNone(Image.open(io.BytesIO(data)).getbbox())
        self.assertEqual(metrics["changed_pixels"],0)
        with self.assertRaises(ValueError):make_overlay(original,png_bytes(Image.new("RGB",(50,80))))

    def test_service_keeps_flat_preview_and_cached_transparent_overlay_separately(self):
        class Processor(FakeProcessor):
            def process(self,image,*args):
                result=image.copy();result.putpixel((5,6),(0,0,0))
                return dict(image=png_bytes(result),metrics={})
        processor=Processor();service=ReaderService(processor)
        self.addCleanup(service.close)
        request=payload();job=finished(service,service.submit(request)["id"])
        self.assertEqual(job["state"],"done")
        self.assertTrue(job["overlay_url"].endswith("/overlay"))
        flat=Image.open(io.BytesIO(service.result_image(job["id"])))
        sparse=Image.open(io.BytesIO(service.result_image(job["id"],overlay=True)))
        self.assertEqual(flat.mode,"RGB")
        self.assertEqual(sparse.mode,"RGBA")
        self.assertEqual(sparse.getpixel((5,6)),(0,0,0,255))
        self.assertEqual(sparse.getpixel((0,0)),(0,0,0,0))
        self.assertEqual(service.submit(request)["id"],job["id"])
        runtime=service.library_runtime()["jobs"][0]
        self.assertEqual(runtime["image_bytes"],len(service.result_image(job["id"]))+len(service.result_image(job["id"],overlay=True)))


if __name__=="__main__":unittest.main()
