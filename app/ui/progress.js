(function(root){
 function latest(attempts){const map=new Map(),rank=new Map();attempts.forEach((a,i)=>{const raw=a.at||'',time=Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(raw)?raw:raw.replace(' ','T')+'+09:00')||0;const key=[time,a.excelRow??1000000+i];const old=rank.get(a.questionId);if(!old||key[0]>old[0]||(key[0]===old[0]&&key[1]>=old[1])){rank.set(a.questionId,key);map.set(a.questionId,a)}});return map}
 function isSolved(a){return !!a&&['解けた','時間はかかったが解けた','時間があれば解けた','理解した'].includes(a.understanding)}
 function feedbackOptions(correct){return correct===true?['解けた','時間があれば解けた']:['読み間違え','計算間違え','誤選択','分からなかった']}
 function stats(items,last){const total=items.length,started=items.filter(q=>last.has(q.id)).length,green=items.filter(q=>isSolved(last.get(q.id))).length,lightGreen=items.filter(q=>['時間があれば解けた','時間はかかったが解けた'].includes(last.get(q.id)?.understanding)).length,darkGreen=green-lightGreen,red=started-green;return {total,started,green,lightGreen,darkGreen,red,percent:total?100*started/total:0,greenPercent:total?100*green/total:0,darkGreenPercent:total?100*darkGreen/total:0,lightGreenPercent:total?100*lightGreen/total:0,redPercent:total?100*red/total:0}}
 root.StudyProgress={latest,stats,isSolved,feedbackOptions};
})(globalThis);
