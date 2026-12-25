// 開始日と期限（2026/12/25）
// ・本棚で期限を選ぶと「残っている問題 ÷ 今日から期限までの日数」で、予定を組み直す。カレンダーの「計画変更」も同じ画面を開く。
// ・まだ始めていない本には「まずはこの本を始める」を出す。押した日（押さずに解いたときは最初に解いた日）が開始日になる。
// ・遅れたまま3日以上解いていないときと、期限を過ぎたときは、カレンダーの上で組み直すかを聞く。勝手には変えない。
function bookDates(id=activeBook){return data.bookDates?.[id]}
function notStarted(id){const d=bookDates(id);return !!d&&isExtra(id)&&!d.start&&d.remaining>0}
function fullDate(d){return d?`${Number(d.slice(0,4))}年${shortDate(d)}`:''}
function daysTo(day){return Math.round((Date.parse(day+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000)+1}
function dateFacts(id){const d=bookDates(id);if(!d)return ''
return `<span>開始日 <strong>${d.start?shortDate(d.start):'<span class="date-start">まだ始めていません</span>'}</strong></span><span>期限 <strong>${d.deadline?shortDate(d.deadline):'なし'}</strong>${d.expired?' <span class="red-text">過ぎています</span>':''}</span><button type="button" class="secondary compact" data-dates="${esc(id)}">期限を変える</button>`}
function startButtons(html){for(const m of state.materials)if(notStarted(m.id))html=html.replace(`<button class="primary start-book" data-start-book="${esc(m.id)}"`,`<button type="button" class="primary begin-book" data-date-begin="${esc(m.id)}">まずはこの本を始める</button><button class="secondary start-book" data-start-book="${esc(m.id)}"`);return html}

// ---- 期限を選ぶ画面 ----
function closeDates(){document.getElementById('date-dialog')?.remove()}
function openDates(id=activeBook,start=false){closeDates();const d=bookDates(id),b=shelfBook(id);if(!d||!b)return
const wrap=document.createElement('div');wrap.id='date-dialog';wrap.setAttribute('role','dialog');wrap.setAttribute('aria-modal','true');wrap.setAttribute('aria-label',start?'この本を始める':'期限を変える')
wrap.innerHTML=`<div class="date-card"><h2>${start?'今日からこの本を始めます':'期限と1日の問題数'}</h2><p class="muted">${esc(b.title)}${d.start?`<br>開始日 ${fullDate(d.start)}`:''}</p><label>期限（この日までに終える）<input type="date" id="date-end" min="${today}" value="${d.deadline>=today?d.deadline:''}"></label><div class="date-calc" id="date-calc" aria-live="polite" aria-atomic="true"></div><div class="date-foot"><button type="button" class="primary" data-date-save>${start?'今日から始める':'この期限で組み直す'}</button><button type="button" class="secondary" data-date-close>やめる</button></div></div>`
document.body.appendChild(wrap)
const input=wrap.querySelector('#date-end'),calc=wrap.querySelector('#date-calc'),save=wrap.querySelector('[data-date-save]')
const refresh=()=>{const n=input.value?daysTo(input.value):0,ok=n>=1;save.disabled=!ok||!d.remaining
calc.innerHTML=!d.remaining?'残っている問題はありません。':!ok?'<span class="red-text">今日か、今日より後の日付を選んでください。</span>':`残り ${d.remaining}問 ÷ 残り ${n}日<strong>1日 約${Math.ceil(d.remaining/n)}問</strong><small>${id==='book-spi3'?'復習と定着確認も、1問と数えます。選んだ章でまだ予定に無い問題は、組み直すと入ります。':`${d.start||start?'':'今日始めた場合の数です。'}間違えたままの問題も、残りに数えます。`}</small>`}
input.addEventListener('input',refresh);refresh()
wrap.querySelector('[data-date-close]').onclick=closeDates
wrap.addEventListener('click',e=>{if(e.target===wrap)closeDates()})
save.onclick=async()=>{save.disabled=true;save.textContent='組み直しています…';try{const body={bookId:id,deadline:input.value,start}
const p=await api('replan-preview',body);await api('replan-apply',{...body,signature:p.signature});closeDates()
delete bookDays[id];if(id===activeBook&&!HOME_PAGES.includes(page)){selected=firstDayOf(id);month=selected.slice(0,7)}
if(start)openBookPage(id,'calendar');else render()
toast(start?`今日から始めます。期限は${shortDate(p.deadline)}、1日 約${p.perDay}問です。`:`予定を組み直しました。期限は${shortDate(p.deadline)}、1日 約${p.perDay}問です。`)
}catch(e){toast(e.message);save.textContent=start?'今日から始める':'この期限で組み直す';refresh()}}
input.focus()}
function firstDayOf(id){const days=(data.schedule||[]).filter(p=>bookOfPlan(p)===id).map(p=>p.day).sort();return days.includes(today)?today:days.find(d=>d>today)||days.at(-1)||today}
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeDates()})

// ---- 遅れているとき・期限を過ぎたときのお知らせ ----
const lateKey=id=>'studiard-late-'+id
function lateHidden(id){try{return localStorage.getItem(lateKey(id))===today}catch{return false}}
function latePanel(){const d=bookDates();if(!d||lateHidden(activeBook)||!(d.expired||d.stale))return ''
const n=daysTo(d.deadline)
return `<section class="panel late-panel"><h2>${d.expired?'期限を過ぎています':`${d.idleDays}日ぶりですね。予定を組み直しますか？`}</h2><p>${d.expired?`期限（${shortDate(d.deadline)}）を過ぎて、${d.remaining}問が残っています。新しい期限を選ぶと、今日から組み直します。`:`遅れている問題が${d.overdue}問あります。今日から期限（${shortDate(d.deadline)}）までで割ると、1日 約${Math.ceil(d.remaining/n)}問です。期限も変えられます。`}</p><button class="primary" data-dates="${esc(activeBook)}">${d.expired?'新しい期限を選ぶ':'組み直す'}</button> <button class="secondary" data-late-close>今日はこのまま</button></section>`}
const datesBaseCalendar=calendar
calendar=function(){let html=datesBaseCalendar();const d=bookDates();if(!d)return html
html=html.replace('<p>初回11月25日まで。復習・定着確認は11月30日まで。</p>',`<p>期限は${shortDate(d.deadline)}。残り${d.remaining}問です。</p>`)
return latePanel()+html}

const datesBaseBind=bind
bind=function(){datesBaseBind()
document.querySelectorAll('[data-dates]').forEach(b=>b.onclick=()=>openDates(b.dataset.dates))
document.querySelectorAll('[data-date-begin]').forEach(b=>b.onclick=()=>openDates(b.dataset.dateBegin,true))
$('[data-late-close]')?.addEventListener('click',()=>{try{localStorage.setItem(lateKey(activeBook),today)}catch{}render()})}
