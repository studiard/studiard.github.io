// ペーパーテスト限定の問題（2026/12/19）
// ・設定（含める／含めない）は学習記録（state.json）の settings.includePaper に保存する。無いときは「含めない」。
// ・「含めない」とき：本の問題数・章の問題数・％・本棚・トラッカーから外す。毎日の予定からは、ブラウザ内サーバーが外す。
// ・ペーパー問題の章と問題に「ペーパー」のラベルを付ける。
// ・解答記録は消さない。設定を戻せば、数も元に戻る。
function isPaper(q){return !!q&&q.eligibility==='paper_only'}
function paperIncluded(){return state?.settings?.includePaper===true}
function paperBadge(){return '<span class="paper-badge" title="ペーパーテスト限定の問題">ペーパー</span>'}
function paperChapters(){const all=data.questions.filter(q=>q.bookId===activeBook),cats=[...new Set(all.map(q=>q.category))];return cats.filter(c=>all.some(q=>q.category===c&&isPaper(q))).map(c=>({name:c,count:all.filter(q=>q.category===c&&isPaper(q)).length,total:all.filter(q=>q.category===c).length}))}

// 判定は保存した設定だけで決める（しおり・復習の操作で勝手に「含める」にならない）
eligible=function(q){return paperIncluded()||!isPaper(q)}
bookQuestions=function(){return data.questions.filter(q=>q.bookId===activeBook&&eligible(q))}

// 画面を描く間だけ、本全体の問題一覧を「範囲内の問題」にする（本棚・トラッカーの総数と％用）
function withScopedQuestions(fn){const real=data.questions;if(paperIncluded())return fn();data.questions=real.filter(q=>eligible(q));try{return fn()}finally{data.questions=real}}

const paperBaseMaterials=materials
materials=function(){const n=data.paperCount||0;let html=withScopedQuestions(paperBaseMaterials);if(n&&!paperIncluded())html=html.replace(/(\d+)問を登録 · 見開き対応/,`$1問を登録（ペーパー限定${n}問を除く） · 見開き対応`);return html}

const paperBaseTracker=tracker
tracker=function(){let html=withScopedQuestions(paperBaseTracker);if((data.paperCount||0)&&!paperIncluded())html=html.replace('<h2>本ごとの着手率</h2>',`<h2>本ごとの着手率</h2><p class="muted">ペーパーテスト限定の${data.paperCount}問は除いています（「問題を練習」の画面で切り替えられます）。</p>`);return html}

const paperBaseChapterCaption=chapterCaption
chapterCaption=function(cat){const html=paperBaseChapterCaption(cat);return paperChapters().some(c=>c.name===cat)?html.replace(esc(cat),esc(cat)+' '+paperBadge()):html}

const paperBaseQuestionListButton=questionListButton
questionListButton=function(q,plan=false){const html=paperBaseQuestionListButton(q,plan);return isPaper(q)?html.replace(`${esc(q.id)} <span>`,`${esc(q.id)} ${paperBadge()} <span>`):html}

const paperBaseStudy=study
study=function(){includePaper=paperIncluded();let html=paperBaseStudy();const n=data.paperCount||0,chs=paperChapters()
html=html.replace(/ペーパーテスト限定の問題を含める（\d+問）/,`ペーパーテスト限定の問題を含める（${n}問・${chs.length}章）`)
const note=`<p class="muted paper-note">${paperBadge()} の章：${chs.map(c=>`${esc(c.name)}（${c.count}問）`).join('、')}。${paperIncluded()?'今は<strong>含めています</strong>。':'今は<strong>含めていません</strong>：問題数・％・毎日の予定に入りません（解いた記録は残ります）。'}</p>`
html=html.replace(/(<\/label>)(<p class="muted">本の「テストセンター)/,`$1${note}$2`)
if(!paperIncluded()&&practiceMode==='chapters'&&chs.length){const excluded=`<div class="paper-excluded"><p class="muted">除外中の章</p><div class="chapter-grid">${chs.map(c=>`<span class="chapter-card is-excluded"><strong>${esc(c.name)} ${paperBadge()}</strong><small>${c.total}問・除外中</small></span>`).join('')}</div></div>`;const grid=html.indexOf('class="chapter-grid"'),at=grid<0?-1:html.indexOf('</section>',grid);if(at>0)html=html.slice(0,at)+excluded+html.slice(at)}
return html}

const paperBaseBind=bind
bind=function(){paperBaseBind();const box=$('#include-paper');if(!box)return
const fresh=box.cloneNode(true);fresh.checked=paperIncluded();box.replaceWith(fresh)
fresh.addEventListener('change',async()=>{fresh.disabled=true;try{await api('settings',{includePaper:fresh.checked});question=null;grade=null;render();toast(fresh.checked?'ペーパーテスト限定の問題を含めました。':'ペーパーテスト限定の問題を除外しました。')}catch(e){fresh.checked=!fresh.checked;toast(e.message)}finally{fresh.disabled=false}})}
