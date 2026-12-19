import { rewriteTone } from './tone.js';
import { createBrowserCorrector } from './browser-ai.js';
import { offlineReady, hasCachedModel, prepareModelFiles } from './offline.js';

const $ = (selector) => document.querySelector(selector);
const editor = $("#editor");
const suggestionsEl = $("#suggestions");
const statusText = $("#status-text");
const statusDot = $("#status-dot");
const toast = $("#toast");
const fileMode = location.protocol === 'file:';
// Some browsers deny storage for local files or in private browsing.
const memoryStorage = new Map();
const storage = {
  getItem(key){try{return localStorage.getItem(key);}catch{return memoryStorage.get(key)??null;}},
  setItem(key,value){try{localStorage.setItem(key,value);}catch{memoryStorage.set(key,String(value));}},
  removeItem(key){try{localStorage.removeItem(key);}catch{memoryStorage.delete(key);}}
};
const SAMPLE = "I’m workng on a project for my college. It help me improve my writing skills and also build a useful tool.";
const FALLBACK_RULES = [
  [/\bnt\b/gi,"not","Spelling","Possible typo: “nt” is usually meant to be “not.”"],
  [/\bkinf\b/gi,"kind","Spelling","Possible spelling mistake."],
  [/\bworkng\b/gi,"working","Spelling","Possible spelling mistake."],
  [/\bprorply\b/gi,"properly","Spelling","Possible spelling mistake."],
  [/\bproprly\b/gi,"properly","Spelling","Possible spelling mistake."],
  [/\bgrammer\b/gi,"grammar","Spelling","The correct spelling is “grammar.”"],
  [/\bgramartical\b/gi,"grammatical","Spelling","The correct spelling is “grammatical.”"],
  [/\bgramatical\b/gi,"grammatical","Spelling","The correct spelling is “grammatical.”"],
  [/\bteh\b/gi,"the","Spelling","Possible spelling mistake."],
  [/\brecieve\b/gi,"receive","Spelling","Possible spelling mistake."],
  [/\bseperate\b/gi,"separate","Spelling","Possible spelling mistake."],
  [/\bdefinately\b/gi,"definitely","Spelling","Possible spelling mistake."],
  [/\bbecuase\b/gi,"because","Spelling","Possible spelling mistake."],
  [/\boccured\b/gi,"occurred","Spelling","Possible spelling mistake."],
  [/\badress\b/gi,"address","Spelling","Possible spelling mistake."],
  [/\b(it)\s+(help)\b/gi,"$1 helps","Grammar","Use “helps” to match the subject “it” (third person singular)."],
  [/\b(he|she)\s+(have)\b/gi,"$1 has","Grammar","Use “has” with a third person singular subject."],
  [/\b(they|we)\s+(is)\b/gi,"$1 are","Grammar","Use “are” with this subject."],
  [/\b(i)\s+(has)\b/gi,"$1 have","Grammar","Use “have” with the subject “I”."],
];
// These phrases need surrounding words to distinguish a typo from valid usage.
const CONTEXT_RULES = [
  {pattern:/\b(there\s+(?:is|was)\s+no)\s+so(?=\s*(?:[.,!?;:]|$))/gi, replacement:'$1',
    message:'“So” cannot finish this phrase. Remove it and add the noun you mean after “there is no”.'},
  {pattern:/\b(there\s+(?:is|was)\s+no)\s+so(?=\s+(?:thing|person|place)\b)/gi, replacement:'$1 such',
    message:'Use “such” before a noun in “there is no such thing.” “So” usually modifies an adjective or adverb.'},
  {pattern:/\b(there\s+(?:is|was)\s+no)\s+so(?=\s+(?:good|bad|hope|reason|life|love)\b)/gi, replacement:'$1',
    message:'“So” does not fit after “there is no” here. Remove it, or use “such” with a suitable noun.'},
  {pattern:/\bat\s+that,(?=\s*(?:there|it|he|she|they|we|i)\b)/gi, replacement:()=> 'that',
    context:prefix=>/\b(?:say|saying|said|think|thinking)\s*$/i.test(prefix),
    message:'Use “that” to introduce the clause here, without the comma.'},
  {pattern:/\b(there)\s+i\s+(no)\b/gi, replacement:'$1 is $2',
    message:'Use “there is no” to say that something does not exist.'},
  {pattern:/\bint\s+his\b/gi, replacement:'in this',
    message:'“In this” fits this phrase. Check the two words together.'},
];
let settings = readSettings();
let linter = null;
let engineReady = false;
let engineLoading = false;
let engineFailure = false;
let enginePromise = null;
let checked = new Set();
let ignored = new Set();
let issues = [];
let activeIssue = 0;
let toastTimer;
let checkGeneration = 0;
let aiRunning = false;
let preparingOffline = false;
let lastProgress = -1;
let liveTimer;
let liveGeneration = 0;
let toneGeneration = 0;
let toneBusy = false;
let toneCaret = null;
const editorHistory=[];
let historyIndex=-1;
const browserCorrector = createBrowserCorrector(({ progress }) => {
  const step = Math.floor(Number(progress) / 10) * 10;
  if (aiRunning && Number.isFinite(step) && step !== lastProgress) {
    lastProgress = step;
    setStatus(`Downloading AI model · ${step}%`, 'checking');
  }
});
let modelPreparation=null;
let preparationFailed=false;

function prepareModels(){
  if(fileMode){
    $('#model-status').dataset.state='ready';
    $('#model-status-text').textContent='Local file mode · basic writing checks ready';
    $('#retry-models').hidden=true;
    $('#file-help').hidden=false;
    $('.ai-disclosure').hidden=true;
    return Promise.resolve(false);
  }
  if(modelPreparation)return modelPreparation;
  const banner=$('#model-status'), label=$('#model-status-text'), retry=$('#retry-models');
  banner.dataset.state='loading';retry.hidden=true;preparationFailed=false;
  modelPreparation=(async()=>{
    const failures=[];
    label.textContent='Preparing the local grammar checker…';
    const checker=Promise.race([initializeHarper().then(()=>engineReady),new Promise(resolve=>setTimeout(()=>resolve(false),60000))]);
    const offlineAvailable=await offlineReady;
    try{
      await prepareModelFiles((done,total)=>{label.textContent=`Preparing proofreading files · ${done} of ${total}`;});
    }catch(error){failures.push('proofreading files');console.info('Could not prepare proofreading files:',error);}
    if(!await checker)failures.push('grammar checker');
    if(offlineAvailable&&!await hasCachedModel())failures.push('offline model storage');
    preparationFailed=failures.length>0;
    banner.dataset.state=preparationFailed?'error':'ready';
    label.textContent=preparationFailed?`Could not prepare ${failures.join(', ')}. Check available storage and retry.`:
      offlineAvailable?'Local writing models are ready.':'Models are ready for this session. Offline storage is unavailable.';
    retry.hidden=!preparationFailed;
    return !preparationFailed;
  })().finally(()=>{modelPreparation=null;});
  return modelPreparation;
}

function readSettings(){
  try{const saved=JSON.parse(storage.getItem("writebetter-settings")||"{}");return {...saved,engine:saved.engine||"harper",ollamaUrl:saved.ollamaUrl||"http://localhost:11434",ollamaModel:saved.ollamaModel||"qwen2.5:3b",autoCheck:saved.autoCheck!==false,rememberDraft:saved.rememberDraft!==false,dialect:saved.dialect||"US"};}catch{return {engine:"harper",ollamaUrl:"http://localhost:11434",ollamaModel:"qwen2.5:3b",autoCheck:true,rememberDraft:true,dialect:"US"};}
}
function saveSettings(){storage.setItem("writebetter-settings",JSON.stringify(settings));}
function setStatus(text,state="success"){statusText.textContent=text;statusDot.className=`status-dot ${state}`;}
function showToast(message){toast.textContent=message;toast.classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove("show"),2300);}
function getText(){return editor.textContent.replace(/\r/g,"");}
function countWords(text){const matches=text.trim().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu);return matches?matches.length:0;}
function updateCount(){const n=countWords(getText());$("#word-count").textContent=`${n} ${n===1?"word":"words"}`;}
function editorSelection(){
  const selection=window.getSelection();
  if(!selection?.rangeCount||!editor.contains(selection.anchorNode)||!editor.contains(selection.focusNode))return null;
  const range=selection.getRangeAt(0),prefix=document.createRange();
  prefix.selectNodeContents(editor);prefix.setEnd(range.startContainer,range.startOffset);
  const start=prefix.toString().length;
  return {start,end:start+range.toString().length};
}
function historyButtons(){
  $('#undo-btn').disabled=historyIndex<=0;
  $('#redo-btn').disabled=historyIndex>=editorHistory.length-1;
}
function updateToolbar(){
  const selection=window.getSelection();
  if(!selection?.anchorNode||!editor.contains(selection.anchorNode))return;
  for(const button of document.querySelectorAll('[data-command]')){
    let active=false;
    try{active=document.queryCommandState(button.dataset.command);}catch{}
    button.classList.toggle('is-on',active);button.setAttribute('aria-pressed',String(active));
  }
  let block='';
  try{block=String(document.queryCommandValue('formatBlock')).toLowerCase().replace(/[<>]/g,'');}catch{}
  $('#block-format').value=['h2','h3'].includes(block)?block:'p';
}
function formatBlock(style){
  editor.focus();
  const selection=editorSelection();
  const anchor=window.getSelection()?.anchorNode;
  const element=anchor?.nodeType===Node.ELEMENT_NODE?anchor:anchor?.parentElement;
  const list=element?.closest('ul,ol');
  if(list&&editor.contains(list))document.execCommand(list.tagName==='UL'?'insertUnorderedList':'insertOrderedList');
  document.execCommand('formatBlock',false,style);
  // Browsers can wrap an entire list in a heading. Move the heading
  // inside each list item so the document keeps valid block structure.
  let normalized=false;
  for(const list of editor.querySelectorAll('h2 > ul, h2 > ol, h3 > ul, h3 > ol')){
    const heading=list.parentElement,tag=heading.tagName.toLowerCase();
    heading.before(list);
    for(const item of list.children){
      if(item.tagName!=='LI')continue;
      const block=document.createElement(tag);
      for(const child of [...item.childNodes]){
        if(child.nodeType===Node.ELEMENT_NODE&&['UL','OL'].includes(child.tagName))continue;
        block.append(child);
      }
      item.prepend(block);
    }
    if(heading.childNodes.length)heading.replaceWith(...heading.childNodes);
    else heading.remove();
    normalized=true;
  }
  if(normalized&&selection)selectEditorOffsets(selection);
  inputChanged();updateToolbar();
}
function selectEditorOffsets(offsets){
  const selection=window.getSelection(),range=document.createRange();
  const start=findTextPosition(offsets.start,false),end=findTextPosition(offsets.end,false);
  if(start&&end){range.setStart(start.node,start.offset);range.setEnd(end.node,end.offset);}
  else {range.selectNodeContents(editor);range.collapse(false);}
  selection.removeAllRanges();selection.addRange(range);
}
function recordHistory(){
  const snapshot={html:editor.innerHTML,selection:editorSelection()};
  if(editorHistory[historyIndex]?.html===snapshot.html){historyButtons();return;}
  editorHistory.splice(historyIndex+1);
  editorHistory.push(snapshot);
  if(editorHistory.length>100)editorHistory.shift();
  historyIndex=editorHistory.length-1;historyButtons();
}
function restoreHistory(direction){
  const next=historyIndex+direction;
  if(next<0||next>=editorHistory.length)return;
  historyIndex=next;
  const snapshot=editorHistory[next];editor.innerHTML=snapshot.html;editor.focus();
  const selection=window.getSelection(),range=document.createRange();
  const start=findTextPosition(snapshot.selection?.start??getText().length,false);
  const end=findTextPosition(snapshot.selection?.end??getText().length,false);
  if(start&&end){range.setStart(start.node,start.offset);range.setEnd(end.node,end.offset);}
  else {range.selectNodeContents(editor);range.collapse(false);}
  selection.removeAllRanges();selection.addRange(range);
  inputChanged(false);historyButtons();
}
function renderEmpty(title="Your writing, at a glance",message="Finish a sentence and your suggestions will appear here. You’re always in control of what changes."){
  suggestionsEl.innerHTML=`<div class="empty-state"><div class="empty-icon"><svg viewBox="0 0 24 24"><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/></svg></div><h3>${escapeHTML(title)}</h3><p>${escapeHTML(message)}</p><button class="sample-link" id="sample-btn">Try a sample <span>→</span></button></div>`;
  $("#sample-btn").addEventListener("click",loadSample);
}
function escapeHTML(value){return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function releaseIssue(issue){if(issue.lint){try{issue.suggestion?.free?.();issue.lint.free?.();}catch{}}}
function clearIssues(){issues.forEach(releaseIssue);issues=[];activeIssue=0;updateHighlights();renderEmpty();updateNavigation();}
function updateNavigation(){const has=issues.length>0;$("#suggestion-position").textContent=has?`${activeIssue+1} of ${issues.length}`:"";$("#prev-suggestion").hidden=!has||issues.length<2;$("#next-suggestion").hidden=!has||issues.length<2;}
function renderIssues(){
  updateHighlights();
  activeIssue=Math.max(0,Math.min(activeIssue,issues.length-1));
  if(!issues.length){renderEmpty("All caught up", "Keep writing. Suggestions appear automatically after a short pause.");$("#review-subtitle").textContent="Looking good so far";updateNavigation();return;}
  const item=issues[activeIssue];
  const tag=item.kind==='Tone'?'Tone':item.kind==="Browser AI"?"AI":(item.kind||"Grammar").toLowerCase().includes("spell")?"Spelling":"Grammar";
  $("#review-subtitle").textContent=`${issues.length} ${issues.length===1?"suggestion":"suggestions"} to review`;
  suggestionsEl.innerHTML=`<article class="suggestion-item"><div class="suggestion-meta"><span class="suggestion-tag ${tag.toLowerCase()}">${escapeHTML(tag)}</span><span class="suggestion-ordinal">${activeIssue+1} / ${issues.length}</span></div><p class="suggestion-sentence">${escapeHTML(item.sentence)}</p><div class="suggestion-change"><span class="before">${escapeHTML(item.before)}</span><span class="arrow">→</span><span class="after">${escapeHTML(item.after)}</span></div><p class="suggestion-message">${escapeHTML(item.message||"Consider this change for clarity.")}</p><div class="suggestion-actions"><button class="primary-button" id="accept-issue"><span>✓</span> Accept</button><button class="secondary-button" id="ignore-issue"><span>×</span> Ignore</button></div></article>`;
  $("#accept-issue").addEventListener("click",()=>acceptIssue(item));
  $("#ignore-issue").addEventListener("click",()=>ignoreIssue(item));
  updateNavigation();
}
function moveIssue(delta){if(!issues.length)return;activeIssue=(activeIssue+delta+issues.length)%issues.length;renderIssues();}

// Harper is downloaded as a pinned WebAssembly asset on the first visit. The linter itself
// runs in a worker, so checking never occupies the editor's main thread.
function initializeHarper(){
  if(fileMode)return Promise.resolve();
  if(engineReady)return Promise.resolve();
  if(enginePromise)return enginePromise;
  engineLoading=true;setStatus("Loading private checker…","checking");
  enginePromise=(async()=>{try{
    const [{WorkerLinter,Dialect},{binary}]=await Promise.all([
      import('./vendor/harper/index.js'),
      import('./vendor/harper/binary.js')
    ]);
    const dialect={US:Dialect.American,GB:Dialect.British,CA:Dialect.Canadian,AU:Dialect.Australian,IN:Dialect.Indian}[settings.dialect]??Dialect.American;
    linter=new WorkerLinter({binary,dialect});
    await linter.setup();engineReady=true;engineFailure=false;
    if(settings.engine==="harper")setStatus("Harper is ready · checked here","success");
  }catch(error){engineFailure=true;console.info("Harper could not load; using the built-in local checks.",error);if(settings.engine==="harper")setStatus("Offline checks ready · basic rules","success");}
  finally{engineLoading=false;if(!engineReady)enginePromise=null;}})();
  return enginePromise;
}

function detectSentences(text){
  const results=[];let start=0;
  const abbreviations=new Set(["mr.","mrs.","ms.","dr.","prof.","sr.","jr.","st.","vs.","etc.","e.g.","i.e.","u.s.","u.k."]);
  for(let i=0;i<text.length;i++){
    const ch=text[i];let boundary=false,end=i+1;
    if(ch==="\n"){boundary=true;end=i;}
    else if(ch==="?"||ch==="!"){
      while(text[end]==="?"||text[end]==="!")end++;
      boundary=end===text.length||/\s|["'”’»)]/.test(text[end]||" ");
    }else if(ch==="."){
      if(/\d/.test(text[i-1]||"")&&/\d/.test(text[i+1]||""))continue;
      const left=text.slice(Math.max(start,i-8),i+1).toLowerCase();
      const word=left.match(/(?:[a-z]\.){2,}$|[a-z]+\.$/)?.[0];
      if(word&&abbreviations.has(word))continue;
      if(word&&/\b(?:[a-z]\.)$/.test(word)&&/[A-Z]/.test(text[i-1]||""))continue;
      while(text[end]==="."||text[end]==="?"||text[end]==="!")end++;
      boundary=end===text.length||/\s|["'”’»)]/.test(text[end]||" ");
    }
    if(boundary){const raw=text.slice(start,end);const leading=raw.match(/^\s*/)?.[0].length||0;const sentence=raw.trim();if(sentence.length>1){const a=start+leading;const key=`${a}:${sentence}`;results.push({start:a,end:a+sentence.length,sentence,key});}start=end;while(/\s/.test(text[start]||"")&&text[start]!=="\n")start++;if(text[start]==="\n")start++;i=Math.max(i,end-1);}
  }
  return results;
}
function scalarToUtf16(text,index){return Array.from(text).slice(0,index).join("").length;}
function sentenceKey(item){return `${item.start}:${item.sentence}`;}
function simpleCheck(sentence,item){
  const out=[];
  for(const [pattern,replacement,kind,message] of FALLBACK_RULES){for(const match of sentence.matchAll(new RegExp(pattern.source,pattern.flags.includes("g")?pattern.flags:pattern.flags+"g"))){const before=match[0];const after=before.replace(pattern,replacement);if(before!==after){const at=match.index??0;out.push({start:item.start+at,end:item.start+at+before.length,before,after,sentence,item,message,kind,key:item.key});}}}
  return [...contextCheck(sentence,item),...out];
}
function contextCheck(sentence,item){
  const out=[];
  for(const rule of CONTEXT_RULES){
    for(const match of sentence.matchAll(rule.pattern)){
      const at=match.index??0;
      if(rule.context&&!rule.context(sentence.slice(0,at)))continue;
      const before=match[0],after=typeof rule.replacement==='function'?rule.replacement(match):rule.replacement.replace(/\$(\d+)/g,(_,index)=>match[Number(index)]??'');
      if(before!==after)out.push({start:item.start+at,end:item.start+at+before.length,before,after,sentence,item,message:rule.message,kind:'Grammar',contextual:true,key:`context:${item.start+at}:${before}`});
    }
  }
  return out;
}
function applyContextCorrections(sentence,item){
  let result=sentence;
  for(const issue of contextCheck(sentence,item).sort((a,b)=>b.start-a.start)){
    const start=issue.start-item.start,end=issue.end-item.start;
    result=result.slice(0,start)+issue.after+result.slice(end);
  }
  return result;
}
async function checkHarper(sentence,item){
  await initializeHarper();if(!engineReady)return simpleCheck(sentence,item);
  const lintList=await linter.lint(sentence,{language:"plaintext"});const out=[];
  for(const lint of lintList){const span=lint.span();const s=scalarToUtf16(sentence,span.start);const e=scalarToUtf16(sentence,span.end);const options=lint.suggestions();const suggestion=options[0];if(!suggestion){lint.free?.();continue;}const before=sentence.slice(s,e);const after=suggestion.get_replacement_text();out.push({start:item.start+s,end:item.start+e,before,after,sentence,item,message:lint.message(),kind:lint.lint_kind_pretty(),key:item.key,lint,suggestion,source:sentence});}
  const fallback=simpleCheck(sentence,item);
  for(const candidate of fallback){
    if(candidate.contextual){
      for(let i=out.length-1;i>=0;i--){
        if(out[i].start<candidate.end&&out[i].end>candidate.start){releaseIssue(out[i]);out.splice(i,1);}
      }
      out.push(candidate);continue;
    }
    const exactIndex=out.findIndex(existing=>existing.start===candidate.start&&existing.end===candidate.end);
    if(exactIndex>=0){
      if(out[exactIndex].after!==candidate.after){releaseIssue(out[exactIndex]);out[exactIndex]=candidate;}
      continue;
    }
    if(!out.some(existing=>existing.start<candidate.end&&existing.end>candidate.start))out.push(candidate);
  }
  return out;
}
async function checkOllama(sentence,item){
  const base=localOllamaOrigin(settings.ollamaUrl);
  if(!base)throw new Error('Ollama must use a loopback address on this device.');
  const prompt=`Proofread this single English sentence. Preserve its meaning and voice. Return only JSON with the keys corrected (full corrected sentence) and explanation (brief reason). If no change is needed, set corrected to the original sentence.\nSentence: ${JSON.stringify(sentence)}`;
  const response=await fetch(`${base}/api/chat`,{method:"POST",redirect:"error",headers:{"Content-Type":"application/json"},body:JSON.stringify({model:settings.ollamaModel,stream:false,format:"json",options:{temperature:0},messages:[{role:"user",content:prompt}]})});
  if(!response.ok)throw new Error(`Ollama returned ${response.status}.`);
  const data=await response.json();const parsed=JSON.parse(data.message?.content||"{}");const corrected=String(parsed.corrected||sentence).trim();if(corrected===sentence)return [];
  return [{start:item.start,end:item.end,before:sentence,after:corrected,sentence,item,message:parsed.explanation||"Suggested by your local AI model.",kind:"Local AI",key:item.key,wholeSentence:true}];
}
function localOllamaOrigin(value){
  try{
    const url=new URL(value);
    if(!['http:','https:'].includes(url.protocol)||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password)return null;
    return url.origin;
  }catch{return null;}
}
async function checkSentence(item,generation=checkGeneration){
  if(generation!==checkGeneration||checked.has(item.key)||ignored.has(item.key))return;
  checked.add(item.key);
  if(settings.engine==="ollama"){
    setStatus("Checking with your local model…","checking");
    try{const found=await checkOllama(item.sentence,item);if(generation===checkGeneration&&isCurrent(item))issues.push(...found);}
    catch(error){setStatus("Local model not available","error");showToast("Couldn’t reach your local model. Check Settings and try again.");console.info(error);return;}
  }else{
    setStatus("Checking this sentence…","checking");
    try{const found=await checkHarper(item.sentence,item);if(generation===checkGeneration&&isCurrent(item))issues.push(...found);}
    catch(error){console.info("Harper check failed; using built-in rules.",error);if(generation===checkGeneration&&isCurrent(item))issues.push(...simpleCheck(item.sentence,item));}
  }
  if(generation!==checkGeneration)return;
  if(!issues.length){setStatus("No suggestions for that sentence","success");}
  else{setStatus("Suggestions ready to review","success");}
  activeIssue=Math.max(0,issues.length-1);renderIssues();
}
function isCurrent(item){return getText().slice(item.start,item.end)===item.sentence;}
function isIssueCurrent(issue){return getText().slice(issue.start,issue.end)===issue.before;}
let queue=Promise.resolve();
function processBoundaries(){
  scheduleLiveCheck();
}
function issueSignature(issue){return `${issue.start}:${issue.end}:${issue.before}:${issue.after}`;}
function scheduleLiveCheck(delay=650){
  clearTimeout(liveTimer);const generation=++liveGeneration;
  if(!settings.autoCheck||aiRunning)return;
  liveTimer=setTimeout(()=>runLiveCheck(generation),delay);
}
function cancelLiveCheck(){clearTimeout(liveTimer);liveGeneration++;}
async function runLiveCheck(generation){
  const source=getText(), found=[];
  if(!source.trim()){if(generation===liveGeneration)clearIssues();return;}
  // Show local rules immediately while the larger checker loads.
  const immediate=aiChunks(source).flatMap(chunk=>simpleCheck(chunk.sentence,{...chunk,key:`live:${chunk.start}:${chunk.sentence}`}))
    .filter(issue=>!ignored.has(issueSignature(issue)));
  if(immediate.length&&generation===liveGeneration){
    clearIssues();issues=immediate;activeIssue=0;renderIssues();
  }
  setStatus('Checking your writing…','checking');
  try{
    for(const chunk of aiChunks(source)){
      const item={...chunk,key:`live:${chunk.start}:${chunk.sentence}`,forced:false};
      let results;
      try{results=await checkHarper(item.sentence,item);}catch{results=simpleCheck(item.sentence,item);}
      if(generation!==liveGeneration||source!==getText()){results.forEach(releaseIssue);found.forEach(releaseIssue);return;}
      for(const issue of results){
        if(ignored.has(issueSignature(issue))||issue.before===issue.after){releaseIssue(issue);continue;}
        found.push(issue);
      }
    }
    if(generation!==liveGeneration){found.forEach(releaseIssue);return;}
    const previous=issues[activeIssue]&&issueSignature(issues[activeIssue]);
    issues.forEach(releaseIssue);issues=found.sort((a,b)=>a.start-b.start||a.end-b.end);
    activeIssue=Math.max(0,issues.findIndex(issue=>issueSignature(issue)===previous));
    renderIssues();setStatus(issues.length?'Suggestions ready to review':'No suggestions found','success');
  }catch(error){found.forEach(releaseIssue);console.info('Live check failed:',error);setStatus('Live check unavailable · try Recheck all','error');}
}
function paragraphItems(text){
  const items=[];let offset=0;
  for(const paragraph of text.split("\n")){const leading=paragraph.match(/^\s*/)?.[0].length||0;const sentence=paragraph.trim();if(sentence.length>1){const start=offset+leading;items.push({start,end:start+sentence.length,sentence,key:`paragraph:${start}:${sentence}`,forced:true});}offset+=paragraph.length+1;}
  return items;
}
// Limit each model input so long documents fit the model's context window.
function aiChunks(text){
  const chunks=[];
  for(const paragraph of paragraphItems(text)){
    let offset=0;
    while(offset<paragraph.sentence.length){
      const remaining=paragraph.sentence.slice(offset);
      let size=Math.min(320,remaining.length);
      if(size<remaining.length){
        const window=remaining.slice(0,size);
        const boundary=[...window.matchAll(/[.!?](?=\s)/g)].at(-1);
        const space=window.lastIndexOf(' ');
        size=boundary&&boundary.index>140?boundary.index+1:space>0?space:size;
      }
      const raw=remaining.slice(0,size), leading=raw.match(/^\s*/)[0].length, sentence=raw.trim();
      if(sentence.length>1){const start=paragraph.start+offset+leading;chunks.push({start,end:start+sentence.length,sentence,key:`ai:${start}:${sentence}`,forced:true});}
      offset+=size;
      while(/\s/.test(paragraph.sentence[offset]||'')&&offset<paragraph.sentence.length)offset++;
    }
  }
  return chunks;
}
function resetAIControls(){
  aiRunning=false;lastProgress=-1;
  $("#ai-proofread").innerHTML='<span aria-hidden="true">✦</span> AI proofread';
  $("#recheck-btn").disabled=false;
}
function stopAIReview(){
  if(!aiRunning)return;
  checkGeneration++;browserCorrector.stop();clearIssues();checked.clear();resetAIControls();
  setStatus('AI review stopped','success');
  if(settings.autoCheck)processBoundaries();
}
function plausibleCorrection(before,after){
  if(!after||after===before||after.length<before.length*.55||after.length>before.length*1.65)return false;
  const words=s=>(s.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]);
  const original=words(before), revised=new Set(words(after));
  return original.length>0&&original.filter(word=>revised.has(word)).length/original.length>=.55;
}
async function runAIReview(){
  if(fileMode){
    $('#file-help').hidden=false;
    $('#file-help').scrollIntoView({block:'nearest'});
    setStatus('Open Start WriteBetter.cmd for full AI proofreading.','error');
    return;
  }
  if(aiRunning){stopAIReview();return;}
  if(preparingOffline){showToast('Offline files are being prepared. Try again when it finishes.');return;}
  if(toneBusy)resetTone();
  const source=getText();
  if(!source.trim()){setStatus('Write something first, then use AI proofread.','error');editor.focus();return;}
  const chunks=aiChunks(source);
  if(!chunks.length)return;
  cancelLiveCheck();const generation=++checkGeneration;
  aiRunning=true;lastProgress=-1;clearIssues();checked.clear();ignored.clear();
  // Show contextual corrections even if the model leaves a phrase unchanged.
  for(const item of chunks)issues.push(...contextCheck(item.sentence,item));
  $("#recheck-btn").disabled=true;
  $("#ai-proofread").textContent='Stop AI review';
  setStatus('Loading the browser AI model…','checking');
  try{
    await offlineReady;
    if(modelPreparation)await modelPreparation;
    if(generation!==checkGeneration)return;
    for(let i=0;i<chunks.length;i++){
      const item=chunks[i];
      const modelInput=applyContextCorrections(item.sentence,item);
      const output=(await browserCorrector.correct(modelInput)).trim();
      const corrected=applyContextCorrections(output,{...item,start:0});
      if(generation!==checkGeneration||getText()!==source)return;
      if(plausibleCorrection(modelInput,corrected))issues.push({start:item.start,end:item.end,before:item.sentence,after:corrected,sentence:item.sentence,item,key:item.key,kind:'Browser AI',message:'Suggested by the on-device grammar model and context checks. Review the wording before accepting.',wholeSentence:true});
      setStatus(`AI review · ${i+1} of ${chunks.length} sections`,'checking');
    }
    activeIssue=0;
    for(const sentence of detectSentences(source))checked.add(sentence.key);
    renderIssues();setStatus(issues.length?`${issues.length} AI ${issues.length===1?'suggestion':'suggestions'} ready to review`:'AI review complete · no suggestions','success');
  }catch(error){
    if(generation!==checkGeneration)return;
    browserCorrector.stop();
    console.info('Browser AI review failed:',error);
    if(issues.length){activeIssue=0;renderIssues();setStatus('Context suggestions ready · AI model unavailable','error');}
    else setStatus('AI unavailable · use Recheck all for local rules','error');
    showToast('AI could not finish. Local context suggestions are still available if found.');
  }finally{
    if(generation===checkGeneration)resetAIControls();
  }
}
async function prepareOfflineFiles(){
  if(fileMode){$('#offline-status').textContent='Open Start WriteBetter.cmd to enable browser AI and offline installation.';return;}
  if(aiRunning||preparingOffline||toneBusy)return;
  const button=$("#prepare-offline"), status=$("#offline-status");
  preparingOffline=true;button.disabled=true;status.textContent='Preparing offline files. Keep this tab open…';
  try{
    if(!await offlineReady)throw new Error('Offline storage requires HTTPS or localhost and a supported browser.');
    if(!await prepareModels())throw new Error('Some models could not be prepared. Check your connection and retry.');
    status.textContent='Offline files prepared on this browser. You can now try it without a connection.';
  }catch(error){
    status.textContent=error.message||'Offline setup failed. Check your connection and try again.';
  }finally{
    preparingOffline=false;button.disabled=false;
  }
}
function recheckAll(){
  if(aiRunning)return;
  if(toneBusy)resetTone();
  cancelLiveCheck();
  const text=getText();
  if(!text.trim()){setStatus("Write something first, then recheck it.","error");editor.focus();return;}
  checkGeneration++;const generation=checkGeneration;
  clearIssues();checked.clear();ignored.clear();
  for(const item of detectSentences(text))checked.add(item.key);
  const paragraphs=paragraphItems(text);
  $("#recheck-btn").disabled=true;
  setStatus("Rechecking every paragraph…","checking");
  queue=Promise.resolve();
  for(const item of paragraphs)queue=queue.then(()=>checkSentence(item,generation));
  queue=queue.then(()=>{if(generation!==checkGeneration)return;$("#recheck-btn").disabled=false;setStatus(issues.length?`${issues.length} suggestions ready to review`:"No suggestions found","success");renderIssues();});
}
function recheckParagraphAfterAccept(previousItem){
  const text=getText();const lineStart=text.lastIndexOf("\n",Math.max(0,previousItem.start-1))+1;let lineEnd=text.indexOf("\n",previousItem.start);if(lineEnd<0)lineEnd=text.length;
  const paragraph=text.slice(lineStart,lineEnd);const leading=paragraph.match(/^\s*/)?.[0].length||0;const sentence=paragraph.trim();if(sentence.length<2)return;
  const start=lineStart+leading;const item={start,end:start+sentence.length,sentence,key:`paragraph:${start}:${sentence}`,forced:true};
  for(const completed of detectSentences(text))checked.add(completed.key);
  queue=queue.then(()=>checkSentence(item,checkGeneration));
}
function findTextRange(start,end){
  const startPoint=findTextPosition(start,true);const endPoint=findTextPosition(end,false);
  if(!startPoint||!endPoint)return null;
  const range=document.createRange();range.setStart(startPoint.node,startPoint.offset);range.setEnd(endPoint.node,endPoint.offset);return range;
}
function updateHighlights(){
  if(!globalThis.CSS?.highlights||typeof Highlight==='undefined')return;
  const spelling=new Highlight(), grammar=new Highlight();
  for(const issue of issues){
    if(issue.kind==='Tone')continue;
    if(!isIssueCurrent(issue))continue;
    const end=issue.end>issue.start?issue.end:Math.min(getText().length,issue.start+1);
    const range=findTextRange(issue.start,end);
    if(!range||range.collapsed)continue;
    (String(issue.kind).toLowerCase().includes('spell')?spelling:grammar).add(range);
  }
  CSS.highlights.set('wb-spelling',spelling);CSS.highlights.set('wb-grammar',grammar);
}
function toneSentence(){
  const text=getText(), sentences=[];
  for(const paragraph of paragraphItems(text)){
    const completed=detectSentences(paragraph.sentence);
    let end=0;
    for(const part of completed){
      sentences.push({start:paragraph.start+part.start,end:paragraph.start+part.end,sentence:part.sentence});
      end=part.end;
    }
    const rest=paragraph.sentence.slice(end), leading=rest.match(/^\s*/)[0].length, sentence=rest.trim();
    if(sentence)sentences.push({start:paragraph.start+end+leading,end:paragraph.start+end+leading+sentence.length,sentence});
  }
  if(!sentences.length)return null;
  if(toneCaret===null)return sentences.at(-1);
  return sentences.find(s=>toneCaret>=s.start&&toneCaret<=s.end)||
    [...sentences].reverse().find(s=>s.start<=toneCaret)||sentences[0];
}
function rememberToneCaret(){
  const selection=window.getSelection();
  if(!selection?.focusNode||!editor.contains(selection.focusNode))return;
  const range=document.createRange();range.selectNodeContents(editor);
  range.setEnd(selection.focusNode,selection.focusOffset);toneCaret=range.toString().length;
}
function resetTone(){
  toneGeneration++;toneBusy=false;
  document.querySelectorAll('[data-tone]').forEach(button=>button.disabled=false);
}
async function requestTone(tone){
  if(toneBusy)return;
  if(aiRunning||preparingOffline){$('#tone-status').textContent='Wait for the current AI review to finish.';return;}
  const selected=toneSentence(), status=$('#tone-status');
  if(!selected){status.textContent='Write a sentence first.';return;}
  const generation=++toneGeneration, source=getText();
  const item={...selected,key:`tone:${selected.start}:${selected.sentence}`,forced:false};
  cancelLiveCheck();toneBusy=true;document.querySelectorAll('[data-tone]').forEach(button=>button.disabled=true);
  status.textContent=`Checking the selected sentence for ${tone} tone…`;
  try{
    // Show known contextual errors immediately, even while the checker loads.
    const contextual=contextCheck(item.sentence,item);
    if(contextual.length){
      clearIssues();issues=contextual;activeIssue=0;renderIssues();
      status.textContent='Correct the highlighted sentence first, then choose a tone.';return;
    }
    const problems=await checkHarper(item.sentence,item).catch(()=>simpleCheck(item.sentence,item));
    if(generation!==toneGeneration||getText()!==source){problems.forEach(releaseIssue);return;}
    if(problems.length){
      cancelLiveCheck();clearIssues();issues=problems;activeIssue=0;renderIssues();
      status.textContent='Correct the highlighted sentence first, then choose a tone.';return;
    }
    const result=rewriteTone(item.sentence,tone);
    if(!result){status.textContent='No safe phrasing change found for this sentence in this tone.';return;}
    const revisedItem={start:0,end:result.length,sentence:result,key:'tone-check'};
    const revised=await checkHarper(result,revisedItem).catch(()=>simpleCheck(result,revisedItem));
    const valid=!revised.length;revised.forEach(releaseIssue);
    if(generation!==toneGeneration||getText()!==source)return;
    if(!valid){status.textContent='The rewrite needs a grammar check. Try another tone.';return;}
    cancelLiveCheck();clearIssues();
    issues=[{start:item.start,end:item.end,before:item.sentence,after:result,sentence:item.sentence,item,key:item.key,kind:'Tone',message:`${tone[0].toUpperCase()+tone.slice(1)} wording. Accept to replace this sentence.`,wholeSentence:true}];
    activeIssue=0;renderIssues();status.textContent='Tone suggestion is ready to review.';
  }catch(error){
    if(generation===toneGeneration){status.textContent='Could not check this rewrite. Please try again.';console.info('Tone suggestion failed:',error);}
  }finally{
    if(generation===toneGeneration){toneBusy=false;document.querySelectorAll('[data-tone]').forEach(button=>button.disabled=false);}
  }
}
function selectHighlightedIssue(event){
  if(!issues.length||!window.getSelection()?.isCollapsed)return;
  const point=document.caretPositionFromPoint?.(event.clientX,event.clientY);
  const range=point?null:document.caretRangeFromPoint?.(event.clientX,event.clientY);
  const node=point?.offsetNode||range?.startContainer, offset=point?.offset??range?.startOffset;
  if(!node||!editor.contains(node))return;
  const prefix=document.createRange();prefix.selectNodeContents(editor);prefix.setEnd(node,offset);
  const position=prefix.toString().length;
  const index=issues.findIndex(issue=>position>=issue.start&&position<=issue.end&&isIssueCurrent(issue));
  if(index>=0){activeIssue=index;renderIssues();}
}
function correctedText(source,candidates){
  const chosen=[];
  for(const issue of candidates){
    if(source.slice(issue.start,issue.end)!==issue.before||issue.before===issue.after||ignored.has(issueSignature(issue)))continue;
    if(chosen.some(other=>issue.start<other.end&&issue.end>other.start||issue.start===other.start))continue;
    chosen.push(issue);
  }
  let result=source;
  for(const issue of chosen.sort((a,b)=>b.start-a.start))result=result.slice(0,issue.start)+issue.after+result.slice(issue.end);
  return result;
}
async function copyCorrectedText(){
  const source=getText();if(!source.trim()){showToast('There is no writing to copy yet.');return;}
  const existing=issues.filter(issue=>issue.kind!=='Tone'&&isIssueCurrent(issue)), fresh=[];
  const button=$("#copy-btn");button.disabled=true;
  try{
    for(const chunk of aiChunks(source)){
      const item={...chunk,forced:false};
      try{fresh.push(...await checkHarper(item.sentence,item));}catch{fresh.push(...simpleCheck(item.sentence,item));}
      if(getText()!==source){showToast('Writing changed. Copy again when ready.');return;}
    }
    const result=correctedText(source,[...existing,...fresh]);
    try{await navigator.clipboard.writeText(result);}
    catch{
      const field=document.createElement('textarea');field.value=result;field.style.cssText='position:fixed;left:-9999px;top:0';document.body.append(field);field.select();
      const copied=document.execCommand('copy');field.remove();editor.focus();
      if(!copied)throw new Error('Clipboard unavailable');
    }
    showToast('Corrected text copied.');
  }catch(error){console.info('Copy failed:',error);showToast('Could not copy. Check your browser clipboard permissions.');}
  finally{fresh.forEach(releaseIssue);button.disabled=false;}
}
function findTextPosition(target,preferNext){
  const walker=document.createTreeWalker(editor,NodeFilter.SHOW_TEXT);let node,offset=0,last=null;
  while((node=walker.nextNode())){
    const length=node.nodeValue.length;last=node;
    if(target<offset+length||(!preferNext&&target===offset+length))return {node,offset:Math.max(0,Math.min(length,target-offset))};
    offset+=length;
  }
  if(last&&target===offset)return {node:last,offset:last.nodeValue.length};
  return null;
}
function replaceTextRange(start,end,replacement){
  const previous=getText();if(start<0||end<start||end>previous.length)return false;
  const expected=previous.slice(0,start)+replacement+previous.slice(end);const range=findTextRange(start,end);if(!range)return false;
  range.deleteContents();range.insertNode(document.createTextNode(replacement));editor.normalize();
  if(getText()!==expected){editor.textContent=expected;editor.normalize();}
  const caretPoint=findTextPosition(start+replacement.length,true)||findTextPosition(start+replacement.length,false);
  const selection=window.getSelection();if(caretPoint&&selection){const caret=document.createRange();caret.setStart(caretPoint.node,caretPoint.offset);caret.collapse(true);selection.removeAllRanges();selection.addRange(caret);}
  editor.focus();return getText()===expected;
}
function acceptIssue(item){
  if(!isIssueCurrent(item)){releaseIssue(item);issues=issues.filter(x=>x!==item);showToast("That word changed, so its old suggestion was cleared.");renderIssues();return;}
  applyAccepted(item,item.after);
}
function applyAccepted(item,replacement){
  if(!isIssueCurrent(item)){releaseIssue(item);issues=issues.filter(x=>x!==item);showToast("That part of the sentence changed, so its old suggestion was cleared.");renderIssues();return;}
  const oldKey=item.key;
  if(!replaceTextRange(item.start,item.end,replacement)){setStatus("Couldn’t update that selection. Please try again.","error");return;}
  const delta=replacement.length-(item.end-item.start);
  recordHistory();
  if(item.kind==='Tone')$('#tone-status').textContent='Tone change applied.';
  issues=issues.filter(issue=>{
    if(issue.key===oldKey){if(issue!==item)releaseIssue(issue);return false;}
    if(issue.item.start>=item.end){
      issue.start+=delta;issue.end+=delta;
      issue.item={...issue.item,start:issue.item.start+delta,end:issue.item.end+delta};
      return true;
    }
    if(issue.item.end>item.start){releaseIssue(issue);return false;}
    return true;
  });
  checked.delete(oldKey);ignored.delete(oldKey);
  releaseIssue(item);updateCount();if(settings.rememberDraft)storage.setItem("writebetter-draft",getText());renderIssues();setStatus("Change accepted and applied","success");showToast("Change accepted and applied.");if(item.item.forced)recheckParagraphAfterAccept(item.item);else processBoundaries();
}
function ignoreIssue(item){if(item.kind==='Tone')$('#tone-status').textContent='Tone suggestion ignored.';ignored.add(issueSignature(item));releaseIssue(item);issues=issues.filter(x=>x!==item);if(!issues.length)setStatus("Suggestion ignored · your words are unchanged","success");renderIssues();}
function inputChanged(record=true){
  if(record!==false)recordHistory();
  if(toneBusy)resetTone();
  $('#tone-status').textContent='';
  if(aiRunning)stopAIReview();
  checkGeneration++;$("#recheck-btn").disabled=false;
  updateCount();if(settings.rememberDraft)storage.setItem("writebetter-draft",getText());
  if(issues.length){const stale=issues.filter(issue=>!isCurrent(issue.item));for(const item of stale)releaseIssue(item);issues=issues.filter(issue=>isCurrent(issue.item));renderIssues();}
  if(settings.autoCheck)processBoundaries();else cancelLiveCheck();
  setStatus(settings.autoCheck?"Checking after a short pause":"Type Ctrl + Enter to check","success");
}
function loadSample(){if(toneBusy)resetTone();if(aiRunning)stopAIReview();checkGeneration++;cancelLiveCheck();editor.textContent=SAMPLE;recordHistory();checked.clear();ignored.clear();clearIssues();updateCount();editor.focus();if(settings.rememberDraft)storage.setItem("writebetter-draft",SAMPLE);if(settings.autoCheck)processBoundaries();setStatus("Sample loaded · checking locally","checking");}

function setView(view){document.querySelectorAll(".view").forEach(el=>el.hidden=true);const target=$(`#${view}-view`);if(target)target.hidden=false;document.querySelectorAll("[data-view]").forEach(button=>button.classList.toggle("is-active",button.dataset.view===view));if(view==="settings")populateSettings();}
function populateSettings(){document.querySelector(`input[name="engine"][value="${settings.engine}"]`).checked=true;$("#ollama-url").value=settings.ollamaUrl;$("#ollama-model").value=settings.ollamaModel;$("#ollama-settings").hidden=settings.engine!=="ollama";$("#auto-check").checked=settings.autoCheck;$("#remember-draft").checked=settings.rememberDraft;}
document.querySelectorAll("[data-view]").forEach(button=>button.addEventListener("click",()=>setView(button.dataset.view)));
document.querySelectorAll('input[name="engine"]').forEach(input=>input.addEventListener("change",()=>{$("#ollama-settings").hidden=input.value!=="ollama";}));
$("#save-settings").addEventListener("click",()=>{
  const engine=document.querySelector('input[name="engine"]:checked').value;
  const address=localOllamaOrigin($("#ollama-url").value.trim()||"http://localhost:11434");
  if(engine==='ollama'&&!address){showToast('Use localhost, 127.0.0.1 or [::1] for the local model.');$("#ollama-url").focus();return;}
  settings={...settings,engine,ollamaUrl:address||"http://localhost:11434",ollamaModel:$("#ollama-model").value.trim()||"qwen2.5:3b",autoCheck:$("#auto-check").checked,rememberDraft:$("#remember-draft").checked};
  saveSettings();if(settings.rememberDraft)storage.setItem("writebetter-draft",getText());else storage.removeItem("writebetter-draft");
  cancelLiveCheck();if(settings.autoCheck)processBoundaries();else clearIssues();
  showToast("Your preferences are saved on this device.");setView("write");setStatus(settings.engine==="ollama"?"Local AI selected · text stays on this device":engineReady?"Harper is ready · checked here":"Ready when you are","success");
});
$("#prev-suggestion").addEventListener("click",()=>moveIssue(-1));$("#next-suggestion").addEventListener("click",()=>moveIssue(1));
$("#recheck-btn").addEventListener("click",recheckAll);
$("#ai-proofread").addEventListener("click",runAIReview);
document.querySelectorAll('[data-tone]').forEach(button=>button.addEventListener('click',()=>requestTone(button.dataset.tone)));
document.addEventListener('selectionchange',()=>{
  rememberToneCaret();updateToolbar();
  if(editorHistory[historyIndex]?.html===editor.innerHTML){
    const selection=editorSelection();if(selection)editorHistory[historyIndex].selection=selection;
  }
});
$("#prepare-offline").addEventListener("click",prepareOfflineFiles);
$('#retry-models').addEventListener('click',prepareModels);
window.addEventListener('online',()=>{if(preparationFailed)prepareModels();});
editor.addEventListener("input",inputChanged);
editor.addEventListener('pointerup',selectHighlightedIssue);
editor.addEventListener("keydown",event=>{if(event.key==="Enter"&&!event.ctrlKey&&!event.metaKey){event.preventDefault();const selection=window.getSelection();const range=selection.rangeCount?selection.getRangeAt(0):document.createRange();range.deleteContents();const lineBreak=document.createTextNode("\n");range.insertNode(lineBreak);range.setStartAfter(lineBreak);range.collapse(true);selection.removeAllRanges();selection.addRange(range);inputChanged();}if(event.ctrlKey&&event.key==="Enter"){event.preventDefault();processBoundaries();setStatus("Checking your writing…","checking");}if((event.ctrlKey||event.metaKey)&&["z","y"].includes(event.key.toLowerCase())){event.preventDefault();restoreHistory(event.key.toLowerCase()==="y"||event.shiftKey?1:-1);}});
editor.addEventListener("paste",event=>{event.preventDefault();const text=event.clipboardData.getData("text/plain");document.execCommand("insertText",false,text);});
$("#clear-btn").addEventListener("click",()=>{if(!getText())return;if(toneBusy)resetTone();$('#tone-status').textContent='';if(aiRunning)stopAIReview();checkGeneration++;cancelLiveCheck();$("#recheck-btn").disabled=false;editor.replaceChildren();recordHistory();checked.clear();ignored.clear();clearIssues();updateCount();storage.removeItem("writebetter-draft");setStatus("All clear · ready for a fresh start","success");editor.focus();});
$("#undo-btn").addEventListener("click",()=>restoreHistory(-1));$("#redo-btn").addEventListener("click",()=>restoreHistory(1));
document.querySelectorAll("[data-command]").forEach(button=>button.addEventListener("click",()=>{editor.focus();document.execCommand(button.dataset.command,false,null);inputChanged();}));
$("#block-format").addEventListener("change",event=>formatBlock(event.target.value));
$("#dialect").addEventListener("change",event=>{settings.dialect=event.target.value;saveSettings();if(linter){const dialect={US:0,GB:1,AU:2,CA:3,IN:4}[settings.dialect]??0;linter.setDialect(dialect).catch(()=>{});}});
$("#copy-btn").addEventListener("click",copyCorrectedText);

populateSettings();$("#dialect").value=settings.dialect;
const savedDraft=settings.rememberDraft?storage.getItem("writebetter-draft"):null;
editor.textContent=savedDraft??SAMPLE;recordHistory();updateCount();renderEmpty();$("#sample-btn")?.addEventListener("click",loadSample);
offlineReady.then(async ready=>{
  if(ready&&await hasCachedModel())$("#offline-status").textContent='A browser AI model is cached on this device.';
  if(settings.engine==="harper"){initializeHarper();processBoundaries();}else setStatus("Local AI selected · ready when you are","success");
}).catch(()=>{if(settings.engine==="harper"){initializeHarper();processBoundaries();}});
// Begin preparation on the first visit without blocking the editor.
prepareModels();
