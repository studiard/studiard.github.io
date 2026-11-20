(function(root){
 function classify(ms,target){return ms<=target*1000?'解けた':'時間はかかったが解けた'}
 function reading(ms,target){return {remaining:Math.max(0,Math.ceil(target-ms/1000)),overrun:Math.max(0,Math.floor(ms/1000-target))}}
 root.PracticeClock={classify,reading};
})(globalThis);
