"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Plus, FolderPlus, Headphones, Layers, Search, Upload, Download, Volume2, Trash2, Pencil, X, Sparkles, Check, ArrowLeft, Folder, ClipboardCheck } from "lucide-react";

type Word = {
  id:string; word:string; meaning:string; meaningNote:string; root:string; origin:string; category:string; level:string;
  definition:string; example:string; exampleFa:string; synonyms:string; antonyms:string;
  createdAt:number; folderId:string; correct:number; reviews:number; nextReviewAt?:number; intervalDays?:number; correctStreak?:number; lastReviewedAt?:number; lapses?:number;
};
type FolderItem = { id:string; name:string; parentId:string|null; };
type LegacyWord = Partial<Word> & { english?:string; persian?:string; folder?:string };
type Stage = "en-fa"|"fa-en"|"pronunciation"|"spelling"|"matching";
type Question = { word: Word; stage: Stage };
type FormData = Omit<Word,"id"|"createdAt"|"correct"|"reviews">;
const STORAGE_KEY="lexora.words.v2";
const FOLDER_KEY="lexora.folders.v2";
const TRANSLATION_CACHE_KEY="lexora.translation.cache.v1";
const emptyForm:FormData={word:"",meaning:"",meaningNote:"",root:"",origin:"",category:"",level:"نامشخص",definition:"",example:"",exampleFa:"",synonyms:"",antonyms:"",folderId:""};

function uid(){return typeof crypto!=="undefined"&&"randomUUID" in crypto?crypto.randomUUID():String(Date.now())+Math.random().toString(16).slice(2);}
function norm(v:string){return v.normalize("NFKC").trim().toLowerCase().replace(/\s+/g," ");}
function speak(value:string,rate=0.88){if(!("speechSynthesis" in window))return;window.speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(value);u.lang="en-US";u.rate=rate;window.speechSynthesis.speak(u);}
function folderTreeIds(folders:FolderItem[],rootId:string){const ids=new Set<string>([rootId]);let changed=true;while(changed){changed=false;for(const folder of folders){if(folder.parentId&&ids.has(folder.parentId)&&!ids.has(folder.id)){ids.add(folder.id);changed=true;}}}return ids;}
async function translate(value:string){
 const q=value.trim();if(!q)return "";
 try{const cache=JSON.parse(localStorage.getItem(TRANSLATION_CACHE_KEY)||"{}");if(cache[norm(q)])return cache[norm(q)];}catch{}
 const urls=[
  "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=fa&dt=t&q="+encodeURIComponent(q),
  "https://api.mymemory.translated.net/get?q="+encodeURIComponent(q)+"&langpair=en|fa"
 ];
 for(let i=0;i<urls.length;i++){
  try{
   const response=await fetch(urls[i],{signal:AbortSignal.timeout(12000)});
   if(!response.ok)continue;
   const data:unknown=await response.json();
   let out="";
   if(i===0){const first=Array.isArray(data)?data[0]:undefined;out=Array.isArray(first)?first.map((x:unknown)=>Array.isArray(x)?String(x[0]??""):"").join(""):"";}
   else{const responseData=(data as {responseData?:{translatedText?:string}})?.responseData;out=typeof responseData?.translatedText==="string"?responseData.translatedText:"";}
   out=out.replace(/&quot;/g,'"').replace(/&#39;/g,"'").trim();
   if(out){try{const cache=JSON.parse(localStorage.getItem(TRANSLATION_CACHE_KEY)||"{}");cache[norm(q)]=out;localStorage.setItem(TRANSLATION_CACHE_KEY,JSON.stringify(cache));}catch{}return out;}
  }catch{}
 }
 return "";
}

type EnrichmentPatch = Partial<Pick<Word,"meaning"|"meaningNote"|"root"|"origin"|"category"|"definition"|"example"|"exampleFa"|"synonyms"|"antonyms">>;
export default function Home(){
 const [words,setWords]=useState<Word[]>([]),[folders,setFolders]=useState<FolderItem[]>([]);
 const [hydrated,setHydrated]=useState(false),[query,setQuery]=useState(""),[selectedFolder,setSelectedFolder]=useState("all");
 const [modal,setModal]=useState<"add"|"bulk"|"folder"|"detail"|"assessment"|null>(null),[form,setForm]=useState<FormData>(emptyForm);
 const [editing,setEditing]=useState<string|null>(null),[selected,setSelected]=useState<Word|null>(null);
 const [folderName,setFolderName]=useState(""),[parentFolder,setParentFolder]=useState(""),[bulkRows,setBulkRows]=useState<Array<{word:string;meaning:string;smart:string}>>(()=>Array.from({length:100},()=>({word:"",meaning:"",smart:""}))),[bulkBusy,setBulkBusy]=useState(false),[notice,setNotice]=useState("");
 const [enriching,setEnriching]=useState(false);
 const [enrichingWordId,setEnrichingWordId]=useState<string|null>(null);
 const [learning,setLearning]=useState(false),[queue,setQueue]=useState<Question[]>([]),[sessionWords,setSessionWords]=useState<Word[]>([]),[wordIndex,setWordIndex]=useState(0),[stageIndex,setStageIndex]=useState(0);
 const [choice,setChoice]=useState(""),[typed,setTyped]=useState(""),[checked,setChecked]=useState(false),[matchAnswers,setMatchAnswers]=useState<Record<string,string>>({});
 const [stageCorrect,setStageCorrect]=useState(0),[wordStageCorrect,setWordStageCorrect]=useState(0),[wordScores,setWordScores]=useState<Record<string,{correct:number;answered:number}>>({}),[sessionDone,setSessionDone]=useState(false);
 async function enrichSavedWord(id:string, term:string){
   const cleanTerm=term.trim();
   if(!cleanTerm)return;
   setEnrichingWordId(id);
   setNotice("در حال دریافت اطلاعات «"+cleanTerm+"» از منابع واژگان…");
   const patch:EnrichmentPatch={};
   const request=(url:string)=>fetch(url,{signal:AbortSignal.timeout(14000)});
   try{
     const [dictionaryResult,lemmaResult,synonymResult,antonymResult]=await Promise.allSettled([
       request("https://api.dictionaryapi.dev/api/v2/entries/en/"+encodeURIComponent(cleanTerm)),
       request("https://api.lexidata.dev/api/v1/words/"+encodeURIComponent(cleanTerm)),
       request("https://api.datamuse.com/words?rel_syn="+encodeURIComponent(cleanTerm)+"&max=10"),
       request("https://api.datamuse.com/words?rel_ant="+encodeURIComponent(cleanTerm)+"&max=10")
     ]);
     if(dictionaryResult.status==="fulfilled"&&dictionaryResult.value.ok){
       try{
         const data:unknown=await dictionaryResult.value.json();
         type Def={definition?:string;example?:string;synonyms?:string[];antonyms?:string[]};
         type Meaning={partOfSpeech?:string;definitions?:Def[];synonyms?:string[];antonyms?:string[]};
         type Entry={origin?:string;meanings?:Meaning[]};
         const entry=Array.isArray(data)?data[0] as Entry|undefined:undefined;
         const meanings=entry?.meanings||[];
         const definitions=meanings.flatMap(m=>(m.definitions||[]).map(d=>d.definition||"")).filter(Boolean);
         const examples=meanings.flatMap(m=>(m.definitions||[]).map(d=>d.example||"")).filter(Boolean);
         const synonyms=[...new Set(meanings.flatMap(m=>[...(m.synonyms||[]),...(m.definitions||[]).flatMap(d=>d.synonyms||[])]))].slice(0,10);
         const antonyms=[...new Set(meanings.flatMap(m=>[...(m.antonyms||[]),...(m.definitions||[]).flatMap(d=>d.antonyms||[])]))].slice(0,10);
         if(entry?.origin)patch.origin=entry.origin;
         if(definitions[0])patch.definition=definitions[0];
         if(examples[0])patch.example=examples[0];
         if(synonyms.length)patch.synonyms=synonyms.join(", ");
         if(antonyms.length)patch.antonyms=antonyms.join(", ");
         const parts=[...new Set(meanings.map(m=>m.partOfSpeech).filter(Boolean))];
         if(parts.length)patch.category=parts.join(", ");
       }catch{}
     }
     if(lemmaResult.status==="fulfilled"&&lemmaResult.value.ok){
       try{
         const data:unknown=await lemmaResult.value.json();
         const obj=(data&&typeof data==="object"&&"data" in data?(data as {data:unknown}).data:data) as {word?:string}|undefined;
         const lemma=typeof obj?.word==="string"?obj.word.trim():"";
         if(lemma&&norm(lemma)!==norm(cleanTerm))patch.root=lemma;
       }catch{}
     }
     const parseDatamuse=async(result:PromiseSettledResult<Response>)=>{
       if(result.status!=="fulfilled"||!result.value.ok)return [];
       try{const data:unknown=await result.value.json();return Array.isArray(data)?data.map((x:unknown)=>x&&typeof x==="object"&&"word" in x?String((x as {word:unknown}).word):"").filter(Boolean):[];}catch{return [];}
     };
     const [extraSynonyms,extraAntonyms]=await Promise.all([parseDatamuse(synonymResult),parseDatamuse(antonymResult)]);
     if(extraSynonyms.length)patch.synonyms=[...new Set([...(patch.synonyms||"").split(",").map(x=>x.trim()).filter(Boolean),...extraSynonyms])].slice(0,12).join(", ");
     if(extraAntonyms.length)patch.antonyms=[...new Set([...(patch.antonyms||"").split(",").map(x=>x.trim()).filter(Boolean),...extraAntonyms])].slice(0,12).join(", ");
     const translatedMeaning=await translate(cleanTerm);
     if(translatedMeaning)patch.meaning=translatedMeaning;
     if(patch.definition){const note=await translate(patch.definition);if(note)patch.meaningNote=note;}
     if(patch.example){const exampleFa=await translate(patch.example);if(exampleFa)patch.exampleFa=exampleFa;}
     let filled=0;
     const merge=(word:Word,countNewFields:boolean)=>{
       const next={...word};
       (Object.keys(patch) as Array<keyof EnrichmentPatch>).forEach(key=>{
         const value=patch[key];
         if(typeof value==="string"&&value.trim()&&!String(next[key]||"").trim()){(next as Word)[key]=value as never;if(countNewFields)filled++;}
       });
       return next;
     };
     setWords(old=>old.map(w=>w.id===id?merge(w,true):w));
     setSelected(old=>old?.id===id?merge(old,false):old);
     if(filled)setNotice("تکمیل واژهٔ «"+cleanTerm+"» انجام شد؛ "+filled+" فیلد جدید ذخیره شد.");
     else setNotice("برای «"+cleanTerm+"» اطلاعات تازه‌ای از منابع در دسترس دریافت نشد. ممکن است منابع برای این واژه پاسخ ندهند یا اتصال مرورگر محدود باشد.");
   }catch(error){
     setNotice("دریافت اطلاعات ناموفق بود. اتصال اینترنت را بررسی کن و دوباره روی تکمیل اطلاعات بزن.");
   }finally{
     setEnrichingWordId(old=>old===id?null:old);
   }
 }
 const stages:Stage[]=["en-fa","fa-en","pronunciation","spelling","matching"];
 const stageNames=["انگلیسی به فارسی","فارسی به انگلیسی","تشخیص تلفظ","املای کلمه","وصل‌کردنی"];
 useEffect(()=>{try{
   const savedFolders=JSON.parse(localStorage.getItem(FOLDER_KEY)||"null");
   const normalizedFolders:FolderItem[]=Array.isArray(savedFolders)&&savedFolders.length&&typeof savedFolders[0]==="object"?savedFolders:Array.isArray(savedFolders)?savedFolders.map((name:string)=>({id:uid(),name,parentId:null})):[];
   setFolders(normalizedFolders);
   const saved=JSON.parse(localStorage.getItem(STORAGE_KEY)||"null");
   const legacy=JSON.parse(localStorage.getItem("lexora.words.v1")||"[]");
   const source=Array.isArray(saved)?saved:Array.isArray(legacy)?legacy:[];
   setWords(source.map((w:LegacyWord)=>({...w,id:w.id||uid(),word:w.word||w.english||"",meaning:w.meaning||w.persian||"",meaningNote:w.meaningNote||"",root:w.root||"",origin:w.origin||"",category:w.category||"",level:w.level||"نامشخص",definition:w.definition||"",example:w.example||"",exampleFa:w.exampleFa||"",synonyms:w.synonyms||"",antonyms:w.antonyms||"",createdAt:w.createdAt||Date.now(),folderId:w.folderId||normalizedFolders.find(f=>f.name===w.folder)?.id||"",correct:w.correct||0,reviews:w.reviews||0})));
 }catch{setWords([]);setFolders([]);}setHydrated(true);},[]);
 useEffect(()=>{if(hydrated)localStorage.setItem(STORAGE_KEY,JSON.stringify(words));},[words,hydrated]);
 useEffect(()=>{if(hydrated)localStorage.setItem(FOLDER_KEY,JSON.stringify(folders));},[folders,hydrated]);
 const visible=useMemo(()=>{const allowed=selectedFolder==="all"?null:folderTreeIds(folders,selectedFolder);return words.filter(w=>(!allowed||allowed.has(w.folderId))&&(`${w.word||""} ${w.meaning||""} ${w.meaningNote||""} ${w.root||""} ${w.category||""} ${w.definition||""}`.toLowerCase().includes(query.toLowerCase().trim())));},[words,folders,query,selectedFolder]);
 function openAdd(){setEditing(null);setForm({...emptyForm,folderId:selectedFolder==="all"?"":selectedFolder});setModal("add");}
 function openEdit(w:Word){setEditing(w.id);setForm({...w});setModal("add");}
 function saveWord(){const w=form.word.trim();if(!w){setNotice("ابتدا واژه انگلیسی را وارد کن.");return;}
  let targetId="";
  if(editing){targetId=editing;setWords(old=>old.map(x=>x.id===editing?{...x,...form,word:w}:x));}
  else{targetId=uid();const created:Word={...form,word:w,id:targetId,createdAt:Date.now(),correct:0,reviews:0};setWords(old=>[created,...old]);}
  setModal(null);setNotice("واژه ذخیره شد؛ موتور مستقل در پس‌زمینه اطلاعات قابل‌دسترسی را تکمیل می‌کند.");void enrichSavedWord(targetId,w);}
 async function autofill(requestId?:number){if(!form.word.trim())return;const activeId=requestId??(++autofillRequestRef.current);setEnriching(true);setNotice("");try{
  const term=form.word.trim();let meaning=form.meaning,definition=form.definition,example=form.example,synonyms=form.synonyms,antonyms=form.antonyms,level=form.level,origin=form.origin,root=form.root;
  // Lexidata returns canonical lemmas for inflected forms (e.g. running -> run).
  try{
   const lr=await fetch("https://api.lexidata.dev/api/v1/words/"+encodeURIComponent(term));
   if(lr.ok){const ld:unknown=await lr.json();const obj=(ld&&typeof ld==="object"&&"data" in ld?(ld as {data:unknown}).data:ld) as {word?:string}|undefined;const lemma=typeof obj?.word==="string"?obj.word.trim():"";if(lemma&&norm(lemma)!==norm(term))root=lemma;}
  }catch{}
  if(activeId!==autofillRequestRef.current)return;
  const r=await fetch("https://api.dictionaryapi.dev/api/v2/entries/en/"+encodeURIComponent(term));
  if(activeId!==autofillRequestRef.current)return;
  if(r.ok){const d:unknown=await r.json();type DictionaryMeaning={definitions?:Array<{definition?:string;example?:string}>;synonyms?:string[];antonyms?:string[]};type DictionaryEntry={meanings?:DictionaryMeaning[];origin?:string};const entry=Array.isArray(d)?d[0] as DictionaryEntry|undefined:undefined;const meanings=entry?.meanings||[];const m=meanings[0];origin=origin||entry?.origin||"";definition=definition||m?.definitions?.[0]?.definition||"";example=example||m?.definitions?.[0]?.example||"";synonyms=synonyms||[...(m?.synonyms||[]),...meanings.flatMap(x=>x.synonyms||[])].slice(0,8).join(", ");antonyms=antonyms||[...(m?.antonyms||[])].slice(0,8).join(", ");if(!level||level==="نامشخص")level="نامشخص";}
  if(!meaning)meaning=await translate(term);
  if(activeId!==autofillRequestRef.current)return;
  const exampleFa=form.exampleFa||(example?await translate(example):"");
  if(activeId!==autofillRequestRef.current)return;
  setForm(v=>({...v,meaning:meaning||v.meaning,root:root||v.root,origin:origin||v.origin,definition,example,exampleFa,synonyms,antonyms,level}));
  setNotice(root&&norm(root)!==norm(term)?"شکل پایهٔ صرفی واژه دریافت شد.":meaning?"اطلاعات واژه دریافت شد؛ شکل پایهٔ متفاوتی پیدا نشد.":"اطلاعاتی پیدا نشد؛ می‌توانی بعداً معنی و ریشه را دستی تکمیل کنی.");
 }catch{if(activeId===autofillRequestRef.current)setNotice("دریافت خودکار انجام نشد؛ می‌توانی بعداً دوباره تلاش کنی.");}finally{if(activeId===autofillRequestRef.current)setEnriching(false);}}
 const autofillRequestRef=useRef(0);
 function requestAutofill(){if(!form.word.trim()){setNotice("ابتدا واژهٔ کامل را وارد کن.");return;}const requestId=++autofillRequestRef.current;void autofill(requestId);}
 function createFolder(){const name=folderName.trim();if(!name)return;setFolders(old=>[...old,{id:uid(),name,parentId:parentFolder||null}]);setFolderName("");setParentFolder("");setModal(null);}
 function deleteFolder(id:string){if(!confirm("این پوشه، تمام زیرپوشه‌ها و واژه‌های داخل آن حذف شوند؟"))return;const removed=folderTreeIds(folders,id);setFolders(old=>old.filter(f=>!removed.has(f.id)));setWords(old=>old.filter(w=>!removed.has(w.folderId)));if(removed.has(selectedFolder))setSelectedFolder("all");}
 function handleBulkPaste(e:React.ClipboardEvent<HTMLInputElement>,rowIndex:number,column:"word"|"meaning"){
  const plain=e.clipboardData.getData("text/plain")||e.clipboardData.getData("text")||"";
  const html=e.clipboardData.getData("text/html")||"";
  // Some mobile apps expose Persian copied lists as HTML paragraphs rather than plain-text newlines.
  const htmlAsText=html
   .replace(/<\/(?:p|div|li|tr|h[1-6])\s*>/gi,"\n")
   .replace(/<br\s*\/?>/gi,"\n")
   .replace(/<[^>]*>/g,"")
   .replace(/&nbsp;|&#160;/gi," ")
   .replace(/&amp;/gi,"&").replace(/&lt;/gi,"<").replace(/&gt;/gi,">")
   .replace(/&quot;/gi,'"').replace(/&#39;|&apos;/gi,"'");
  const pasted=plain.trim()?plain:htmlAsText;
  const normalized=pasted.replace(/\r\n?/g,"\n").replace(/[\u0085\u2028\u2029]/g,"\n");
  if(!/[\n\t]/.test(normalized))return;
  e.preventDefault();
  const lines=normalized.split("\n").map(line=>line.trim()).filter(Boolean);
  if(!lines.length)return;
  setBulkRows(old=>{
   const next=[...old];
   lines.slice(0,Math.max(0,100-rowIndex)).forEach((line,offset)=>{
    const cells=line.split("\t");
    const index=rowIndex+offset;
    if(index>=100)return;
    next[index]={
     ...next[index],
     [column]:(cells[0]||"").trim(),
     ...(cells.length>1&&column==="word"?{meaning:(cells[1]||"").trim()}:{}),
     ...(cells.length>2&&column==="word"?{smart:(cells[2]||"").trim()}: {})
    };
   });
   return next;
  });
 }
 async function generateSmartMeanings(){
  const targets=bulkRows.map((row,index)=>({index,word:row.word.trim()})).filter(x=>x.word);
  if(!targets.length){setNotice("ابتدا کلمه‌ها را در ستون اول وارد کن.");return;}
  setBulkBusy(true);setNotice("در حال دریافت معنی هوشمند برای "+targets.length+" واژه…");
  let completed=0;
  for(let start=0;start<targets.length;start+=5){
   const batch=targets.slice(start,start+5);
   const results=await Promise.all(batch.map(async target=>({index:target.index,meaning:await translate(target.word)})));
   setBulkRows(old=>old.map((row,index)=>{const result=results.find(item=>item.index===index);return result?{...row,smart:result.meaning||"معنی در دسترس نیست"}:row;}));
   completed+=batch.length;
   setNotice("معنی هوشمند "+completed+" از "+targets.length+" واژه بررسی شد.");
  }
  setBulkBusy(false);setNotice("بررسی معنی هوشمند تمام شد. معنی‌های پیشنهادی را با ترجمه‌های خودت مقایسه کن.");
 }
 function importBulk(){
  const incoming:Word[]=[];let duplicates=0;
  for(const row of bulkRows){const word=row.word.trim();if(!word)continue;
   if(words.some(w=>norm(w.word)===norm(word))||incoming.some(w=>norm(w.word)===norm(word))){duplicates++;continue;}
   incoming.push({id:uid(),word,meaning:row.meaning.trim()||row.smart.trim(),meaningNote:"",root:"",origin:"",category:"",level:"نامشخص",definition:"",example:"",exampleFa:"",synonyms:"",antonyms:"",folderId:selectedFolder==="all"?"":selectedFolder,createdAt:Date.now(),correct:0,reviews:0});
  }
  if(!incoming.length){setNotice("هیچ واژهٔ جدیدی برای ورود وجود ندارد.");return;}
  setWords(old=>[...incoming,...old]);setBulkRows(Array.from({length:100},()=>({word:"",meaning:"",smart:""})));setModal(null);
  setNotice(incoming.length+" واژه وارد شد"+(duplicates?"؛ "+duplicates+" مورد تکراری نادیده گرفته شد.":"."));
  void (async()=>{for(const item of incoming)await enrichSavedWord(item.id,item.word);})();
 }
 function exportBackup(){const blob=new Blob([JSON.stringify({version:2,words,folders},null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="lexora-backup.json";a.click();URL.revokeObjectURL(url);}
 function importBackup(file:File){const reader=new FileReader();reader.onload=()=>{try{const data=JSON.parse(String(reader.result||"{}"));if(!Array.isArray(data.words)||!Array.isArray(data.folders))throw new Error("invalid");if(!confirm("محتوای فعلی بانک با اطلاعات نسخهٔ پشتیبان جایگزین شود؟"))return;setWords(data.words);setFolders(data.folders);setNotice("نسخهٔ پشتیبان بازیابی شد.");}catch{setNotice("فایل پشتیبان معتبر نیست.");}};reader.readAsText(file);}
 function shuffle<T,>(items:T[]){const a=[...items];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
 function buildQuestionQueue(source:Word[]):Question[]{const remaining=shuffle(source.flatMap(word=>shuffle(stages).map(stage=>({word,stage}))));const result:Question[]=[];while(remaining.length){const previousId=result[result.length-1]?.word.id;let index=remaining.findIndex(q=>q.word.id!==previousId);if(index<0)index=0;result.push(remaining.splice(index,1)[0]);}return result;}
 function startLearning(folderId=selectedFolder){if(!words.length){setNotice("ابتدا واژه اضافه کن.");return;}const allowed=folderId==="all"?null:folderTreeIds(folders,folderId);const selectedWords=allowed?words.filter(w=>allowed.has(w.folderId)):words;if(!selectedWords.length){setNotice("این پوشه واژه‌ای ندارد.");return;}const now=Date.now();const due=selectedWords.filter(w=>!w.nextReviewAt||w.nextReviewAt<=now);const pool=due.length?due:selectedWords;const questions=buildQuestionQueue(selectedWords);setSessionWords(selectedWords);setQueue(questions);setWordScores({});setWordIndex(0);setStageIndex(stages.indexOf(questions[0]?.stage||stages[0]));setChoice("");setTyped("");setChecked(false);setMatchAnswers({});setStageCorrect(0);setWordStageCorrect(0);setSessionDone(false);setLearning(true);}
 const currentQuestion=queue[wordIndex];const current=currentQuestion?.word;const stage=currentQuestion?.stage||stages[stageIndex];
 const distractors=useMemo(()=>{if(!current)return [];return shuffle(sessionWords.filter(w=>w.id!==current.id&&w.meaning)).slice(0,3);},[current,sessionWords]);
 const enFaChoices=useMemo(()=>{if(!current)return [];const options=[current.meaning,...distractors.map(w=>w.meaning)].filter((v,i,a)=>Boolean(v)&&a.indexOf(v)===i);return shuffle(options);},[current,distractors]);
 const faEnChoices=useMemo(()=>{if(!current)return [];return shuffle([current,...distractors]);},[current,distractors]);
 const audioChoices=useMemo(()=>{if(!current)return [];const choices=[current,...distractors].slice(0,4);const fillers=["ship","sheep","chip","cheap","shape","shop","sharp","shear"];for(const filler of fillers){if(choices.length>=4)break;if(norm(filler)!==norm(current.word)&&!choices.some(x=>norm(x.word)===norm(filler)))choices.push({...current,id:"audio-filler-"+filler,word:filler});}return shuffle(choices);},[current,distractors]);
 const matchSet=useMemo(()=>{if(!current)return [];const pool=[current,...shuffle(sessionWords.filter(w=>w.id!==current.id&&w.meaning)).slice(0,3)];return shuffle(pool);},[current,sessionWords]);
 function answerStage(correct:boolean){setChecked(true);setStageCorrect(x=>x+(correct?1:0));setWordScores(old=>({...old,[current?.id||""]:{correct:(old[current?.id||""]?.correct||0)+(correct?1:0),answered:(old[current?.id||""]?.answered||0)+1}}));}
 function nextStage(skipped=false){const completed=current;if(completed){const score=wordScores[completed.id]||{correct:0,answered:0};if(skipped)score.answered+=1;const isLast=!queue.slice(wordIndex+1).some(q=>q.word.id===completed.id);if(isLast){const perfect=score.correct===5&&score.answered===5;setWords(old=>old.map(w=>{if(w.id!==completed.id)return w;const streak=perfect?(w.correctStreak||0)+1:0;const interval=perfect?([1,3,7,14,30][Math.min(streak-1,4)]||30):1;return {...w,reviews:(w.reviews||0)+1,correct:(w.correct||0)+score.correct,correctStreak:streak,intervalDays:interval,lastReviewedAt:Date.now(),nextReviewAt:Date.now()+interval*86400000,lapses:(w.lapses||0)+(perfect?0:1)};}));}}if(wordIndex+1<queue.length){const next=queue[wordIndex+1];setWordIndex(x=>x+1);setStageIndex(stages.indexOf(next.stage));setChoice("");setTyped("");setChecked(false);setMatchAnswers({});}else{setSessionDone(true);}}
 function finishLearning(){setLearning(false);setSessionDone(false);setNotice("جلسهٔ پنج‌مرحله‌ای تمام شد.");}
 const correctMatches=current?matchSet.every(w=>matchAnswers[w.id]===w.meaning):false;
 const matchOptions=current?matchSet.map(w=>w.meaning):[];
 const assessedWords=words.filter(w=>(w.reviews||0)>0).length;
 const masteredWords=words.filter(w=>(w.correctStreak||0)>=3).length;
 const totalAnswered=words.reduce((sum,w)=>sum+(w.reviews||0)*5,0);
 const totalCorrect=words.reduce((sum,w)=>sum+(w.correct||0),0);
 const assessmentAccuracy=totalAnswered?Math.min(100,Math.round(totalCorrect/totalAnswered*100)):0;
 const assessmentProgress=words.length?Math.round(assessedWords/words.length*100):0;
 return <main className="app-shell">
  <header className="topbar"><div className="brand"><div className="brand-mark"><BookOpen size={22}/></div><div><div className="brand-name">LEXORA</div><div className="brand-sub">PERSONAL VOCABULARY SYSTEM</div></div></div><div className="top-actions"><button className="btn btn-small" onClick={()=>document.getElementById("backup-import")?.click()}><Upload size={15}/> بازیابی پشتیبان</button><input id="backup-import" type="file" accept="application/json,.json" hidden onChange={e=>{const file=e.target.files?.[0];if(file)importBackup(file);e.currentTarget.value="";}}/><button className="btn btn-small" onClick={exportBackup}><Download size={15}/> دریافت پشتیبان</button></div></header>
  {!learning?<>
   <section className="hero"><div className="panel hero-main"><span className="eyebrow">A QUIETER WAY TO REMEMBER</span><h1>واژه‌ها را عمیق‌تر یاد بگیر؛ ماندگارتر به خاطر بسپار.</h1><p>یک فضای شخصی و آرام برای ساختن بانک واژگان، نظم‌دادن به پوشه‌ها و مرور هوشمند هر کلمه با روش پنج‌مرحله‌ای ستاره‌ای.</p><div className="hero-buttons"><button className="btn btn-primary" onClick={openAdd}><Plus size={16}/> افزودن واژه</button><button className="btn" onClick={()=>setModal("bulk")}><Upload size={16}/> ورود گروهی</button><button className="btn" onClick={()=>setModal("folder")}><FolderPlus size={16}/> پوشه جدید</button><a className="btn" href="/LEXORA/listen/"><Headphones size={16}/> تمرین شنیداری</a></div></div><div className="panel daily-panel"><div><div className="panel-heading">روش ستاره‌ای</div><div className="goal-number">۵ <span>مرحله برای هر واژه</span></div><div className="muted">پنج روش برای هر واژه در کل آزمون پخش می‌شوند؛ سؤال‌ها پشت‌سرهم تکراری نیستند.</div></div><button className="btn btn-primary" onClick={()=>startLearning()}><Sparkles size={16}/> شروع تمرین</button></div></section>
   <section className="stats-grid"><div className="panel stat"><div className="stat-icon purple"><BookOpen/></div><div><div className="stat-value">{words.length}</div><div className="stat-label">واژه در بانک</div></div></div><div className="panel stat"><div className="stat-icon mint"><Folder/></div><div><div className="stat-value">{folders.length}</div><div className="stat-label">پوشه ساخته‌شده</div></div></div><div className="panel stat"><div className="stat-icon orange"><Layers/></div><div><div className="stat-value">{words.filter(w=>!w.nextReviewAt||w.nextReviewAt<=Date.now()).length}</div><div className="stat-label">واژهٔ آمادهٔ مرور</div></div></div><div className="panel stat"><div className="stat-icon mint"><Check/></div><div><div className="stat-value">{masteredWords}</div><div className="stat-label">واژهٔ تثبیت‌شده</div></div></div><button className="panel stat assessment-stat" onClick={()=>setModal("assessment")}><div className="stat-icon"><ClipboardCheck/></div><div><div className="stat-value">{assessmentProgress}%</div><div className="stat-label">ارزیابی و پیشرفت آزمون</div></div></button></section>
   <section className="content-grid"><div className="panel words-panel"><div className="section-head"><div><h2>بانک لغات</h2><p>واژه‌ها و جزئیات ثبت‌شده</p></div><button className="btn btn-small" onClick={openAdd}><Plus size={14}/> افزودن</button></div><div className="search-wrap"><Search size={16}/><input className="field" value={query} onChange={e=>setQuery(e.target.value)} placeholder="جست‌وجوی واژه، معنی یا دسته‌بندی"/></div><div className="filters"><button className={selectedFolder==="all"?"chip active":"chip"} onClick={()=>setSelectedFolder("all")}>همهٔ واژه‌ها</button>{folders.map(f=><button key={f.id} className={selectedFolder===f.id?"chip active":"chip"} onClick={()=>setSelectedFolder(f.id)}>{f.name}</button>)}</div>
    {!hydrated?<div className="empty">در حال بارگذاری…</div>:visible.length===0?<div className="empty">هنوز واژه‌ای ثبت نشده است. پوشه بساز یا واژه‌هایت را وارد کن.</div>:<div className="word-list">{visible.map(w=><article className="word-row" key={w.id}><div className="word-main"><div className="word-top"><span className="word-en">{w.word}</span><span className="level">{w.level||"—"}</span></div><div className="word-meaning">{w.meaning||"معنی ثبت نشده"}</div><div className="word-category">{folders.find(f=>f.id===w.folderId)?.name||"بدون پوشه"}{w.category?" · "+w.category:""}</div></div><div className="row-actions"><button className="icon-btn" title="شنیدن تلفظ" onClick={()=>speak(w.word)}><Volume2 size={16}/></button><button className="icon-btn" title="جزئیات" onClick={()=>{setSelected(w);setModal("detail");void enrichSavedWord(w.id,w.word);}}><BookOpen size={16}/></button><button className="icon-btn" title="ویرایش" onClick={()=>openEdit(w)}><Pencil size={16}/></button><button className="icon-btn" title="حذف واژه" onClick={()=>{if(confirm("این واژه حذف شود؟"))setWords(old=>old.filter(x=>x.id!==w.id));}}><Trash2 size={16}/></button></div></article>)}</div>}
   </div><aside className="side-stack"><div className="panel side-panel"><div className="side-title">مدیریت پوشه‌ها <FolderPlus size={17}/></div><button className="quick-action" onClick={()=>setModal("folder")}><span className="quick-icon"><Plus/></span><span><strong>ساخت پوشه یا زیرپوشه</strong><small>ساختار بانک کاملاً با انتخاب خودت</small></span></button>{folders.length?folders.map(f=><div className="folder-manage" key={f.id}><button onClick={()=>setSelectedFolder(f.id)}><Folder size={15}/>{f.name}</button><div className="folder-actions"><button className="btn btn-small folder-exam" onClick={()=>startLearning(f.id)} title="آزمون فقط از این پوشه"><Sparkles size={13}/> آزمون این پوشه</button><button className="icon-btn" onClick={()=>deleteFolder(f.id)} title="حذف پوشه"><Trash2 size={14}/></button></div></div>):<p className="muted">هنوز پوشه‌ای نساخته‌ای.</p>}</div><div className="panel side-panel"><div className="side-title">ورود و خروج اطلاعات <Download size={17}/></div><button className="quick-action" onClick={()=>setModal("bulk")}><span className="quick-icon"><Upload/></span><span><strong>ورود گروهی واژه‌ها</strong><small>هر خط: واژه، معنی، دسته‌بندی و جزئیات</small></span></button><button className="quick-action" onClick={exportBackup}><span className="quick-icon"><Download/></span><span><strong>دریافت نسخهٔ پشتیبان</strong><small>واژه‌ها و پوشه‌ها در یک فایل JSON</small></span></button></div></aside></section>
   {notice&&<p className="notice" role="status">{notice}</p>}<footer className="footer"><span>LEXORA · STAR METHOD</span><span>واژگان تو، ساختار تو</span></footer>
  </>:<section className="panel star-panel"><div className="section-head"><div><span className="eyebrow">STAR METHOD · {wordIndex+1}/{queue.length}</span><h2>{sessionDone?"جلسه به پایان رسید":current?.word}</h2><p>{sessionDone?"تمام واژه‌های انتخاب‌شده در پنج روش و به‌شکل درهم‌آمیخته مرور شدند.":stageNames[stageIndex]}</p></div><button className="icon-btn" onClick={()=>setLearning(false)}><X/></button></div>
   {sessionDone?<div className="empty"><Check size={30}/><h3>آفرین! جلسه کامل شد.</h3><p>امتیاز درست در این جلسه: {stageCorrect} از {queue.length}</p><button className="btn btn-primary" onClick={finishLearning}>بازگشت به بانک</button></div>:<>
    <div className="star-progress">{stages.map((s,i)=><div key={s} className={s===stage?"star-dot active":"star-dot"}><span>{i+1}</span><small>{stageNames[i]}</small></div>)}</div>
    <div className="star-question">
     {stage==="en-fa"&&<><div className="star-word" dir="ltr">{current?.word}</div><p>معنی فارسی این واژه چیست؟</p><div className="star-options">{enFaChoices.map((x,i)=><button key={i} className={checked?(x===current?.meaning?"correct":choice===x?"wrong":""):""} disabled={checked} onClick={()=>{setChoice(x);answerStage(x===current?.meaning);}}>{x}</button>)}</div></>}
     {stage==="fa-en"&&<><div className="star-word">{current?.meaning}</div><p>معادل انگلیسی را انتخاب کن.</p><div className="star-options">{faEnChoices.map(x=><button key={x.id} className={checked?(x.id===current?.id?"correct":choice===x.id?"wrong":""):""} disabled={checked} onClick={()=>{setChoice(x.id);answerStage(x.id===current?.id);}}>{x.word}</button>)}</div></>}
     {stage==="pronunciation"&&<><div className="star-word" dir="ltr">{current?.word}</div><p>چهار تلفظ را گوش کن؛ کدام گزینه همین واژه را می‌گوید؟</p><div className="audio-options">{audioChoices.map((x,i)=><button key={x.id} className={checked?(x.id===current?.id?"correct":choice===x.id?"wrong":""):""} disabled={checked} onClick={()=>{speak(x.word);setChoice(x.id);}}><Volume2/> گزینهٔ {i+1}</button>)}</div>{!checked&&<button className="btn btn-primary" disabled={!choice} onClick={()=>answerStage(choice===current?.id)}>ثبت پاسخ</button>}</>}
     {stage==="spelling"&&<><div className="star-word">{current?.meaning}</div><p>املای انگلیسی این واژه را بنویس.</p><input className="field spelling-input" dir="ltr" value={typed} onChange={e=>setTyped(e.target.value)} placeholder="Type the English word"/>{checked&&<p className={norm(typed)===norm(current?.word||"")?"correct-text":"wrong-text"}>پاسخ درست: {current?.word}</p>}{!checked&&<button className="btn btn-primary" disabled={!typed.trim()} onClick={()=>answerStage(norm(typed)===norm(current?.word||""))}>بررسی پاسخ</button>}</>}
     {stage==="matching"&&<><p>هر واژه را به معنی درست آن وصل کن.</p><div className="matching-grid">{matchSet.map(w=><div className="match-row" key={w.id}><strong dir="ltr">{w.word}</strong><select className="field" value={matchAnswers[w.id]||""} onChange={e=>setMatchAnswers(v=>({...v,[w.id]:e.target.value}))}><option value="">انتخاب معنی</option>{matchOptions.map((m,i)=><option key={i} value={m} disabled={Object.entries(matchAnswers).some(([otherId,answer])=>otherId!==w.id&&answer===m)}>{m}</option>)}</select></div>)}</div>{checked&&<p className={correctMatches?"correct-text":"wrong-text"}>{correctMatches?"همهٔ اتصال‌ها درست بود.":"پاسخ صحیح برای هر واژه نمایش داده می‌شود."}</p>}{!checked&&<button className="btn btn-primary" disabled={Object.keys(matchAnswers).length!==matchSet.length} onClick={()=>answerStage(correctMatches)}>بررسی اتصال‌ها</button>}</>}
     {checked&&<div className="notice">{stage==="matching" ? (correctMatches ? "همه درست!" : "اتصال‌های اشتباه را در پاسخ‌ها بررسی کن.") : stage==="pronunciation" ? (choice===current?.id ? "تلفظ درست را انتخاب کردی." : "گزینهٔ درست را دوباره گوش کن و به خاطر بسپار.") : stage==="spelling" ? (norm(typed)===norm(current?.word||"") ? "املای صحیح!" : "املای صحیح را مرور کن.") : stage==="en-fa" ? (choice===current?.meaning ? "پاسخ درست!" : "معنی درست: "+current?.meaning) : (choice===current?.id ? "پاسخ درست!" : "واژهٔ درست: "+current?.word)}</div>}
    </div><div className="star-footer"><span className="muted">سؤال {wordIndex+1} از {queue.length} · {stageCorrect} پاسخ درست</span><div className="star-footer-actions"><button className="btn" type="button" onClick={()=>nextStage(true)}>نمی‌دانم <ArrowLeft size={15}/></button><button className="btn btn-primary" disabled={!checked} onClick={()=>nextStage()}>{wordIndex===queue.length-1?"پایان جلسه":"سؤال بعد"} <ArrowLeft size={15}/></button></div></div>
   </>}
  </section>}
  {modal&&<div className="modal-backdrop" onClick={()=>setModal(null)}><div className="modal" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>{modal==="add"?(editing?"ویرایش واژه":"افزودن واژه"):modal==="bulk"?"ورود گروهی واژه‌ها":modal==="folder"?"ساخت پوشه":modal==="assessment"?"ارزیابی و پیشرفت آزمون":"جزئیات واژه"}</h2><button className="icon-btn" onClick={()=>setModal(null)}><X/></button></div>
   {modal==="add"&&<><div className="form-field"><label>واژه یا عبارت انگلیسی</label><div className="word-entry-line"><input className="field" dir="ltr" autoComplete="off" autoFocus value={form.word} onChange={e=>{const nextWord=e.target.value;if(norm(nextWord)!==norm(form.word)){autofillRequestRef.current++;setEnriching(false);setNotice("");setForm(v=>({...emptyForm,word:nextWord,folderId:v.folderId}));}}} placeholder="Type an English word…"/><button className="word-sound" type="button" aria-label="شنیدن تلفظ واژه" title="شنیدن تلفظ" disabled={!form.word.trim()} onClick={()=>speak(form.word)}><Volume2 size={18}/></button><button className="word-sound" type="button" aria-label="تکمیل دستی اطلاعات واژه" title="دریافت معنی و اطلاعات واژه" disabled={!form.word.trim()||enriching} onClick={requestAutofill}><Sparkles size={18}/></button></div><div className="muted">{enriching?"در حال دریافت اطلاعات…":"پس از ذخیره، اطلاعات واژه به‌صورت خودکار در پس‌زمینه تکمیل می‌شود؛ آیکون ستاره برای تلاش مجدد است."}</div></div><div className="form-field"><label>معنی فارسی (قابل ویرایش)</label><input className="field" value={form.meaning} onChange={e=>setForm(v=>({...v,meaning:e.target.value}))} placeholder="معنی اصلی واژه"/><textarea className="field" rows={2} value={form.meaningNote} onChange={e=>setForm(v=>({...v,meaningNote:e.target.value}))} placeholder="معنی یا توضیح اضافه‌ای که خودت می‌خواهی ثبت کنی…"/></div><div className="form-field"><label>Root / هسته یا ریشهٔ سازندهٔ واژه</label><input className="field" dir="ltr" value={form.root} onChange={e=>setForm(v=>({...v,root:e.target.value}))} placeholder="شکل پایهٔ صرفی؛ مثلاً run"/><div className="muted">با تکمیل اطلاعات، شکل پایهٔ صرفی واژه دریافت می‌شود؛ اگر شکل پایهٔ متفاوتی پیدا نشود، می‌توانی این فیلد را دستی وارد کنی.</div></div>{form.origin&&<div className="form-field"><label>خاستگاه تاریخی (Etymology)</label><div className="field" dir="ltr">{form.origin}</div><div className="muted">خاستگاه تاریخی با ریشهٔ سازندهٔ امروزی کلمه یکی نیست.</div></div>}<div className="form-field"><label>پوشه (اختیاری)</label><select className="field" value={form.folderId} onChange={e=>setForm(v=>({...v,folderId:e.target.value}))}><option value="">بدون پوشه</option>{folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></div><div className="form-actions"><button className="btn btn-primary" disabled={!form.word.trim()||enriching} onClick={saveWord}>ذخیره واژه</button><button className="btn" onClick={()=>setModal(null)}>انصراف</button></div></>}
   {modal==="folder"&&<><div className="form-field"><label>نام پوشه</label><input className="field" value={folderName} onChange={e=>setFolderName(e.target.value)} placeholder="مثلاً Academic English"/></div><div className="form-field"><label>زیرمجموعهٔ کدام پوشه؟ (اختیاری)</label><select className="field" value={parentFolder} onChange={e=>setParentFolder(e.target.value)}><option value="">پوشهٔ اصلی</option>{folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></div><button className="btn btn-primary" onClick={createFolder}>ساخت پوشه</button></>}
   {modal==="bulk"&&<>
    <div className="bulk-intro"><p>تا ۱۰۰ واژه را یک‌جا وارد کن. هر خطی که کپی می‌کنی در ردیف جداگانه قرار می‌گیرد؛ لازم نیست برای هر کلمه جداگانه کلیک کنی.</p><div className="bulk-counter"><strong>{bulkRows.filter(r=>r.word.trim()).length}</strong><span>از ۱۰۰ واژه</span></div></div>
    <div className="bulk-table-wrap"><table className="bulk-table"><thead><tr><th>واژهٔ انگلیسی</th><th>معنی‌ای که نوشتم</th><th><button className="btn btn-small bulk-smart-btn" type="button" disabled={bulkBusy||!bulkRows.some(r=>r.word.trim())} onClick={()=>void generateSmartMeanings()}><Sparkles size={13}/>{bulkBusy?"در حال بررسی…":"معنی هوشمند"}</button></th></tr></thead><tbody>{bulkRows.map((row,index)=><tr key={index}><td><input className="bulk-cell bulk-english" dir="ltr" value={row.word} placeholder="English word" onPaste={e=>handleBulkPaste(e,index,"word")} onChange={e=>setBulkRows(old=>old.map((r,i)=>i===index?{...r,word:e.target.value,smart:""}:r))}/></td><td><input className="bulk-cell" value={row.meaning} placeholder="معنی فارسی" onPaste={e=>handleBulkPaste(e,index,"meaning")} onChange={e=>setBulkRows(old=>old.map((r,i)=>i===index?{...r,meaning:e.target.value}:r))}/></td><td><div className="bulk-smart-result">{row.smart||<span>—</span>}</div></td></tr>)}</tbody></table></div>
    <div className="bulk-hint"><Sparkles size={14}/> «معنی هوشمند» فقط پیشنهاد ترجمه را در ستون سوم نمایش می‌دهد و معنی‌ای را که خودت نوشته‌ای تغییر نمی‌دهد.</div>
    <div className="form-field"><label>پوشهٔ مقصد</label><select className="field" value={selectedFolder==="all"?"":selectedFolder} onChange={e=>setSelectedFolder(e.target.value||"all")}><option value="">بدون پوشه</option>{folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
    <div className="form-actions"><button className="btn btn-primary" disabled={!bulkRows.some(r=>r.word.trim())||bulkBusy} onClick={importBulk}><Upload size={15}/> وارد کردن واژه‌ها</button><button className="btn" type="button" onClick={()=>setBulkRows(Array.from({length:100},()=>({word:"",meaning:"",smart:""})))}>پاک‌کردن جدول</button></div>
   </>}{modal==="assessment"&&<><div className="assessment-overview"><div className="assessment-ring" style={{background:`conic-gradient(#9be2ff ${assessmentProgress}%,rgba(207,231,245,.13) 0)`}}><span>{assessmentProgress}%</span></div><div><strong>پوشش مرور بانک واژگان</strong><p className="muted">درصد واژه‌هایی که حداقل یک‌بار در آزمون پنج‌مرحله‌ای مرور شده‌اند.</p></div></div><div className="assessment-metrics"><div><strong>{totalAnswered}</strong><span>سؤال پاسخ‌داده‌شده</span></div><div><strong>{assessmentAccuracy}%</strong><span>دقت پاسخ‌ها</span></div><div><strong>{assessedWords}/{words.length}</strong><span>واژه مرورشده</span></div><div><strong>{masteredWords}</strong><span>واژه تثبیت‌شده</span></div></div><div className="assessment-note">{words.length===0?"هنوز واژه‌ای در بانک ثبت نشده است.":assessedWords===0?"برای شروع ارزیابی، یک آزمون پنج‌مرحله‌ای اجرا کن.":assessmentProgress===100?"تمام واژه‌های بانک حداقل یک‌بار مرور شده‌اند.":"برای افزایش پوشش، واژه‌های مرور‌نشده را وارد آزمون کن."}</div></>}{modal==="detail"&&selected&&<><div className="detail-hero"><div className="detail-word">{selected.word}</div><div className="detail-meaning">{selected.meaning}</div><button className="btn btn-small" onClick={()=>speak(selected.word)}><Volume2 size={15}/> شنیدن تلفظ</button><button className="btn btn-small" disabled={enrichingWordId===selected.id} onClick={()=>void enrichSavedWord(selected.id,selected.word)}><Sparkles size={15}/> {enrichingWordId===selected.id?"در حال تکمیل…":"تکمیل دوباره اطلاعات"}</button>{enrichingWordId===selected.id&&<p className="muted">در حال جست‌وجو و تکمیل فیلدهای خالی واژه…</p>}<p className="muted" role="status">{notice}</p></div>{([["تعریف",selected.definition],["معنی تکمیلی",selected.meaningNote],["ریشه / هسته",selected.root],["خاستگاه تاریخی",selected.origin],["مثال",selected.example],["ترجمهٔ مثال",selected.exampleFa],["مترادف‌ها",selected.synonyms],["متضادها",selected.antonyms],["دسته‌بندی",selected.category],["سطح",selected.level],["پوشه",folders.find(f=>f.id===selected.folderId)?.name||"بدون پوشه"]] as const).map(([l,v])=><div className="detail-section" key={l}><h3>{l}</h3><p dir={l==="مثال"||l==="تعریف"?"ltr":"auto"}>{v||"—"}</p></div>)}</>}
  </div></div>}
 </main>;
}
