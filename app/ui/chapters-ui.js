// 含める章・含めない章（2026/12/19）
// ・外した章は学習記録（state.json）の settings.excludedChapters に保存する（ブラウザ内サーバーが data.excludedChapters で知らせる）。
// ・外した章の問題は、本の問題数・章の一覧・％・本棚・トラッカーから外す。毎日の予定と計画変更からは、ブラウザ内サーバーが外す。
// ・ペーパーテスト限定の章と問題には「ペーパー」のラベルを付ける。
// ・解答記録は消さない。章を戻せば、数も元に戻る。
function isPaper(q){return !!q&&q.eligibility==='paper_only'}
function paperBadge(){return '<span class="paper-badge" title="ペーパーテスト限定の問題">ペーパー</span>'}
function excludedSet(){return new Set(data.excludedChapters||[])}
function allBookItems(id=activeBook){return data.questions.filter(q=>q.bookId===id)}
function chapterList(id=activeBook){const info=data.bookInfo?.[id];if(info&&!info.loaded)return info.chapters.map(c=>({name:c.name,items:[],total:c.total,started:c.started,paper:false}))
const all=allBookItems(id),out=[];for(const q of all){let c=out.find(x=>x.name===q.category);if(!c){c={name:q.category,items:[]};out.push(c)}c.items.push(q)}return out.map(c=>({...c,total:c.items.length,paper:c.items.some(isPaper)}))}
function chapterGroup(name){return name.startsWith('計数・')?'計数':name.startsWith('英語・')?'英語':name.startsWith('言語・')?'言語':name.startsWith('構造的把握力')?'構造的把握力':name==='模擬テスト'?'模擬テスト':'非言語'}

// 範囲の判定は保存した章の選び方だけで決める（しおり・復習の操作で勝手に変わらない）
eligible=function(q){return !excludedSet().has(q.category)}
bookQuestions=function(){return allBookItems().filter(eligible)}

// 画面を描く間だけ、本全体の問題一覧を「選んだ章の問題」にする（本棚・トラッカーの総数と％用）
function withScopedQuestions(fn){const ex=excludedSet();if(!ex.size)return fn();const real=data.questions;data.questions=real.filter(q=>!ex.has(q.category));try{return fn()}finally{data.questions=real}}
function scopeSummary(id=activeBook){const chs=chapterList(id),ex=excludedSet(),on=chs.filter(c=>!ex.has(c.name));return {chapters:chs.length,on:on.length,questions:on.reduce((n,c)=>n+c.total,0),off:chs.length-on.length,offQuestions:chs.filter(c=>ex.has(c.name)).reduce((n,c)=>n+c.total,0)}}

const chapterBaseMaterials=materials
materials=function(){const cards=withScopedQuestions(chapterBaseMaterials).split('<article class="book panel">')
// 1冊ごとのカードに、その本の章の選び方を付ける
let html=cards.map((card,i)=>{const m=state.materials[i-1];if(!m)return card;const s=scopeSummary(m.id)
if(s.off)card=card.replace(/(\d+)問を登録 · 見開き対応/,`$1問を登録（${s.chapters}章中${s.off}章・${s.offQuestions}問を外しています） · 見開き対応`)
return card.replace('<div class="book-actions">',()=>quickChapters(m.id)+'<div class="book-actions">')}).join('<article class="book panel">')
for(const m of state.materials)html=html.replace(`<button class="secondary compact" data-edit-book="${esc(m.id)}">編集</button>`,`<button class="secondary compact" data-pick-chapters="${esc(m.id)}">章を選ぶ</button><button class="secondary compact" data-edit-book="${esc(m.id)}">編集</button>`)
return html}

const chapterBaseTracker=tracker
tracker=function(){let html=withScopedQuestions(chapterBaseTracker);const s=scopeSummary();if(s.off)html=html.replace('<h2>本ごとの着手率</h2>',`<h2>本ごとの着手率</h2><p class="muted">選んでいる章：${s.chapters}章中${s.on}章（${s.questions}問）。外した${s.off}章（${s.offQuestions}問）は数えていません。</p>`);return html}

const chapterBaseCaption=chapterCaption
chapterCaption=function(cat){const html=chapterBaseCaption(cat);return chapterList().some(c=>c.name===cat&&c.paper)?html.replace(esc(cat),esc(cat)+' '+paperBadge()):html}

const chapterBaseListButton=questionListButton
questionListButton=function(q,plan=false){const html=chapterBaseListButton(q,plan);return isPaper(q)?html.replace(`${esc(q.id)} <span>`,`${esc(q.id)} ${paperBadge()} <span>`):html}

const chapterBaseStudy=study
study=function(){let html=chapterBaseStudy();const s=scopeSummary(),ex=excludedSet()
const summary=`<div class="scope-summary"><span>選んでいる章：<strong>${s.chapters}章中${s.on}章（${s.questions}問）</strong>${s.off?`<small class="muted">（外している章 ${s.off}章・${s.offQuestions}問）</small>`:''}</span><button type="button" class="secondary compact" data-pick-chapters="${esc(activeBook)}">章を選ぶ</button></div>`
html=html.replace(/<label class="paper-toggle">[\s\S]*?<\/label>/,summary)
if(practiceMode==='chapters'&&s.off){const off=chapterList().filter(c=>ex.has(c.name));const block=`<div class="chapters-excluded"><p class="muted">外している章（問題数・％・毎日の予定に入りません。解いた記録は残ります）</p><div class="chapter-grid">${off.map(c=>`<span class="chapter-card is-excluded"><strong>${esc(c.name)}${c.paper?' '+paperBadge():''}</strong><small>${c.total}問・除外中</small></span>`).join('')}</div></div>`;const grid=html.indexOf('class="chapter-grid"'),at=grid<0?-1:html.indexOf('</section>',grid);if(at>0)html=html.slice(0,at)+block+html.slice(at)}
return html}

// ---- 章を選ぶ画面（重ねて表示する。保存を押すまで確定しない） ----
function openChapterPicker(bookId=activeBook){
 closeChapterPicker();const chs=chapterList(bookId),picked=new Set(chs.filter(c=>!excludedSet().has(c.name)).map(c=>c.name)),last=latestAttempts()
 const wrap=document.createElement('div');wrap.id='chapter-picker';wrap.setAttribute('role','dialog');wrap.setAttribute('aria-modal','true');wrap.setAttribute('aria-label','章を選ぶ')
 const groups=['計数','非言語','言語','英語','構造的把握力','模擬テスト'].map(g=>({g,chs:chs.filter(c=>chapterGroup(c.name)===g)})).filter(x=>x.chs.length)
 const row=c=>{const started=c.started??c.items.filter(q=>last.has(q.id)).length;return `<label class="picker-row"><input type="checkbox" data-pick="${esc(c.name)}" ${picked.has(c.name)?'checked':''}><span class="picker-name">${esc(c.name)}${c.paper?' '+paperBadge():''}</span><span class="picker-count">${c.total}問<small>着手${started}</small></span></label>`}
 wrap.innerHTML=`<div class="picker-card"><div class="picker-head"><h2>章を選ぶ</h2><button type="button" class="secondary compact" data-picker-close aria-label="閉じる">閉じる</button></div><p class="muted">チェックした章だけで、問題数・％・毎日の予定を計算します。外した章の解いた記録は消えません。</p><div class="picker-tools"><button type="button" class="secondary compact" data-pick-all>すべて選択</button><button type="button" class="secondary compact" data-pick-none>すべて外す</button><button type="button" class="secondary compact" data-pick-nopaper ${chs.some(c=>c.paper)?'':'disabled'}>ペーパーテスト限定の章を外す</button></div><div class="picker-list">${groups.map(x=>`<section><h3>${x.g}<small>${x.chs.length}章</small></h3>${x.chs.map(row).join('')}</section>`).join('')}</div><div class="picker-foot"><span id="picker-total"></span><button type="button" class="primary" data-picker-save>保存</button></div></div>`
 document.body.appendChild(wrap)
 const boxes=[...wrap.querySelectorAll('[data-pick]')],total=wrap.querySelector('#picker-total'),save=wrap.querySelector('[data-picker-save]')
 const refresh=()=>{const on=chs.filter(c=>boxes.find(b=>b.dataset.pick===c.name).checked);total.innerHTML=on.length?`選んだ章：<strong>${on.length}章・${on.reduce((n,c)=>n+c.total,0)}問</strong>`:'<span class="red-text">少なくとも1つの章を選んでください</span>';save.disabled=!on.length}
 boxes.forEach(b=>b.onchange=refresh)
 wrap.querySelector('[data-pick-all]').onclick=()=>{boxes.forEach(b=>b.checked=true);refresh()}
 wrap.querySelector('[data-pick-none]').onclick=()=>{boxes.forEach(b=>b.checked=false);refresh()}
 wrap.querySelector('[data-pick-nopaper]').onclick=()=>{boxes.forEach(b=>{if(chs.find(c=>c.name===b.dataset.pick)?.paper)b.checked=false});refresh()}
 wrap.querySelector('[data-picker-close]').onclick=closeChapterPicker
 wrap.addEventListener('click',e=>{if(e.target===wrap)closeChapterPicker()})
 save.onclick=async()=>{save.disabled=true;try{await api('settings',{bookId,excludedChapters:boxes.filter(b=>!b.checked).map(b=>b.dataset.pick)});closeChapterPicker();question=null;grade=null;render();const s=scopeSummary(bookId);toast(`章の選び方を保存しました（${s.on}章・${s.questions}問）。`)}catch(e){toast(e.message);save.disabled=false}}
 refresh();boxes[0]?.focus()}
function closeChapterPicker(){document.getElementById('chapter-picker')?.remove()}
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeChapterPicker()})

// ---- 本棚のカード上の簡易切り替え：章をタップで含める／外す。少し待ってからまとめて保存する ----
let quickOpen=new Set(),quickDraft=null,quickTimer=null // quickDraft：{ bookId, ex:外す章 }
function quickExcluded(bookId){if(quickDraft?.bookId===bookId)return quickDraft.ex;const all=excludedSet();return new Set(chapterList(bookId).map(c=>c.name).filter(n=>all.has(n)))}
function quickChapters(bookId){const chs=chapterList(bookId);if(!chs.length)return ''
const ex=quickExcluded(bookId),drafting=quickDraft?.bookId===bookId,on=chs.filter(c=>!ex.has(c.name)),q=on.reduce((n,c)=>n+c.total,0)
return `<details class="quick-chapters" data-quick-book="${esc(bookId)}" ${quickOpen.has(bookId)?'open':''}><summary>含める章 <strong>${on.length} / ${chs.length}章</strong>（${q}問）<span class="muted">タップで切り替え</span></summary><div class="quick-chips">${chs.map(c=>`<button type="button" class="quick-chip ${ex.has(c.name)?'is-off':'is-on'}" data-quick-chapter="${esc(c.name)}" data-book="${esc(bookId)}" aria-pressed="${!ex.has(c.name)}">${ex.has(c.name)?'－':'✓'} ${esc(c.name)}${c.paper?' '+paperBadge():''}</button>`).join('')}</div><p class="muted quick-status" id="quick-status">${drafting?'保存中…':'外した章は、問題数・％・毎日の予定に入りません（記録は残ります）。'}</p></details>`}
function quickSave(){clearTimeout(quickTimer);quickTimer=setTimeout(async()=>{const draft=quickDraft;if(!draft)return;try{await api('settings',{bookId:draft.bookId,excludedChapters:[...draft.ex]});quickDraft=null;question=null;grade=null;render()}catch(e){quickDraft=null;toast(e.message);render()}},700)}

const chapterBaseBind=bind
bind=function(){chapterBaseBind();document.querySelectorAll('[data-pick-chapters]').forEach(b=>b.onclick=()=>{activeBook=b.dataset.pickChapters||activeBook;openChapterPicker(activeBook)})
document.querySelectorAll('.quick-chapters').forEach(box=>box.addEventListener('toggle',()=>{quickOpen[box.open?'add':'delete'](box.dataset.quickBook)}))
document.querySelectorAll('[data-quick-chapter]').forEach(b=>b.onclick=()=>{const name=b.dataset.quickChapter,id=b.dataset.book;if(quickDraft&&quickDraft.bookId!==id){toast('前の本の変更を保存しています。少し待ってから押してください。');return}
const draft=new Set(quickExcluded(id)),total=chapterList(id).length
if(draft.has(name))draft.delete(name);else{if(draft.size>=total-1){toast('少なくとも1つの章を含めてください。');return}draft.add(name)}
quickDraft={bookId:id,ex:draft};quickOpen.add(id);render();quickSave()})}
