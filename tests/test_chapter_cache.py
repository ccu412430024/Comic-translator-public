import base64
from concurrent.futures import ThreadPoolExecutor
import os
import unittest

from comic_pipeline.chapter_cache import ChapterCache,memory_mib


class CacheTests(unittest.TestCase):
    def source(self):
        png='data:image/png;base64,'+base64.b64encode(os.urandom(2000)).decode()
        return dict(image=png,native_source=dict(image=png,pages=[dict(index=0,bbox=[0,0,360,240])]))

    def test_compressed_source_roundtrip_is_exact_and_concurrent_reads_are_independent(self):
        cache=ChapterCache();self.addCleanup(cache.close)
        sources=[self.source() for _ in range(12)]
        for i,payload in enumerate(sources):cache.put_source(i,payload);cache.put_preview(i,b'PNG'+bytes([i]))
        with ThreadPoolExecutor(max_workers=5) as pool:restored=list(pool.map(cache.source,range(12)))
        self.assertEqual(restored,sources);self.assertEqual(cache.preview(11),b'PNG\x0b')
        restored[0]['native_source']['pages'].clear()
        self.assertTrue(cache.source(0)['native_source']['pages'])
        before=cache.status()['memory_bytes']
        for i in range(12):cache.discard('preview',i)
        self.assertEqual(cache.status()['memory_bytes'],before-12*4)
        cache.close();self.assertEqual(cache.status()['memory_bytes'],0)
        with self.assertRaises(ValueError):cache.source(0)

    def test_capacity_error_is_atomic_and_explains_how_to_increase_it(self):
        cache=ChapterCache(limit=10)
        cache.put_preview(1,b'123456')
        with self.assertRaisesRegex(ValueError,'整話記憶體額度'):cache.put_preview(2,b'78901')
        self.assertEqual(cache.status()['memory_bytes'],6)
        cache.discard('preview',1);cache.put_preview(2,b'78901')
        self.assertEqual(cache.preview(2),b'78901')

    def test_memory_choices_are_bounded_and_do_not_accept_boolean_or_unbounded_values(self):
        self.assertEqual(memory_mib(),1024)
        for value in (512,1024,2048,4096):self.assertEqual(memory_mib(value),value)
        for value in (None,True,0,8192,'1024',1024.0):
            with self.assertRaises(ValueError):memory_mib(value)


if __name__=='__main__':unittest.main()
