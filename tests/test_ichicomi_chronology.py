import unittest
from comic_pipeline.page_identity import validate_identity
from comic_pipeline.reader_chronology import cache_policy
from comic_pipeline.work_memory import WorkMemory, packed
from comic_pipeline.library import WorkLibrary
from test_work_memory import block, delta

SERIES='12200000000000000001'
CHAPTERS=['12200000000000000900','12200000000000000100','12200000000000000500']


def identity(chapter,index=1,available=True):
    return validate_identity(dict(book_ref='ichicomi:episode:'+chapter,pages=[dict(index=index,bbox=[0,0,1,1])],
        chapter_order=dict(work_ref='ichicomi:work:'+SERIES,source='ichicomi-official-list-v1' if available else 'ichicomi-unavailable-v1',
            chapters=CHAPTERS if available else [],**(dict(titles={CHAPTERS[0]:dict(numbering_title='',sub_title='測試第一話')}) if available else {}))))


class IchicomiMemoryTests(unittest.TestCase):
    def setUp(self):
        self.store=WorkMemory(':memory:');self.addCleanup(self.store.close);self.work=self.store.create('測試作品')
        self.selection,self.segment=self.store.selection(self.work['id'])

    def context(self,ident):
        return self.store.context(self.selection,self.segment,'new',[block()],ident)

    def save(self,ident,note):
        text='原文'+note;blocks=[block(text,note)]
        self.assertTrue(self.store.commit_page(dict(selection=self.selection,segment=self.segment,page=note,context=self.context(ident),
            blocks=blocks,delta=delta(text,note),mode='standard',model='gemini-test',page_identity=ident,image_size=(180,240))))

    def test_official_order_and_page_boundaries_prevent_future_chapters_from_entering_context(self):
        self.save(identity(CHAPTERS[2]),'未來事件')
        self.save(identity(CHAPTERS[0]),'早期事件')
        self.save(identity(CHAPTERS[1],8),'本話後頁')
        text=packed(self.context(identity(CHAPTERS[1],3)))
        self.assertIn('早期事件',text);self.assertNotIn('未來事件',text);self.assertNotIn('本話後頁',text)
        self.assertTrue(cache_policy(identity(CHAPTERS[0])).startswith('ichicomi-chapters-v1:'))

    def test_missing_order_never_uses_opaque_id_size_to_invent_cross_chapter_order(self):
        self.save(identity(CHAPTERS[0],1,False),'未知順序前話')
        self.save(identity(CHAPTERS[1],1,False),'同話前頁')
        text=packed(self.context(identity(CHAPTERS[1],2,False)))
        self.assertIn('同話前頁',text);self.assertNotIn('未知順序前話',text)

    def test_chapter_titles_reach_management_without_cross_platform_order_metadata(self):
        self.save(identity(CHAPTERS[0]),'已讀對白')
        row=WorkLibrary(self.store).pages(self.work['id'])['pages'][0]
        self.assertEqual(row['source_page']['chapter_title'],'測試第一話')
        ident=identity(CHAPTERS[0]);ident['chapter_order']['work_ref']='pixiv:work:1'
        with self.assertRaises(ValueError):validate_identity(ident)


if __name__=='__main__':unittest.main()
