// 練習ページの分割(2026/11/2)
// 1) カレンダー「この日の問題を始める」→ 今日の問題(目次)→「問題を始める」で予定順に出題
// 2) 教材「問題を始める」/ 左メニュー「問題を練習」→ 章カードの一覧 → 章の画面 →「問題を始める」
// ランダム練習のボタンは非表示(コードは残しています)
function planItemDone(p){const done=donePlans();if(done.has(p.id))return true;return allAttempts().some(a=>a.questionId===p.questionId&&String(a.at||'').slice(0,10)===p.day)}
function planItemStatus(p){const a=latestAttempts().get(p.questionId);return !a?'未着手':StudyProgress.isSolved(a)?'解けた':'要復習'}
function planRows(){return planned(selected)}
function planAttempt(p){const list=allAttempts().filter(a=>a.questionId===p.questionId&&(a.planId===p.id||String(a.at||'').slice(0,10)===p.day));return list.sort((a,b)=>String(a.at).localeCompare(String(b.at))).at(-1)}
function planStats(rows){const LIGHT=['時間があれば解けた','時間はかかったが解けた'];let dark=0,light=0,red=0;rows.filter(planItemDone).forEach(p=>{const a=planAttempt(p)||latestAttempts().get(p.questionId);if(StudyProgress.isSolved(a)){if(LIGHT.includes(a.understanding))light++;else dark++}else red++});const total=rows.length,pc=n=>total?100*n/total:0;return {total,started:dark+light+red,green:dark+light,darkGreen:dark,lightGreen:light,red,darkGreenPercent:pc(dark),lightGreenPercent:pc(light),redPercent:pc(red)}}
function planHeader(rows){const fresh=rows.filter(p=>p.kind==='初回').length,s=planStats(rows);return `<div class="row"><span class="pill">${human(selected)} · 新規${fresh}問・復習${rows.length-fresh}問</span><span><strong>${s.started} / ${rows.length}問 完了</strong></span></div><div class="plan-progress">${progressBar(s)}</div><div class="progress-legend"><span class="green-text">解けた ${s.darkGreen}問</span><span class="light-green-text">時間があれば解けた ${s.lightGreen}問</span><span class="red-text">解けなかった ${s.red}問</span><span>残り ${s.total-s.started}問</span></div>`}
function planToc(){const rows=planRows();if(!rows.length)return `<div class="studywrap stack"><section class="panel"><h2>${human(selected)}の問題</h2><p>この日の予定はありません。</p><button class="secondary" data-page="calendar">カレンダーへ戻る</button></section></div>`;
 const cats=[...new Set(rows.map(p=>p.category))],left=rows.filter(p=>!planItemDone(p)).length;
 return `<div class="studywrap stack"><section class="panel plan-toc"><div class="toolbar"><h2>${human(selected)}の問題（目次）</h2><button class="secondary" data-page="calendar">カレンダーへ</button></div>${planHeader(rows)}
 <p class="muted">予定の順番に出題します。終わった問題には✓が付きます。問題名を押すと、その問題から解けます。</p>
 <button class="primary plan-start" data-plan-start ${left?'':'disabled'}>${left?(rows.length===left?'問題を始める →':'続きから始める →'):'この日の問題はすべて完了しました'}</button>
 ${cats.map(c=>{const ps=rows.filter(p=>p.category===c),d=ps.filter(planItemDone).length,f=ps.filter(p=>p.kind==='初回').length;return `<details class="lesson-summary" open><summary>${esc(c)}　新規${f}問・復習${ps.length-f}問　<small class="muted">${d}/${ps.length}完了</small></summary>${ps.map(p=>{const q=data.questions.find(x=>x.id===p.questionId)||{},st=planItemStatus(p),ok=planItemDone(p);return `<button class="secondary question-status plan-item ${st==='未着手'?'':st==='解けた'?'is-green':'is-red'}" data-plan-question="${esc(p.questionId)}"><b class="plan-check">${ok?'✓':''}</b>${esc(p.kind)} · p.${esc(q.page??'')} · ${esc(p.questionId)}${p.origDay?` <small class="replan-old">元の予定 ${shortDay(p.origDay)}</small>`:''} <span>${st}</span></button>`}).join('')}</details>`}).join('')}
 </section></div>`}
function planQuestionPage(){const rows=planRows();return `<div class="studywrap stack"><section class="panel"><div class="toolbar"><strong>${human(selected)}の問題</strong><button class="secondary" data-plan-toc>目次に戻る</button></div>${planHeader(rows)}</section><section id="question-area">${questionView()}</section></div>`}
const flowBaseStudy=study;
study=function(){
 if(practiceMode==='plan')return question?planQuestionPage():planToc();
 if(practiceMode==='menu'||practiceMode==='random')practiceMode='chapters';
 let html=flowBaseStudy();
 html=html.replace(/<div class="practice-modes">[\s\S]*?<\/div>/,'').replace('<h2>練習の選び方</h2>',practiceMode==='chapters'?'<h2>章を選ぶ</h2>':'<h2>章の練習</h2>');
 if(practiceMode==='chapter'){html=html.replace(/>(練習を始める)<\/button>/,'>問題を始める →</button>').replace('<details class="question-list">','<details class="question-list" open>').replace('<summary>問題を選ぶ</summary>','<summary>この章の問題（押すとその問題から解けます）</summary>').replace('章の選択に戻る','章の一覧に戻る')}
 return html};
const flowBaseNext=nextQuestion;
nextQuestion=async function(){if(practiceMode!=='plan')return flowBaseNext();const rows=planRows().filter(p=>!planItemDone(p));const next=rows.find(p=>p.questionId!==question?.id)||null;if(!next){question=null;grade=null;render();toast('この日の問題はすべて終わりました。お疲れさまでした。');return}await loadQuestion(next.questionId)};
const flowBind=bind;
bind=function(){flowBind();
 const nav=document.querySelector('nav [data-page="study"]');if(nav)nav.onclick=()=>{practiceMode='chapters';category='';question=null;grade=null;go('study')};
 document.querySelectorAll('[data-start-book]').forEach(b=>b.onclick=()=>{activeBook=b.dataset.startBook;practiceMode='chapters';category='';question=null;grade=null;go('study')});
 if(page==='study'&&practiceMode==='plan'){$('#title').textContent=question?'今日の問題を解く。':'今日の問題、目次。';$('#subtitle').textContent='その日に練習する問題を確認してから始めましょう。'}
 else if(page==='study'){$('#title').textContent=practiceMode==='chapter'?category:'章を選ぶ。';$('#subtitle').textContent=practiceMode==='chapter'?'この章の問題を確認して、始めましょう。':'練習したい章を選んでください。'}
 $('[data-plan-start]')?.addEventListener('click',()=>{const next=planRows().find(p=>!planItemDone(p));if(next)loadQuestion(next.questionId)});
 $('[data-plan-toc]')?.addEventListener('click',()=>{question=null;grade=null;render();window.scrollTo(0,0)});
 document.querySelectorAll('.plan-toc [data-plan-question]').forEach(b=>b.onclick=()=>loadQuestion(b.dataset.planQuestion));
};

// 前日の復習(2026/11/3): 前の予定日に「解けなかった」「時間があれば解けた」問題を、次の日の画面から復習できる
// 学習計画Excelは変更しない(その場で前日の結果から作る)
const REVIEW_LIGHT=['時間があれば解けた','時間はかかったが解けた'];
function prevPlanDay(day=selected){const days=[...new Set((data.schedule||[]).map(p=>p.day))].filter(d=>d<day).sort();return days.at(-1)||''}
function reviewItems(day=selected){const prev=prevPlanDay(day);if(!prev)return [];const seen=new Set(),out=[];planned(prev).filter(planItemDone).forEach(p=>{const a=planAttempt(p);if(!a||seen.has(p.questionId))return;const light=StudyProgress.isSolved(a)&&REVIEW_LIGHT.includes(a.understanding);if(StudyProgress.isSolved(a)&&!light)return;seen.add(p.questionId);out.push({p,a,type:light?'light':'red'})});return out}
function reviewDone(it){return allAttempts().some(x=>x.questionId===it.p.questionId&&String(x.at)>String(it.a.at))}
function reviewResult(it){const later=allAttempts().filter(x=>x.questionId===it.p.questionId&&String(x.at)>String(it.a.at)).sort((a,b)=>String(a.at).localeCompare(String(b.at))).at(-1);return later}
function reviewHeader(items){const done=items.filter(reviewDone),ok=done.filter(it=>{const r=reviewResult(it);return StudyProgress.isSolved(r)&&!REVIEW_LIGHT.includes(r.understanding)}).length,light=done.filter(it=>{const r=reviewResult(it);return StudyProgress.isSolved(r)&&REVIEW_LIGHT.includes(r.understanding)}).length,red=done.length-ok-light,t=items.length,pc=n=>t?100*n/t:0;const s={darkGreenPercent:pc(ok),lightGreenPercent:pc(light),redPercent:pc(red),started:done.length,total:t,darkGreen:ok,lightGreen:light,red};return `<div class="row"><span class="pill">${human(prevPlanDay())}の復習 · 解けなかった${items.filter(i=>i.type==='red').length}問・時間があれば解けた${items.filter(i=>i.type==='light').length}問</span><strong>${done.length} / ${t}問 完了</strong></div><div class="plan-progress">${progressBar(s)}</div><div class="progress-legend"><span class="green-text">解けた ${ok}問</span><span class="light-green-text">時間があれば解けた ${light}問</span><span class="red-text">解けなかった ${red}問</span><span>残り ${t-done.length}問</span></div>`}
function reviewSection(){const items=reviewItems();if(!items.length)return '';const left=items.filter(it=>!reviewDone(it)).length,prev=prevPlanDay();
 return `<section class="panel review-section"><div class="toolbar"><h2>${human(prev)}の復習</h2></div><p class="muted">前の日に「解けなかった」「時間があれば解けた」問題です。先に復習してから、この日の問題に進むのがおすすめです。</p>${reviewHeader(items)}
 <button class="primary plan-start" data-review-start ${left?'':'disabled'}>${left?(left===items.length?'復習を始める →':'復習の続きから →'):'復習はすべて完了しました'}</button>
 <details class="lesson-summary"><summary>復習する問題（${items.length}問）</summary>${items.map(it=>{const q=data.questions.find(x=>x.id===it.p.questionId)||{},d=reviewDone(it);return `<button class="secondary question-status plan-item ${it.type==='red'?'is-red':'is-light'}" data-review-question="${esc(it.p.questionId)}"><b class="plan-check">${d?'✓':''}</b>${esc(it.p.category)} · p.${esc(q.page??'')} · ${esc(it.p.questionId)} <span>${it.type==='red'?'解けなかった':'時間があれば解けた'}</span></button>`}).join('')}</details></section>`}
function reviewQuestionPage(){const items=reviewItems();return `<div class="studywrap stack"><section class="panel"><div class="toolbar"><strong>${human(prevPlanDay())}の復習</strong><button class="secondary" data-plan-toc>目次に戻る</button></div>${reviewHeader(items)}</section><section id="question-area">${questionView()}</section></div>`}
const reviewBaseStudy=study;
study=function(){
 if(practiceMode==='review'){if(question)return reviewQuestionPage();practiceMode='plan'}
 let html=reviewBaseStudy();
 if(practiceMode==='plan'&&!question){const sec=reviewSection();if(sec)html=html.replace('<div class="studywrap stack">','<div class="studywrap stack">'+sec)}
 return html};
const reviewBaseNext=nextQuestion;
nextQuestion=async function(){if(practiceMode!=='review')return reviewBaseNext();const next=reviewItems().find(it=>!reviewDone(it)&&it.p.questionId!==question?.id);if(!next){practiceMode='plan';question=null;grade=null;render();window.scrollTo(0,0);toast('前日の復習が終わりました。この日の問題に進みましょう。');return}await loadQuestion(next.p.questionId)};
const reviewBaseCalendar=calendar;
calendar=function(){let html=reviewBaseCalendar();const items=reviewItems();if(items.length){const left=items.filter(it=>!reviewDone(it)).length;html=html.replace('<button class="primary" data-start-plan>この日の問題を始める</button>',`<button class="primary review-button" data-review-open>${human(prevPlanDay()).replace(/\(.*\)/,'')}の復習${left?`（残り${left}問）`:'（完了）'}</button><button class="primary" data-start-plan>この日の問題を始める</button>`)}return html};
const reviewBind=bind;
bind=function(){reviewBind();
 if(page==='study'&&practiceMode==='review'){$('#title').textContent='前日の復習。';$('#subtitle').textContent='解けなかった問題・時間がかかった問題を、もう一度。'}
 const startReview=id=>{practiceMode='review';includePaper=true;page='study';location.hash=page;loadQuestion(id)};
 $('[data-review-start]')?.addEventListener('click',()=>{const next=reviewItems().find(it=>!reviewDone(it));if(next)startReview(next.p.questionId)});
 document.querySelectorAll('[data-review-question]').forEach(b=>b.onclick=()=>startReview(b.dataset.reviewQuestion));
 $('[data-review-open]')?.addEventListener('click',()=>{practiceMode='plan';includePaper=true;question=null;grade=null;go('study')});
};

// 解説の続き(2026/11/7): 解説が次のページに続くときのため、解答の原画像の下に「次のページ」を表示
function nextAnswerImage(url){const m=String(url||'').match(/^(.*\/)(answer|problem)-(\d{3})-([01])-answer\.jpg$/);if(!m)return '';const n=Number(m[3]),side=Number(m[4]),nn=side===0?n:n+1,ns=side===0?1:0;return `${m[1]}${m[2]}-${String(nn).padStart(3,'0')}-${ns}-answer.jpg`}
const nextPageQuestionView=questionView;
questionView=function(){let html=nextPageQuestionView();const next=grade?.answerImage&&nextAnswerImage(grade.answerImage);if(!next)return html;const end='alt="解答・解説の原ページ"></details>';if(!html.includes(end))return html;return html.replace(end,end+`<details class="next-answer-page"><summary>解説の続き（次のページ）を見る</summary><img class="source-image" src="${esc(next)}" alt="解答・解説の次のページ" loading="lazy" onerror="this.closest('details').remove()"></details>`)};

// カレンダーの完了表示(2026/11/18): 全問完了=うすい緑の大きな✓、途中=「12/44」、1問も解いていない過去の日=「未実施」
const doneMarkBind=bind;
bind=function(){doneMarkBind();if(page!=='calendar')return;
 document.querySelectorAll('.day[data-day]').forEach(b=>{const d=b.dataset.day;if(d>today)return;const rows=planned(d);if(!rows.length)return;const done=rows.filter(planItemDone).length;
  if(done===rows.length){b.classList.add('day-complete');b.insertAdjacentHTML('beforeend','<span class="day-check" aria-label="全問完了"><svg viewBox="0 0 24 24" width="64" height="64" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg></span>')}
  else if(done>0)b.insertAdjacentHTML('beforeend',`<span class="day-badge">${done}/${rows.length}</span>`)
  else if(d<today)b.insertAdjacentHTML('beforeend','<span class="day-badge day-skipped">未実施</span>')})};
