// 本棚（ホーム）→ 本のページ の流れ（2026/12/19）
// ・アプリを開くと本棚。本を選ぶと、その本の「カレンダー・問題を練習・トラッカー」。いつでも「← 本棚」で戻れる。
// ・「記録と連携」はアプリ全体の設定として、本棚の「⚙ 設定」に置く。
// ・本のページでは、その本の問題・予定・記録だけを表示する（予定は問題の本で分ける）。保存しているデータの形は変えない。
// ・アドレス：#home ／ #settings ／ #book/<本のID>/<calendar|study|tracker>
const BOOK_PAGES=['calendar','study','tracker','changes']
const HOME_PAGES=['materials','settings']
headings.settings=['設定','記録の保存・Excelとの連携など、アプリ全体の設定です。']

let shelfIndex=null,shelfIndexSrc=null
function shelfQuestion(id){if(shelfIndexSrc!==data.questions){shelfIndex=new Map(data.questions.map(q=>[q.id,q]));shelfIndexSrc=data.questions}return shelfIndex.get(id)}
function bookOfPlan(p){return shelfQuestion(p.questionId)?.bookId||'book-spi3'}
function shelfBook(id=activeBook){return state.materials.find(m=>m.id===id)}
function shortDate(d){return d?`${Number(d.slice(5,7))}月${Number(d.slice(8,10))}日`:''}

// 予定を、今開いている本の分だけにする（サーバーからは全部の本の予定が届く）
function scopeSchedule(){if(!data)return;if(!state._spiPlan)state._spiPlan=state.plan;state.plan=isExtra()?data.bookPlans?.[activeBook]||[]:state._spiPlan;if(!data._allSchedule)data._allSchedule=data.schedule||[];data.schedule=data._allSchedule.filter(p=>bookOfPlan(p)===activeBook)}
// 追加した本（SPI以外）は、開いたときに問題を読み込む。本棚の数は、サーバーが数えた bookInfo を使う
function isExtra(id=activeBook){return !!data?.bookInfo?.[id]}
function bookFacts(id){const f=bookPlanFacts(id),d=data.bookDates?.[id];return d?{...f,first:d.start||f.first,last:d.deadline||f.last}:f}
function bookPlanFacts(id){const info=data.bookInfo?.[id];if(info)return {first:info.first,last:info.last,today:info.today,todayLeft:info.todayLeft,questions:info.questionCount};const rows=(data._allSchedule||data.schedule||[]).filter(p=>bookOfPlan(p)===id),days=rows.map(p=>p.day).sort(),done=donePlans(),todays=rows.filter(p=>p.day===today);return {first:days[0]||'',last:days.at(-1)||'',today:todays.length,todayLeft:todays.filter(p=>!done.has(p.id)).length,questions:data.questions.filter(q=>q.bookId===id).length}}

function canonicalHash(){return HOME_PAGES.includes(page)?(page==='settings'?'#settings':'#home'):`#book/${encodeURIComponent(activeBook)}/${page}`}
function readHash(){const h=decodeURIComponent(location.hash.slice(1));if(!h||h==='home'||h==='materials'){page='materials';return true}if(h==='settings'){page='settings';return true}const m=h.match(/^book\/([^/]+)\/(\w+)$/);if(m){activeBook=m[1];page=BOOK_PAGES.includes(m[2])?m[2]:'calendar';return true}if(BOOK_PAGES.includes(h)){page=h;return true}page='materials';return true}
readHash()

// 本ごとに、見ている日と月を覚えておく（別の本へ移っても混ざらない）
let dayBook='book-spi3',bookLoading='',bookError='';const bookDays={}
function firstDay(){const days=state.plan.map(p=>p.day);return days.includes(today)?today:days.find(d=>d>today)||days.at(-1)||today}
function switchDays(){if(dayBook===activeBook)return;bookDays[dayBook]={selected,month};const old=bookDays[activeBook];if(old){selected=old.selected;month=old.month}else{selected=firstDay();month=selected.slice(0,7)}dayBook=activeBook}
async function loadBook(id){if(bookLoading===id)return;bookLoading=id;bookError='';try{await api('book/'+encodeURIComponent(id))}catch(e){bookError=e.message}finally{bookLoading=''}render()}
function bookLoadingView(){return bookError?`<section class="panel empty"><h2>本を読み込めませんでした</h2><p>${esc(bookError)}</p><button class="primary" data-load-book>もう一度読み込む</button> <button class="secondary" data-page="materials">← 本棚へ</button></section>`:'<section class="panel empty"><h2>本を読み込んでいます…</h2><p class="muted">最初の1回だけ、少し時間がかかります。</p></section>'}

function openBookPage(id,p='calendar'){bookError='';activeBook=id;practiceMode='menu';category='';question=null;grade=null;go(p)}
go=function(p){page=p;const h=canonicalHash();if(location.hash!==h)location.hash=h;render()}
window.addEventListener('hashchange',()=>{if(!/^#(home|settings|book\/)/.test(location.hash)||location.hash===canonicalHash())return;readHash();question=null;grade=null;render()})

// 左のメニュー：本棚では「本棚・設定」、本のページでは「← 本棚」とその本のタブ
function shelfNav(){const nav=document.querySelector('aside nav'),bottom=document.querySelector('.aside-bottom');if(!nav)return
const inBook=!HOME_PAGES.includes(page),b=shelfBook()
nav.innerHTML=inBook?`<button data-page="materials" class="nav-back">← 本棚</button><div class="nav-book" title="${esc(b?.title||'')}">${esc(b?.title||'本')}</div><button data-page="calendar">▦ カレンダー</button><button data-page="study">✎ 問題を練習</button><button data-page="tracker">◷ トラッカー</button>`:`<button data-page="materials">▤ 本棚</button><button data-page="settings">⚙ 設定</button>`
if(bottom){if(inBook){const f=bookFacts(activeBook);bottom.innerHTML=`<strong>${esc(b?.title||'')}</strong>${f.first?`<p>${shortDate(f.first)} → ${shortDate(f.last)}</p><span class="pill">今日の予定 ${f.today}問${f.today?`（残り${f.todayLeft}問）`:''}</span>`:'<p>学習計画はまだありません</p>'}`}else bottom.innerHTML=`<strong>少しずつ、理解を積み重ねる。</strong><p>${state.materials.length}冊の本</p>`}
const brand=document.querySelector('aside .brand');if(brand){brand.setAttribute('href','#home');brand.onclick=e=>{e.preventDefault();go('materials')}}}

// 本のページでは、解答記録もその本の分だけにする（本棚では全部の本の記録を使う）
const shelfBaseAllAttempts=allAttempts
allAttempts=function(){const all=shelfBaseAllAttempts();if(HOME_PAGES.includes(page))return all;return all.filter(a=>(shelfQuestion(a.questionId)?.bookId||'book-spi3')===activeBook)}
// 本のページのトラッカーは、その本だけを表示する
const shelfBaseTracker=tracker
tracker=function(){const real=state.materials;state.materials=real.filter(m=>m.id===activeBook);try{return shelfBaseTracker()}finally{state.materials=real}}
// 問題がまだ無い本の「問題を練習」
const shelfBaseStudy=study
study=function(){const b=shelfBook();if(b&&!data.questions.some(q=>q.bookId===activeBook))return `<section class="panel empty"><h2>${esc(b.title)}</h2><p>この本には、まだ問題が登録されていません。問題を取り込むと、ここから練習できるようになります。</p><button class="secondary" data-page="materials">← 本棚へ</button></section>`;return shelfBaseStudy()}

const shelfBaseRender=render
render=function(){if(!HOME_PAGES.includes(page)&&!shelfBook())page='materials'
scopeSchedule()
if(!HOME_PAGES.includes(page)&&isExtra()&&!data.bookInfo[activeBook].loaded){shelfNav();$('#title').textContent=shelfBook().title;$('#subtitle').textContent='';$('#view').innerHTML=bookLoadingView();$('[data-load-book]')?.addEventListener('click',()=>loadBook(activeBook));document.querySelectorAll('#view [data-page],nav [data-page]').forEach(b=>b.onclick=()=>go(b.dataset.page));const h=canonicalHash();if(location.hash!==h)history.replaceState(null,'',h);if(!bookError)loadBook(activeBook);return}
if(!HOME_PAGES.includes(page))switchDays()
const f=bookFacts(activeBook),b=shelfBook()
headings.calendar=['今日の問題を、確認する。',b?`${b.title}の学習計画${f.last?`（${shortDate(f.first)}〜${shortDate(f.last)}）`:''}です。`:'']
shelfNav();shelfBaseRender()
const h=canonicalHash();if(location.hash!==h)history.replaceState(null,'',h)}

// 本棚ページの画面は ui/shelf-page-ui.js（2026/12/25）
const shelfBaseBind=bind
bind=function(){shelfBaseBind()
document.querySelectorAll('[data-open-book]').forEach(el=>{const open=e=>{e.preventDefault();openBookPage(el.dataset.openBook,'calendar')};el.onclick=open;el.onkeydown=e=>{if(e.key==='Enter'||e.key===' ')open(e)}})
document.querySelectorAll('[data-start-book]').forEach(b=>b.onclick=()=>openBookPage(b.dataset.startBook,'calendar'))
// 本のページの「本棚へ」ボタンも本棚（ホーム）へ
document.querySelectorAll('[data-page]').forEach(b=>{if(!b.onclick)b.onclick=()=>go(b.dataset.page)})}
