import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import '../chrome-extension/library-platforms.js';

const platforms=globalThis.ComicLibraryPlatforms;
const bw='bookwalker:00000000-0000-0000-0000-000000000001';
const works=[
  {id:'bw',title:'同名作品',author:'作者',platforms:['bookwalker'],books:[],stats:{pages:3},revision:1},
  {id:'pixiv',title:'同名作品',author:'作者',platforms:['pixiv'],books:[{title:'閱讀器別名'}],stats:{pages:7},revision:2},
  {id:'manual',title:'手動分類 <img>',author:'',platforms:[],books:[],stats:{pages:1},revision:0},
];
test('platform scoping excludes the other platform and allows a manual work to be claimed',()=>{
  assert.deepEqual(works.filter(w=>platforms.allows(w,bw)).map(w=>w.id),['bw','manual']);
  assert.deepEqual(works.filter(w=>platforms.allows(w,'pixiv:work:5424')).map(w=>w.id),['pixiv','manual']);
  assert.equal(platforms.allows({platforms:['bookwalker','pixiv']},bw),false);
  assert.equal(platforms.allows({platforms:['bookwalker','pixiv']},'pixiv:work:5424'),false);
  assert.equal(works.filter(w=>platforms.allows(w,'')).length,3);
});
test('platform names and fallback references stay consistent with older catalogues',()=>{
  assert.equal(platforms.fromRef('title:書名'),'bookwalker');
  assert.equal(platforms.fromRef('pixiv:episode:50313'),'pixiv');
  assert.equal(platforms.fromRef('pixiv:work:0'),'');
  assert.equal(platforms.names(works[1]),'pixivコミック');
  assert.equal(platforms.names(works[2]),'未指定平台');
  assert.deepEqual(platforms.ids({books:[{ref:bw}]}),['bookwalker']);
  const ichicomi={platforms:['ichicomi']};
  assert.equal(platforms.fromRef('ichicomi:work:12200000000000000001'),'ichicomi');
  assert.equal(platforms.names(ichicomi),'一迅プラス');
  assert.equal(platforms.allows(works[0],'ichicomi:work:12200000000000000001'),false);
  assert.equal(platforms.allows(works[1],'ichicomi:work:12200000000000000001'),false);
  assert.equal(platforms.allows(ichicomi,'pixiv:work:5424'),false);
  const kado={platforms:['kadocomi']},ref='kadocomi:work:KC_000001_S';
  assert.equal(platforms.fromRef(ref),'kadocomi');assert.equal(platforms.names(kado),'カドコミ');
  assert.equal(platforms.allows(works[1],ref),false);assert.equal(platforms.allows(kado,'ichicomi:work:12200000000000000001'),false);
});

const source=await readFile(new URL('../web/reader/library.js',import.meta.url),'utf8');
const render=source.slice(source.indexOf('function platformBadges('),source.indexOf('async function refreshList('));
const h=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function show(platform='',query=''){
  const nodes={search:{value:query},'platform-filter':{value:platform},'library-count':{},books:{}};
  new Function('works','work','$','h','ComicLibraryPlatforms',render+';renderBooks();')(works,works[0],id=>nodes[id],h,platforms);
  return nodes;
}
test('management sidebar keeps same-title entries separate and filters counts with their platform',()=>{
  const all=show();assert.match(all.books.innerHTML,/data-work="bw"/);assert.match(all.books.innerHTML,/data-work="pixiv"/);
  assert.match(all.books.innerHTML,/BookWalker/);assert.match(all.books.innerHTML,/pixivコミック/);
  assert.match(all.books.innerHTML,/&lt;img&gt;/);assert.doesNotMatch(all.books.innerHTML,/<img>/);
  const filtered=show('pixiv','閱讀器別名');
  assert.match(filtered.books.innerHTML,/data-work="pixiv"/);assert.doesNotMatch(filtered.books.innerHTML,/data-work="bw"/);
  assert.match(filtered['library-count'].textContent,/1 \/ 3 部作品 · 7 頁/);
  const manual=show('unassigned');assert.match(manual.books.innerHTML,/未指定平台/);assert.match(manual['library-count'].textContent,/1 頁/);
  assert.equal(works.length,3);
});
