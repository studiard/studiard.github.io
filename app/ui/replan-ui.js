// 計画変更: カレンダーの「計画変更」ボタン、変更案の確認、変更された日の表示(赤＝変更後、薄いグレー＝元の計画)
let replanPreview=null;
function shortDay(s){return s?Number(s.slice(5,7))+'/'+Number(s.slice(8,10)):''}
function planCount(c){return `新規${c.fresh}問<br>復習${c.review}問`}
function originalCounts(){const out={};(data.schedule||[]).forEach(p=>{const d=p.origDay||p.day,c=out[d]||(out[d]={fresh:0,review:0});c[p.kind==='初回'?'fresh':'review']++});return out}
function currentCounts(){const out={};(data.schedule||[]).forEach(p=>{const c=out[p.day]||(out[p.day]={fresh:0,review:0});c[p.kind==='初回'?'fresh':'review']++});return out}
function replanPanel(){if(!replanPreview)return '';const r=replanPreview;if(!r.moves.length)return `<section class="panel replan-panel"><h2>計画変更</h2><p>昨日までの予定はすべて終わっています。変更はありません。</p><button class="secondary" data-replan-close>閉じる</button></section>`;
 const extend=r.lastBefore!==r.lastAfter;
 return `<section class="panel replan-panel"><h2>計画変更の確認</h2>
 <p class="muted">残りがその日の予定の半分以上 → 計画全体を1日延ばします。半分未満 → 残った問題を翌日に足します。</p>
 <ul class="list">${r.steps.map(s=>`<li>${human(s.day)}：${s.total}問中 ${s.rest}問が未完了 → <span class="replan-new">${s.action==='延期'?'1日延期':'翌日に追加'}</span></li>`).join('')}</ul>
 <p>最終日：<span class="replan-old">${shortDay(r.lastBefore)}</span> → <span class="replan-new">${shortDay(r.lastAfter)}</span>${extend?'':'（変わりません）'}</p>
 <div class="table-scroll"><table class="tracker-table"><thead><tr><th>日付</th><th>元の計画</th><th>変更後</th></tr></thead><tbody>${r.days.map(d=>`<tr><td>${human(d.day)}</td><td class="replan-old">新規${d.before.fresh}・復習${d.before.review}</td><td class="replan-new">新規${d.after.fresh}・復習${d.after.review}</td></tr>`).join('')}</tbody></table></div>
 <p class="muted">反映すると学習計画.xlsxを書き換えます（変更前のファイルは「バックアップ」フォルダに保存）。元の日付はExcelの「元の着手予定日」列に残ります。</p>
 <button class="primary" data-replan-apply>この内容で反映する</button> <button class="secondary" data-replan-close>やめる</button></section>`}
const replanBaseCalendar=calendar;
calendar=function(){let html=replanBaseCalendar();html=html.replace('<button data-today>今日</button>','<button data-today>今日</button> <button class="replan-button" data-replan>計画変更</button>');return replanPanel()+html};
const replanBind=bind;
bind=function(){replanBind();if(page!=='calendar')return;
 const orig=originalCounts(),now=currentCounts();
 document.querySelectorAll('.day[data-day]').forEach(b=>{const d=b.dataset.day,o=orig[d]||{fresh:0,review:0},n=now[d]||{fresh:0,review:0};if(o.fresh===n.fresh&&o.review===n.review)return;b.classList.add('replanned');const label=b.querySelector('.label');if(label)label.classList.add('replan-new');else if(n.fresh+n.review){b.insertAdjacentHTML('beforeend',`<span class="label replan-new">${planCount(n)}</span>`)}else{b.insertAdjacentHTML('beforeend','<span class="label replan-new">予定なし</span>')}b.disabled=false;b.insertAdjacentHTML('beforeend',`<span class="label replan-old">元 ${o.fresh+o.review?`新規${o.fresh}・復習${o.review}`:'予定なし'}</span>`)});
 const moved=new Map(planned().filter(p=>p.origDay).map(p=>[p.questionId,p.origDay]));
 document.querySelectorAll('[data-plan-question]').forEach(b=>{const o=moved.get(b.dataset.planQuestion);if(o){b.classList.add('replan-new');b.insertAdjacentHTML('beforeend',` <small class="replan-old">元の予定 ${shortDay(o)}</small>`)}});
 $('[data-replan]')?.addEventListener('click',async()=>{try{replanPreview=await api('replan-preview',{});render();window.scrollTo(0,0)}catch(e){toast(e.message)}});
 $('[data-replan-close]')?.addEventListener('click',()=>{replanPreview=null;render()});
 $('[data-replan-apply]')?.addEventListener('click',()=>{const sig=replanPreview.signature;saveAction('replan-apply',{signature:sig},'計画を変更しました。',async()=>{replanPreview=null;render()})});
};
