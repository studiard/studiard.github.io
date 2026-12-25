// 本が棚に並ぶ本棚ページ（2026/12/25）
// ・上：前回選んだ本の今日の問題へ進む細い1行。その下に棚。右：学習チャレンジと次の期限。
// ・本を押すと、詳細カードがポップアップで開く（今までの本棚カードのボタンは、すべてこの中）。
// ・表示だけのファイル。数はブラウザ内サーバーが数えたもの（bookInfo・bookDates）と、今までと同じ集計を使う。計画や記録は変えない。
// ・選んだ本は、この端末だけに覚える（localStorage）。
const IDLE_DAYS=3,SHELF_KEY='studiard-shelf-book'
let shelfTab='all',beginning='',popupBook='',popupFresh=false
headings.materials=['わたしの本棚','本を押すと、進み具合とメニューが開きます。']

function pickedBook(){let id='';try{id=localStorage.getItem(SHELF_KEY)||''}catch{}return shelfBook(id)||state.materials[0]}
function pickBook(id){try{localStorage.setItem(SHELF_KEY,id)}catch{}}
function slashDate(d){return d?`${Number(d.slice(5,7))}/${Number(d.slice(8,10))}`:''}
// 0問なら0%、全問なら100%。途中の本が四捨五入で0%や100%に見えないようにする
function wholePercent(n,total){if(!total||!n)return 0;return n>=total?100:Math.min(99,Math.max(1,Math.round(100*n/total)))}

// 1冊ぶんの表示用の数字
function shelfInfo(m){const info=data.bookInfo?.[m.id],d=bookDates(m.id)
const s=info?info.stats:withScopedQuestions(()=>progressStats(data.questions.filter(q=>q.bookId===m.id)))
const done=s.total>0&&s.green===s.total // 「時間はかかったが解けた」も解けたに数える
const status=!s.total?'empty':done?'done':d?.start||s.started?'now':'next'
const idle=status==='now'&&d?.start&&d.idleDays>=IDLE_DAYS?d.idleDays:0
return {m,s,d,facts:bookFacts(m.id),status,idle,label:{empty:'問題が未登録',done:'完了',now:'学習中',next:'まだ始めていません'}[status],marks:info?info.bookmarks:bmOrder().filter(x=>bmQ(x).bookId===m.id).length}}
function daysAway(day){return daysTo(day)-1}
function leftText(d){if(!d?.deadline)return 'なし';const n=daysAway(d.deadline);return n>0?`あと${n}日`:n===0?'今日まで':d.remaining?`${-n}日過ぎ`:'終了'}
const clockIcon=n=>`<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`
function coverImage(m,alt=''){return m.cover?`<img src="${esc(m.cover)}" alt="${esc(alt)}">`:`<b>${esc(m.title)}</b>`}

function startButton({m,s}){const id=esc(m.id);return !s.total?'':notStarted(m.id)?`<button type="button" class="primary" data-date-begin="${id}">この本を始める →</button>`:`<button type="button" class="primary" data-shelf-today="${id}">今日の問題を始める →</button>`}
// 棚の上の細い1行：前回選んだ本の今日の問題へ、すぐ進む
function quickLine(x){return `<div class="shelf-quick"><strong title="${esc(x.m.title)}">${esc(x.m.title)}</strong>${x.s.total?`<span>今日${x.facts.today}問</span>`:''}${startButton(x)}</div>`}
// 本を押したときのポップアップ（Mac・iPadは中央、iPhoneは下から）
function popup(x){return `<div class="shelf-popup ${popupFresh?'is-fresh':''}" data-shelf-popup><div class="shelf-popup-card" role="dialog" aria-modal="true" aria-labelledby="shelf-detail-title"><div class="shelf-popup-bar"><button type="button" data-shelf-close aria-label="閉じる">×</button></div><div class="shelf-popup-scroll">${detailCard(x)}</div></div></div>`}

function detailCard(x){const {m,s,d,facts,status,idle}=x,id=esc(m.id)
const dates=[d?.start?`開始 ${shortDate(d.start)}`:'',d?.deadline?`期限 ${shortDate(d.deadline)}`:''].filter(Boolean).join(' · ')
const main=startButton(x)
return `<section class="shelf-detail" aria-labelledby="shelf-detail-title"><div class="shelf-cover is-large">${coverImage(m,m.title+'の表紙')}</div><div class="shelf-detail-body">
${idle?`<p class="shelf-idle-note">${clockIcon(18)}<span><strong>${idle}日 触っていません。</strong>計画はそのままです。今日の問題から再開できます。</span></p>`:''}
<div class="shelf-status"><span class="shelf-badge is-${status}">${x.label}</span><span>${dates}</span>${d?.expired?'<span class="red-text">期限を過ぎています</span>':''}</div>
<h2 id="shelf-detail-title">${esc(m.title)}</h2>
${s.total?`<div><div class="shelf-count"><span>着手 <strong>${s.started}</strong> / ${s.total}問</span><strong>${s.percent.toFixed(1)}%</strong></div>${progressBar(s)}${progressLegend(s)}</div>
<div class="shelf-numbers"><div class="is-today"><small>今日の予定</small><strong>${facts.today}問</strong>${facts.today?`<small>残り${facts.todayLeft}問</small>`:''}</div><div class="is-left"><small>期限まで</small><strong>${leftText(d)}</strong></div><div class="is-marks"><small>しおり</small><strong>${x.marks}問</strong></div></div>`:'<p class="muted">問題が未登録です（表紙とタイトルだけ登録されています）。</p>'}
<div class="shelf-main-actions">${main}<button type="button" class="secondary" data-shelf-open="${id}">本を開く</button></div>
${s.total?quickChapters(m.id):''}
<div class="shelf-tools">${d?`<button type="button" class="secondary compact" data-dates="${id}">期限を変える</button>`:''}${s.total?`<button type="button" class="secondary compact" data-pick-chapters="${id}">章を選ぶ</button><button type="button" class="secondary compact" data-bm-open="${id}">🔖 しおり一覧を見る（${x.marks}問）</button>`:''}${m.pdf?`<a class="secondary compact" href="${esc(m.pdf)}" target="_blank" rel="noopener">PDFを見る</a>`:''}<button type="button" class="secondary compact" data-edit-book="${id}">編集</button></div>
</div></section>`}

// 棚の下には、しばらく触っていない本の印だけを出す（書名と期限は、表紙・ポップアップ・「次の期限」で分かる）
function shelfRow(list,picked,add){return `<div class="shelf-scroll"><div class="shelf-case"><div class="shelf-books">${list.map(x=>{const on=x.m.id===picked,pc=wholePercent(x.s.started,x.s.total);return `<button type="button" class="shelf-book ${on?'is-picked':''}" data-shelf-pick="${esc(x.m.id)}" aria-haspopup="dialog" aria-label="${esc(x.m.title)}の詳細を開く（着手${pc}%${on?'・選択中':''}）"><span class="shelf-cover">${coverImage(x.m)}</span><span class="shelf-ribbon ${pc?'':'is-zero'}" aria-hidden="true">${pc}%</span></button>`}).join('')}${add?`<button type="button" class="shelf-add" data-add-book><span aria-hidden="true">＋</span>本を追加</button>`:''}</div><div class="shelf-board" aria-hidden="true"></div>${list.some(x=>x.idle)?`<div class="shelf-captions">${list.map(x=>`<div>${x.idle?`<span class="shelf-idle">${clockIcon(12)}${x.idle}日 触っていません</span>`:''}</div>`).join('')}</div>`:''}</div></div>`}

const SHELF_TABS=[['all','すべて',()=>true],['now','学習中',x=>x.status==='now'],['idle','しばらく触っていない',x=>x.idle>0],['next','これから',x=>x.status==='next'||x.status==='empty'],['done','完了',x=>x.status==='done']]
function shelfSection(all,picked){const show=all.filter(SHELF_TABS.find(t=>t[0]===shelfTab)[2]),done=all.filter(x=>x.status==='done')
return `<section class="shelf-section" aria-labelledby="shelf-title"><div class="shelf-head"><h2 id="shelf-title">本棚</h2><div class="shelf-tabs" role="group" aria-label="棚の絞り込み">${SHELF_TABS.map(([k,name,test])=>`<button type="button" class="${k==='idle'?'is-idle':''}" data-shelf-tab="${k}" aria-pressed="${k===shelfTab}">${name} ${all.filter(test).length}</button>`).join('')}</div></div>
<div class="shelf-wall" data-shelf-wall>${show.length?'':'<p class="muted">この棚に入る本は、今はありません。</p>'}${show.length||shelfTab==='all'?shelfRow(show,picked,true):''}</div>
<div class="shelf-wall is-done"><div class="shelf-head"><h3>完了した本</h3><span class="muted">全問「解けた」になると、ここに並びます</span></div>${done.length?shelfRow(done,picked,false):'<div class="shelf-board" aria-hidden="true"></div>'}</div></section>`}

function challengePanel(all){const books=all.filter(x=>x.s.total),total=books.reduce((n,x)=>n+x.s.total,0),started=books.reduce((n,x)=>n+x.s.started,0),done=books.filter(x=>x.status==='done').length,last=books.map(x=>x.d?.deadline||'').sort().at(-1),pc=wholePercent(started,total),ring=2*Math.PI*44
return `<section class="shelf-side-card" aria-labelledby="shelf-goal"><h2 id="shelf-goal">学習チャレンジ</h2><p class="muted">${last?`${shortDate(last)}までに`:''}${books.length}冊</p><div class="shelf-challenge"><svg width="104" height="104" viewBox="0 0 104 104" role="img" aria-label="${books.length}冊合計${total}問のうち${started}問に着手、${pc}%"><circle cx="52" cy="52" r="44" fill="none" stroke="#e6eae5" stroke-width="12"/>${started?`<circle cx="52" cy="52" r="44" fill="none" stroke="#285b45" stroke-width="12" stroke-dasharray="${(ring*started/total).toFixed(1)} ${ring.toFixed(1)}" transform="rotate(-90 52 52)"/>`:''}<text x="52" y="59" text-anchor="middle" font-size="20" font-weight="700" fill="#1f3d30">${pc}%</text></svg><div><span><strong>${started.toLocaleString('ja-JP')}</strong> / ${total.toLocaleString('ja-JP')}問 に着手</span><span>完了した本 ${done} / ${books.length}冊</span></div></div></section>`}
function deadlinePanel(all){const list=all.filter(x=>x.d?.deadline&&x.s.total&&x.status!=='done').sort((a,b)=>a.d.deadline.localeCompare(b.d.deadline))
return `<section class="shelf-side-card" aria-labelledby="shelf-due"><h2 id="shelf-due">次の期限</h2>${list.length?`<ol>${list.map(x=>`<li><span class="shelf-due-day ${x.status==='now'?'is-now':''}">${slashDate(x.d.deadline)}</span><span>${esc(x.m.title)}<small class="${x.status==='now'?'is-now':''}">${leftText(x.d)} · ${x.status==='next'?`まだ始めていません · ${x.d.remaining}問`:`残り${x.d.remaining}問（復習も含む）`}</small></span></li>`).join('')}</ol>`:'<p class="muted">これからの期限はありません。</p>'}</section>`}

materials=function(){if(!state.materials.length)return '<div id="book-form-wrap"></div><section class="panel empty"><h2>最初の1冊を追加しましょう。</h2><p>タイトルと表紙画像で、あなたの本棚を作れます。</p><button type="button" class="primary" data-add-book>＋ 本を追加</button></section>'
const all=state.materials.map(shelfInfo),picked=pickedBook().id,open=all.find(x=>x.m.id===popupBook)
return `<div id="book-form-wrap"></div><div class="shelf-page"><div class="shelf-main">${quickLine(all.find(x=>x.m.id===picked))}${shelfSection(all,picked)}</div><div class="shelf-side">${challengePanel(all)}${deadlinePanel(all)}</div></div>${open?popup(open):''}`}

// 今日の問題（目次）を開く。今日の予定がない日はカレンダーへ
function openToday(id){if(!bookFacts(id).today)return shelfBaseOpenBook(id,'calendar')
bookDays[id]={selected:today,month:today.slice(0,7)};if(dayBook===id){selected=today;month=today.slice(0,7)}
bookError='';activeBook=id;practiceMode='plan';category='';question=null;grade=null;go('study');window.scrollTo(0,0)}
// 「この本を始める」で期限を決めたあとも、今日の問題へ進む
const shelfBaseOpenBook=openBookPage
openBookPage=function(id,p='calendar'){const begin=beginning===id;beginning='';return begin?openToday(id):shelfBaseOpenBook(id,p)}

const shelfPageBaseBind=bind
bind=function(){shelfPageBaseBind();if(page!=='materials')return
// 棚を描き直しても、横スクロールの位置と、押したボタンの選択を保つ
const redraw=sel=>{const left=$('[data-shelf-wall] .shelf-scroll')?.scrollLeft||0;render();const box=$('[data-shelf-wall] .shelf-scroll');if(box)box.scrollLeft=left;document.querySelector(sel)?.focus({preventScroll:true})}
document.querySelectorAll('[data-shelf-pick]').forEach(b=>b.onclick=()=>{popupBook=b.dataset.shelfPick;pickBook(popupBook);popupFresh=true;redraw('[data-shelf-close]');popupFresh=false})
const close=()=>{const id=popupBook;popupBook='';redraw(`[data-shelf-pick="${CSS.escape(id)}"]`)}
$('[data-shelf-close]')?.addEventListener('click',close)
$('[data-shelf-popup]')?.addEventListener('click',e=>{if(e.target===e.currentTarget)close()})
// 編集の入力欄は本棚の上に出るので、ポップアップを閉じてから開く
document.querySelectorAll('[data-shelf-popup] [data-edit-book]').forEach(b=>b.onclick=()=>{close();openBook(b.dataset.editBook)})
document.querySelectorAll('[data-shelf-tab]').forEach(b=>b.onclick=()=>{shelfTab=b.dataset.shelfTab;redraw(`[data-shelf-tab="${shelfTab}"]`)})
document.querySelectorAll('[data-shelf-today]').forEach(b=>b.onclick=()=>openToday(b.dataset.shelfToday))
document.querySelectorAll('[data-shelf-open]').forEach(b=>b.onclick=()=>{beginning='';openBookPage(b.dataset.shelfOpen,'calendar')})
document.querySelectorAll('[data-date-begin]').forEach(b=>b.onclick=()=>{beginning=b.dataset.dateBegin;openDates(beginning,true)})
document.querySelectorAll('#view [data-add-book]').forEach(b=>b.onclick=()=>openBook(null))}

// 本棚ページのときだけ、見出しの右に「本を追加」を出し、専用の文字と色にする
const shelfPageBaseRender=render
render=function(){if(page!=='materials')popupBook=''
// 描き直しても、ポップアップの中のスクロール位置と、押していた章のボタンを保つ
const top=$('.shelf-popup-scroll')?.scrollTop||0,chip=document.activeElement?.dataset?.quickChapter
shelfPageBaseRender();const on=page==='materials';document.body.classList.toggle('on-shelf',on)
const box=$('.shelf-popup-scroll');document.body.classList.toggle('shelf-popup-open',!!box)
if(box&&!popupFresh){box.scrollTop=top;if(chip)document.querySelector(`[data-quick-chapter="${CSS.escape(chip)}"]`)?.focus({preventScroll:true})}
let add=document.getElementById('shelf-header-add');if(!add){add=document.createElement('button');add.id='shelf-header-add';add.type='button';add.className='secondary';add.textContent='＋ 本を追加';add.onclick=()=>openBook(null);document.querySelector('main header').append(add)}
add.hidden=!on||!state.materials.length}

// Escで閉じる・Tabはポップアップの中で回る（期限や章を選ぶ画面が上に出ているときは、そちらに任せる）
document.addEventListener('keydown',e=>{const box=$('.shelf-popup-card');if(!box||document.getElementById('date-dialog')||document.getElementById('chapter-picker'))return
if(e.key==='Escape'){$('[data-shelf-close]').click();return}
if(e.key!=='Tab')return
const items=[...box.querySelectorAll('button:not(:disabled),a[href],summary')].filter(n=>n.offsetParent),first=items[0],last=items.at(-1)
if(!box.contains(document.activeElement)||(e.shiftKey?document.activeElement===first:document.activeElement===last)){e.preventDefault();(e.shiftKey?last:first).focus()}},true)
