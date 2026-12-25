// 計画変更: カレンダーの「計画変更」ボタン（期限の画面 dates-ui.js を開く）、変更された日の表示(赤＝変更後、薄いグレー＝元の計画)
function shortDay(s){return s?Number(s.slice(5,7))+'/'+Number(s.slice(8,10)):''}
function planCount(c){return `新規${c.fresh}問<br>復習${c.review}問`}
function originalCounts(){const out={};(data.schedule||[]).forEach(p=>{if(/^SPI3-.*-(P1|R\d+)$/.test(p.id))return;const d=p.origDay||p.day,c=out[d]||(out[d]={fresh:0,review:0});c[p.kind==='初回'?'fresh':'review']++});return out}
function currentCounts(){const out={};(data.schedule||[]).forEach(p=>{const c=out[p.day]||(out[p.day]={fresh:0,review:0});c[p.kind==='初回'?'fresh':'review']++});return out}
const replanBaseCalendar=calendar;
calendar=function(){let html=replanBaseCalendar();html=html.replace('<button data-today>今日</button>','<button data-today>今日</button> <button class="replan-button" data-replan>計画変更</button>');return html};
const replanBind=bind;
bind=function(){replanBind();if(page!=='calendar')return;
 const orig=originalCounts(),now=currentCounts();
 document.querySelectorAll('.day[data-day]').forEach(b=>{const d=b.dataset.day,o=orig[d]||{fresh:0,review:0},n=now[d]||{fresh:0,review:0};if(o.fresh===n.fresh&&o.review===n.review)return;b.classList.add('replanned');const label=b.querySelector('.label');if(label)label.classList.add('replan-new');else if(n.fresh+n.review){b.insertAdjacentHTML('beforeend',`<span class="label replan-new">${planCount(n)}</span>`)}else{b.insertAdjacentHTML('beforeend','<span class="label replan-new">予定なし</span>')}b.disabled=false;b.insertAdjacentHTML('beforeend',`<span class="label replan-old">元 ${o.fresh+o.review?`新規${o.fresh}・復習${o.review}`:'予定なし'}</span>`)});
 const moved=new Map(planned().filter(p=>p.origDay).map(p=>[p.questionId,p.origDay]));
 document.querySelectorAll('[data-plan-question]').forEach(b=>{const o=moved.get(b.dataset.planQuestion);if(o){b.classList.add('replan-new');b.insertAdjacentHTML('beforeend',` <small class="replan-old">元の予定 ${shortDay(o)}</small>`)}});
 $('[data-replan]')?.addEventListener('click',()=>openDates(activeBook));
};
