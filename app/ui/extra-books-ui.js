// 追加した本（SPI以外）の画面（2026/12/23）
// ・計画変更・日ごとの記録・章の選び方は、開いている本の分として保存する。
// ・「この問題を報告」：答えや画像がおかしい問題を控える（⚙ 設定に一覧）。
const PER_BOOK=['replan-preview','replan-apply','day','settings']
const extraBaseApi=api
api=function(path,body){return extraBaseApi(path,body&&PER_BOOK.includes(path)&&!body.bookId&&isExtra()?{...body,bookId:activeBook}:body)}

const extraBaseBmDue=bmDue
bmDue=function(day=selected){return extraBaseBmDue(day).filter(id=>bmQ(id).bookId===activeBook)}

const extraBaseCalendar=calendar
calendar=function(){let html=extraBaseCalendar();if(!isExtra())return html
const p=data.bookInfo[activeBook].plan
html=html.replace('<p>初回11月25日まで。復習・定着確認は11月30日まで。</p>',p?`<p>新しい問題は${shortDate(p.newEnd)}まで。そのあと${shortDate(p.reviewEnd)}までは、間違えた問題の復習です。</p>`:'')
return html.replace('反映すると学習計画.xlsxを書き換えます（変更前のファイルは「バックアップ」フォルダに保存）。元の日付はExcelの「元の着手予定日」列に残ります。','反映すると、この本の予定だけが変わります（SPIの予定は変わりません）。')}

// この問題を報告
let reportOpen=''
function reportBar(id){const mine=(state.reports||[]).filter(r=>r.questionId===id).length
return `<div class="report-bar">${reportOpen===id?`<label>どこがおかしいですか？<input id="report-note" maxlength="500" placeholder="例：答えがBのはず／図が切れている"></label><button type="button" class="primary" data-report-send="${esc(id)}">報告する</button> <button type="button" class="secondary" data-report-close>やめる</button>`:`<button type="button" class="secondary compact" data-report-open="${esc(id)}">⚠ この問題を報告</button>${mine?`<small class="muted">報告済み（${mine}件）</small>`:''}`}</div>`}
const extraBaseQuestionView=questionView
questionView=function(){const html=extraBaseQuestionView();return question&&isExtra()?html+reportBar(question.id):html}
const extraBaseBmView=bmViewPage
bmViewPage=function(){const html=extraBaseBmView();return isExtra()&&bmView?html+`<div class="studywrap">${reportBar(bmView.id)}</div>`:html}

const extraBaseSettings=settings
settings=function(){const list=state.reports||[]
return extraBaseSettings()+`<div class="studywrap stack extra-settings"><section class="panel"><h2>問題つきの本を追加する</h2><p class="muted">Macで作った本のデータ（問題と画像）を、自分のGoogleドライブに入れます。公開ページには載りません。</p><a class="secondary" href="../add-book.html">本のデータを読み込む →</a></section>${list.length?`<section class="panel"><h2>報告した問題（${list.length}件）</h2>${list.map(r=>`<div class="row report-row"><span><strong>${esc(r.questionId)}</strong> ${esc(r.note||'（メモなし）')}<small class="muted"> ${esc(String(r.at).slice(0,10))}</small></span><button class="secondary compact" data-report-remove="${esc(r.id)}">消す</button></div>`).join('')}<button class="secondary" data-report-copy>一覧をコピー</button></section>`:''}</div>`}

const extraBaseBind=bind
bind=function(){extraBaseBind()
if(isExtra()&&!HOME_PAGES.includes(page))$('[data-today]')?.addEventListener('click',()=>{selected=firstDay();month=selected.slice(0,7);render()})
// 報告欄の開閉では画面を描き直さない（解答中の時計や選んだ答えを消さないため）
const wire=()=>{const bar=$('.report-bar');if(!bar)return
const id=bar.querySelector('[data-report-open]')?.dataset.reportOpen||bar.querySelector('[data-report-send]')?.dataset.reportSend
const redraw=()=>{bar.outerHTML=reportBar(id);wire()}
bar.querySelector('[data-report-open]')?.addEventListener('click',()=>{reportOpen=id;redraw();$('#report-note')?.focus()})
bar.querySelector('[data-report-close]')?.addEventListener('click',()=>{reportOpen='';redraw()})
bar.querySelector('[data-report-send]')?.addEventListener('click',async e=>{e.target.disabled=true;try{await api('report',{questionId:id,note:$('#report-note').value});scopeSchedule();reportOpen='';redraw();toast('報告を控えました。⚙ 設定に一覧があります。')}catch(err){toast(err.message);e.target.disabled=false}})}
wire()
document.querySelectorAll('[data-report-remove]').forEach(b=>b.onclick=()=>saveAction('report',{remove:b.dataset.reportRemove},'報告を消しました。'))
$('[data-report-copy]')?.addEventListener('click',async()=>{try{await navigator.clipboard.writeText((state.reports||[]).map(r=>`${r.questionId}：${r.note||'（メモなし）'}`).join('\n'));toast('報告の一覧をコピーしました。')}catch{toast('コピーできませんでした。')}})}
