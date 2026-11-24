import unittest
from comic_pipeline.page_identity import validate_identity, source_page
from comic_pipeline.reader_chronology import cache_policy
from comic_pipeline.reader_platforms import platform_id, catalogue_ref, reader_ref
from comic_pipeline.work_memory import WorkMemory, packed
from comic_pipeline.library import WorkLibrary
from comic_pipeline.story_outline import snapshot
from test_work_memory import block, delta

WORK='KC_000001_S'
def code(n):return f'KC_{n:016d}_E'
ORDER=[code(900),code(100),code(500)]
RANKS=dict(zip(ORDER,[1,5,20]))
def identity(chapter,index=1,ranks=None,available=True):
    ranks=RANKS if ranks is None else ranks
    order=dict(work_ref='kadocomi:work:'+WORK,source='kadocomi-official-list-v1' if available else 'kadocomi-unavailable-v1',
        chapters=sorted(ranks,key=ranks.get) if available else [])
    if available:order.update(ordinals=ranks,titles={chapter:dict(numbering_title='第5話',sub_title='測試章節')})
    return validate_identity(dict(book_ref='kadocomi:episode:'+chapter,pages=[dict(index=index,bbox=[0,0,1,1])],chapter_order=order))

class KadoMemoryTests(unittest.TestCase):
    def setUp(self):
        self.store=WorkMemory(':memory:');self.addCleanup(self.store.close)
        self.work=self.store.create('測試作品');self.selection,self.segment=self.store.selection(self.work['id'])
    def context(self,ident):return self.store.context(self.selection,self.segment,'new',[block()],ident)
    def save(self,ident,note):
        text='原文'+note
        self.assertTrue(self.store.commit_page(dict(selection=self.selection,segment=self.segment,page=note,context=self.context(ident),
            blocks=[block(text,note)],delta=delta(text,note),mode='standard',model='gemini-test',page_identity=ident,image_size=(180,240))))
    def test_official_opaque_codes_exclude_future_chapters_and_later_pages(self):
        self.save(identity(ORDER[2]),'未來事件');self.save(identity(ORDER[0]),'早期事件');self.save(identity(ORDER[1],8),'本話後頁')
        text=packed(self.context(identity(ORDER[1],3)))
        self.assertIn('早期事件',text);self.assertNotIn('未來事件',text);self.assertNotIn('本話後頁',text)
        self.assertTrue(cache_policy(identity(ORDER[1])).startswith('kadocomi-chapters-v1:'))
    def test_partial_official_lists_extend_without_discarding_previously_learned_ordinals(self):
        self.save(identity(ORDER[0],ranks={ORDER[0]:1}),'官方前話')
        text=packed(self.context(identity(ORDER[1],ranks={ORDER[1]:5})))
        self.assertIn('官方前話',text)
        self.assertEqual([r[0] for r in self.store.db.execute('SELECT ordinal FROM reader_chapters ORDER BY ordinal')],[1,5])
    def test_missing_order_uses_only_same_chapter_pages(self):
        self.save(identity(ORDER[0],available=False),'未知順序他話');self.save(identity(ORDER[1],available=False),'同話前頁')
        text=packed(self.context(identity(ORDER[1],2,available=False)))
        self.assertIn('同話前頁',text);self.assertNotIn('未知順序他話',text)
    def test_changed_official_ordinal_does_not_order_an_unlisted_old_chapter_by_its_code(self):
        self.save(identity(ORDER[0],ranks={ORDER[0]:1}),'舊序號事件')
        text=packed(self.context(identity(ORDER[2],ranks={ORDER[1]:1,ORDER[2]:20})))
        self.assertNotIn('舊序號事件',text)
        rank=self.store.db.execute('SELECT ordinal FROM reader_chapters WHERE chapter_ref=?',('kadocomi:episode:'+ORDER[0],)).fetchone()[0]
        self.assertIsNone(rank)
    def test_outline_and_management_preserve_codes_and_titles_without_integer_conversion(self):
        self.save(identity(ORDER[1]),'已讀內容')
        row=WorkLibrary(self.store).pages(self.work['id'])['pages'][0]
        self.assertIn('測試章節',row['source_page']['chapter_title'])
        result=snapshot(self.store,self.work['id'],{})
        page=result['batches'][0][0]
        self.assertEqual(page['reader_position']['chapter_id'],ORDER[1])
        self.assertEqual(page['reader_position']['chapter_index'],5)
        self.assertEqual(source_page(page['page_key'])['book_ref'],'kadocomi:episode:'+ORDER[1])
    def test_platform_catalogues_remain_separate_even_with_identical_titles(self):
        library=WorkLibrary(self.store)
        a=library.register(dict(ref='kadocomi:work:'+WORK,title='同名作品'))
        b=library.register(dict(ref='pixiv:work:12345',title='同名作品'))
        self.assertNotEqual(a['catalogue_id'],b['catalogue_id'])
        self.assertEqual(library.detail(a['catalogue_id'])['platforms'],['kadocomi'])
        self.assertTrue(reader_ref('kadocomi:episode:'+ORDER[1]));self.assertTrue(catalogue_ref('kadocomi:work:'+WORK))
        self.assertEqual(platform_id('kadocomi:work:'+WORK),'kadocomi')
    def test_invalid_order_cannot_cross_platform_or_invent_an_ordinal(self):
        ident=identity(ORDER[1]);ident['chapter_order']['work_ref']='pixiv:work:12345'
        with self.assertRaises(ValueError):validate_identity(ident)
        for ranks in [{ORDER[1]:True},{ORDER[1]:-1},{ORDER[0]:5,ORDER[1]:5}]:
            with self.assertRaises(ValueError):identity(ORDER[1],ranks=ranks)

if __name__=='__main__':unittest.main()
