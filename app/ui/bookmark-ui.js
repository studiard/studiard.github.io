// しおり(2026/11/18)
// ・問題を解く画面の🔖で小問にしおりを挟む/外す、覚えるポイントを1行メモ、大問の小問すべてに挟む
// ・本棚の「しおり一覧を見る」→ 章・大問ごとの一覧 → 見るだけのページ(共通条件・前の小問・問題・解答解説・メモ)
// ・しおりの問題だけ練習する / 挟んだ日から3・7・14日後に、その日の目次へ「しおりの復習」
// ・3回続けて解けたら「しおりを外しますか?」
let bmViewId=null,bmView=null,bmViewLater=[],bmJustAdded=null,bmKeep=new Set(),bmSession=new Set();
const BM_LIGHT=['時間があれば解けた','時間はかかったが解けた'];
function bms(){return state.bookmarks||{}}
function isBm(id){return !!bms()[id]}
function bmQ(id){return data.questions.find(q=>q.id===id)||{id}}
function bmOrder(){const idx=new Map(data.questions.map((q,i)=>[q.id,i]));return Object.keys(bms()).filter(id=>idx.has(id)).sort((a,b)=>idx.get(a)-idx.get(b))}
function bmMembers(id){const q=bmQ(id);if(!q.groupId)return [q];return data.questions.filter(x=>x.groupId===q.groupId&&x.bookId===q.bookId)}
function bmResult(id){const a=latestAttempts().get(id);if(!a)return ['未着手',''];if(StudyProgress.isSolved(a))return BM_LIGHT.includes(a.understanding)?[a.understanding,'is-light']:[a.understanding,'is-green'];return [a.understanding||'解けなかった','is-red']}
function bmLabel(id){const q=bmQ(id);return `${q.number?'小問'+esc(q.number)+' · ':''}p.${esc(q.page??'')} · ${esc(id)}`}
function bmAddDays(s,n){const d=date(s);d.setDate(d.getDate()+n);return iso(d)}
function bmDue(day=selected){if(day>today)return [];return bmOrder().filter(id=>{const base=String(bms()[id].at||'').slice(0,10);if(!base)return false;for(const n of [3,7,14]){const due=bmAddDays(base,n);if(due>day)return false;const done=allAttempts().some(a=>a.questionId===id&&String(a.at||'').slice(0,10)>=due);if(!done)return true}return false})}
function bmStreak(id){const at=String(bms()[id]?.at||'');const list=allAttempts().filter(a=>a.questionId===id&&String(a.at||'')>=at).sort((a,b)=>String(a.at).localeCompare(String(b.at)));const last=list.slice(-3);return last.length===3&&last.every(a=>StudyProgress.isSolved(a))}
async function bmSet(ids,on,note){try{await api('bookmark',{questionIds:ids,on,...(note!==undefined?{note}:{})});return true}catch(e){toast(e.message);return false}}

// 問題を解く画面に🔖バー
function bmBar(){if(!question)return '';const id=question.id,on=isBm(id),note=bms()[id]?.note||'',members=bmMembers(id),rest=members.filter(q=>!isBm(q.id));
 const showNote=on&&(grade||bmJustAdded===id);
 return `<div class="bm-bar"><button type="button" class="secondary bm-toggle ${on?'on':''}" data-bm-toggle>${on?'🔖 しおりを外す':'🔖 しおりを挟む'}</button>${members.length>1&&rest.length?`<button type="button" class="secondary" data-bm-group>この大問の小問すべてに挟む（${members.length}問）</button>`:''}${on&&!showNote&&note?'<small class="muted">メモあり（解答後に表示）</small>':''}
 ${showNote?`<div class="bm-note"><label>覚えるポイント（1行メモ）<input id="bm-note" maxlength="200" value="${esc(note)}" placeholder="例：Ⅱ式は分母に物質の質量も足す"></label><button type="button" class="secondary" data-bm-note-save>メモを保存</button></div>`:''}
 ${on&&grade&&!bmKeep.has(id)&&bmStreak(id)?`<div class="bm-streak"><strong>3回続けて解けました。</strong>もう覚えたので、しおりを外しますか？ <button type="button" class="primary" data-bm-remove>外す</button> <button type="button" class="secondary" data-bm-keep>残す</button></div>`:''}</div>`}
const bmBaseQuestionView=questionView;
questionView=function(){let html=bmBaseQuestionView();const start=html.indexOf('<article class="panel"><div class="row">');if(start<0)return html;const end=html.indexOf('</div>',start)+6;return html.slice(0,end)+bmBar()+html.slice(end)};

// 本棚のカードに「しおり一覧を見る」
const bmBaseMaterials=materials;
materials=function(){return bmBaseMaterials().replace(/(<button class="primary start-book" data-start-book="([^"]+)"[^>]*>問題を始める →<\/button>)/g,(m,btn,id)=>btn+`<button class="secondary bm-open" data-bm-open="${id}">🔖 しおり一覧を見る（${bmOrder().filter(x=>bmQ(x).bookId===id).length}問）</button>`)};

// しおり一覧
function bmListPage(){const ids=bmOrder().filter(id=>bmQ(id).bookId===activeBook);
 if(!ids.length)return `<div class="studywrap stack"><section class="panel"><div class="toolbar"><h2>しおり一覧</h2><button class="secondary" data-page="materials">本棚へ</button></div><p>まだしおりはありません。</p><p class="muted">問題を解く画面の「🔖 しおりを挟む」で、覚えにくい小問に挟めます。</p></section></div>`;
 const cats=[...new Set(ids.map(id=>bmQ(id).category))];
 return `<div class="studywrap stack"><section class="panel bm-list"><div class="toolbar"><h2>しおり一覧（${ids.length}問）</h2><button class="secondary" data-page="materials">本棚へ</button></div>
 <p class="muted">問題を押すと、問題と解答・解説を見られます（テストではありません）。</p>
 <button class="primary plan-start" data-bm-practice>しおりの問題だけ練習する →</button>
 ${cats.map(c=>{const inCat=ids.filter(id=>bmQ(id).category===c),groups=[...new Set(inCat.map(id=>bmQ(id).groupId||id))];return `<details class="lesson-summary" open><summary>${esc(c)}　${inCat.length}問</summary>${groups.map(g=>{const items=inCat.filter(id=>(bmQ(id).groupId||id)===g),first=bmQ(items[0]);return `<div class="bm-group"><div class="bm-group-title">p.${esc(first.page??'')} · 大問 ${esc(String(g).replace(/^SPI3-/,''))}</div>${items.map(id=>{const [r,cls]=bmResult(id),note=bms()[id].note;return `<button class="secondary question-status plan-item ${cls}" data-bm-view="${esc(id)}">${bmLabel(id)} <span>${esc(r)}</span>${note?`<small class="bm-memo">📝 ${esc(note)}</small>`:''}</button>`}).join('')}</div>`}).join('')}</details>`}).join('')}
 </section></div>`}

// 見るだけのページ
function bmPictures(urls,alt){return (urls||[]).map(u=>`<a href="${esc(u)}" target="_blank" rel="noopener"><img class="question-image" src="${esc(u)}" alt="${esc(alt)}" loading="lazy"></a>`).join('')}
function bmViewPage(){const ids=bmOrder().filter(id=>bmQ(id).bookId===activeBook),i=ids.indexOf(bmViewId),v=bmView;
 const nav=`<div class="toolbar"><strong>しおり ${i+1} / ${ids.length}</strong><div><button class="secondary" data-bm-step="-1" ${i>0?'':'disabled'}>‹ 前</button> <button class="secondary" data-bm-step="1" ${i<ids.length-1?'':'disabled'}>次 ›</button> <button class="secondary" data-bm-list>一覧に戻る</button></div></div>`;
 if(!v||v.id!==bmViewId)return `<div class="studywrap stack"><section class="panel">${nav}<p class="muted">読み込み中…</p></section></div>`;
 const [r,cls]=bmResult(v.id),note=bms()[v.id]?.note||'',prev=v.previousQuestions||[],next=v.answerImage&&nextAnswerImage(v.answerImage);
 return `<div class="studywrap stack"><section class="panel">${nav}<p class="muted">${esc(v.category)} · ${esc(v.kind)} · ${bmLabel(v.id)}　前回の結果：<span class="bm-result ${cls}">${esc(r)}</span></p></section>
 <article class="panel bm-view">
 ${v.commonImages?.length?`<section class="source-part"><h3>説明・共通の条件</h3>${bmPictures(v.commonImages,'説明と図')}</section>`:v.common?`<p class="explanation">${esc(v.common)}</p>`:''}
 ${prev.length?`<details class="previous-questions"><summary>前の小問を広げる（${prev.length}問）</summary>${prev.map(p=>`<section><h3>小問${esc(p.number)}</h3>${bmPictures(p.commonImages,'前の小問の共通条件')}${bmPictures(p.promptImages,'前の小問')}</section>`).join('')}</details>`:''}
 <section class="source-part"><h3>問題 ${esc(v.number||'')}</h3>${v.promptImages?.length?bmPictures(v.promptImages,'設問と図'):`<p class="question prompt">${esc(v.prompt)}</p>`}</section>
 ${bmViewLater.length?`<details class="previous-questions later-questions"><summary>後の小問を広げる（${bmViewLater.length}問）</summary><p class="muted">同じ大問の、このあとに続く小問です。</p>${bmViewLater.map(x=>`<section><h3>小問${esc(x.number)}${isBm(x.id)?' 🔖':''}</h3>${x.commonId!==v.commonId?bmPictures(x.commonImages,'後の小問の共通条件'):''}${x.promptImages?.length?bmPictures(x.promptImages,'後の小問'):`<p class="prompt">${esc(x.prompt)}</p>`}</section>`).join('')}</details>`:''}
 <div class="feedback"><strong>正解：${esc(v.answer||'解答・解説の画像で確認してください')}</strong>${v.explanation&&(v.verified||v.source==='オリジナル')?`<p class="prompt">${esc(v.explanation)}</p>`:''}
 ${v.answerImage?`<details open><summary>解答・解説</summary><img class="source-image" src="${esc(v.answerImage)}" alt="解答・解説の原ページ"></details>`:''}
 ${next?`<details class="next-answer-page"><summary>解説の続き（次のページ）を見る</summary><img class="source-image" src="${esc(next)}" alt="解答・解説の次のページ" loading="lazy" onerror="this.closest('details').remove()"></details>`:''}</div>
 <div class="bm-note"><label>覚えるポイント（1行メモ）<input id="bm-note" maxlength="200" value="${esc(note)}" placeholder="例：Ⅱ式は分母に物質の質量も足す"></label><button type="button" class="secondary" data-bm-note-save>メモを保存</button></div>
 <div class="bm-actions"><button class="primary" data-bm-try>この問題を解いてみる →</button> <button class="secondary" data-bm-unview>しおりを外す</button></div>
 </article></div>`}
async function bmOpenView(id){bmViewId=id;bmView=null;bmViewLater=[];practiceMode='bmview';question=null;grade=null;page='study';location.hash=page;render();window.scrollTo(0,0);try{const v=await api('view/'+id);if(bmViewId!==id)return;bmView=v;render();const members=bmMembers(id),i=members.findIndex(q=>q.id===id),later=i<0?[]:members.slice(i+1);if(later.length){const views=await Promise.all(later.map(q=>api('view/'+q.id).catch(()=>null)));if(bmViewId===id){bmViewLater=views.filter(Boolean);render()}}}catch(e){toast(e.message)}}

// しおりの練習(一覧から / その日の復習から)
function bmQueue(){return practiceMode==='bmreview'?bmDue():bmOrder().filter(id=>bmQ(id).bookId===activeBook)}
function bmPracticePage(){const ids=bmQueue(),done=[...bmSession].filter(id=>ids.includes(id)||practiceMode==='bmreview').length;const title=practiceMode==='bmreview'?'しおりの復習':'しおりの練習';return `<div class="studywrap stack"><section class="panel"><div class="toolbar"><strong>${title}</strong><button class="secondary" data-bm-back>${practiceMode==='bmreview'?'目次に戻る':'しおり一覧に戻る'}</button></div><p class="muted">${practiceMode==='bmreview'?`残り ${ids.filter(id=>!bmSession.has(id)).length}問`:`この練習で解いた問題 ${done} / ${ids.length}問`}</p></section><section id="question-area">${question?questionView():''}</section></div>`}
function bmStartPractice(mode){practiceMode=mode;includePaper=true;bmSession=new Set();const next=bmQueue()[0];if(!next){toast('対象の問題はありません。');return}page='study';location.hash=page;loadQuestion(next)}
const bmBaseNext=nextQuestion;
nextQuestion=async function(){if(practiceMode!=='bmpractice'&&practiceMode!=='bmreview')return bmBaseNext();if(question)bmSession.add(question.id);const next=bmQueue().find(id=>!bmSession.has(id)&&id!==question?.id);if(!next){const mode=practiceMode;question=null;grade=null;practiceMode=mode==='bmreview'?'plan':'bookmarks';render();window.scrollTo(0,0);toast(mode==='bmreview'?'しおりの復習が終わりました。':'しおりの問題をひと通り解きました。');return}await loadQuestion(next)};

// その日の目次に「しおりの復習」
function bmDueSection(){const ids=bmDue();if(!ids.length)return '';return `<section class="panel review-section bm-due"><div class="toolbar"><h2>🔖 しおりの復習（${ids.length}問）</h2></div><p class="muted">しおりを挟んだ日から3日後・7日後・14日後に出てきます。</p><button class="primary plan-start" data-bm-review>しおりの復習を始める →</button><details class="lesson-summary"><summary>対象の問題</summary>${ids.map(id=>{const [r,cls]=bmResult(id);return `<button class="secondary question-status plan-item ${cls}" data-bm-view="${esc(id)}">${esc(bmQ(id).category)} · ${bmLabel(id)} <span>${esc(r)}</span></button>`}).join('')}</details></section>`}

const bmBaseStudy=study;
study=function(){
 if(practiceMode==='bookmarks')return bmListPage();
 if(practiceMode==='bmview')return bmViewPage();
 if(practiceMode==='bmpractice'||practiceMode==='bmreview'){if(question)return bmPracticePage();practiceMode=practiceMode==='bmreview'?'plan':'bookmarks';return study()}
 let html=bmBaseStudy();
 if(practiceMode==='plan'&&!question){const sec=bmDueSection();if(sec)html=html.replace('<div class="studywrap stack">','<div class="studywrap stack">'+sec)}
 return html};

const bmBaseBind=bind;
bind=function(){bmBaseBind();
 if(page==='study'){const t={bookmarks:['しおり一覧。','覚えにくい小問を、本の付箋のように。'],bmview:['しおりを見る。','問題と解説を見直して、覚えるポイントを確認しましょう。'],bmpractice:['しおりの練習。','覚えにくい問題を、もう一度解いてみましょう。'],bmreview:['しおりの復習。','忘れかけたころに、もう一度。']}[practiceMode];if(t){$('#title').textContent=t[0];$('#subtitle').textContent=t[1]}}
 document.querySelectorAll('[data-bm-open]').forEach(b=>b.onclick=()=>{activeBook=b.dataset.bmOpen;practiceMode='bookmarks';question=null;grade=null;go('study')});
 document.querySelectorAll('[data-bm-view]').forEach(b=>b.onclick=()=>bmOpenView(b.dataset.bmView));
 $('[data-bm-list]')?.addEventListener('click',()=>{practiceMode='bookmarks';question=null;grade=null;render();window.scrollTo(0,0)});
 $('[data-bm-back]')?.addEventListener('click',()=>{practiceMode=practiceMode==='bmreview'?'plan':'bookmarks';question=null;grade=null;render();window.scrollTo(0,0)});
 document.querySelectorAll('[data-bm-step]').forEach(b=>b.onclick=()=>{const ids=bmOrder().filter(id=>bmQ(id).bookId===activeBook),i=ids.indexOf(bmViewId)+Number(b.dataset.bmStep);if(ids[i])bmOpenView(ids[i])});
 $('[data-bm-practice]')?.addEventListener('click',()=>bmStartPractice('bmpractice'));
 $('[data-bm-review]')?.addEventListener('click',()=>bmStartPractice('bmreview'));
 $('[data-bm-try]')?.addEventListener('click',()=>{const id=bmViewId;practiceMode='bmpractice';includePaper=true;bmSession=new Set();loadQuestion(id)});
 $('[data-bm-unview]')?.addEventListener('click',async()=>{const ids=bmOrder().filter(id=>bmQ(id).bookId===activeBook),i=ids.indexOf(bmViewId);if(await bmSet([bmViewId],false)){toast('しおりを外しました。');const rest=bmOrder().filter(id=>bmQ(id).bookId===activeBook);if(rest.length)bmOpenView(rest[Math.min(i,rest.length-1)]);else{practiceMode='bookmarks';render()}}});
 $('[data-bm-toggle]')?.addEventListener('click',async()=>{const id=question.id,on=!isBm(id);if(await bmSet([id],on)){bmJustAdded=on?id:null;render();toast(on?'しおりを挟みました。覚えるポイントをメモできます。':'しおりを外しました。')}});
 $('[data-bm-group]')?.addEventListener('click',async()=>{const ids=bmMembers(question.id).map(q=>q.id);if(await bmSet(ids,true)){bmJustAdded=question.id;render();toast(`この大問の${ids.length}問にしおりを挟みました。`)}});
 $('[data-bm-note-save]')?.addEventListener('click',async()=>{const id=practiceMode==='bmview'?bmViewId:question?.id;if(!id)return;if(await bmSet([id],true,$('#bm-note').value)){render();toast('メモを保存しました。')}});
 $('[data-bm-remove]')?.addEventListener('click',async()=>{if(await bmSet([question.id],false)){render();toast('しおりを外しました。')}});
 $('[data-bm-keep]')?.addEventListener('click',()=>{bmKeep.add(question.id);render()});
};
