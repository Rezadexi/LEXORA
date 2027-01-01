"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Headphones, Pause, Play, RotateCcw, SkipBack, SkipForward, Volume2 } from "lucide-react";

type Word = { id: string; word: string; meaning?: string; meaningNote?: string; folderId: string };
type FolderItem = { id: string; name: string; parentId: string | null };

const WORDS_KEY = "lexora.words.v2";
const FOLDERS_KEY = "lexora.folders.v2";

function descendants(folders: FolderItem[], rootId: string) {
  const ids = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        changed = true;
      }
    }
  }
  return ids;
}

export default function ListeningPractice() {
  const [words, setWords] = useState<Word[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [folderId, setFolderId] = useState("all");
  const [rate, setRate] = useState(0.75);
  const [gap, setGap] = useState(1.4);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playingRef = useRef(false);
  const indexRef = useRef(0);
  const wordsRef = useRef<Word[]>([]);
  const rateRef = useRef(rate);
  const gapRef = useRef(gap);

  useEffect(() => {
    try {
      const storedWords = JSON.parse(localStorage.getItem(WORDS_KEY) || "[]");
      const storedFolders = JSON.parse(localStorage.getItem(FOLDERS_KEY) || "[]");
      setWords(Array.isArray(storedWords) ? storedWords.filter((w) => w && typeof w.word === "string" && w.word.trim()) : []);
      setFolders(Array.isArray(storedFolders) ? storedFolders : []);
    } catch {
      setMessage("خواندن اطلاعات لکسورا ممکن نشد. یک‌بار صفحه را تازه‌سازی کن.");
    }
    setLoaded(true);
  }, []);

  const selectedWords = useMemo(() => {
    if (folderId === "all") return words;
    const allowed = descendants(folders, folderId);
    return words.filter((word) => allowed.has(word.folderId));
  }, [words, folders, folderId]);

  useEffect(() => {
    wordsRef.current = selectedWords;
    indexRef.current = index;
    rateRef.current = rate;
    gapRef.current = gap;
  }, [selectedWords, index, rate, gap]);

  const stop = useCallback(() => {
    playingRef.current = false;
    setPlaying(false);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = ""; audioRef.current = null; }
  }, []);

  const playPersianAudioFallback = (meaning: string, onDone: () => void) => {
    // Google Translate's audio endpoint is used only when the device has no Persian voice.
    const audio = new Audio("https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=fa&q=" + encodeURIComponent(meaning));
    audioRef.current = audio;
    audio.onended = () => { audioRef.current = null; onDone(); };
    audio.onerror = () => {
      audioRef.current = null;
      if (playingRef.current) {
        setMessage("صدای فارسی در این دستگاه در دسترس نیست و پخش آنلاین معنی هم ناموفق بود. اتصال اینترنت و صدای گفتار فارسی گوشی را بررسی کن.");
        onDone();
      }
    };
    audio.play().catch(() => {
      audioRef.current = null;
      if (playingRef.current) {
        setMessage("پخش صدای فارسی توسط مرورگر مسدود شد. یک‌بار پخش را متوقف و دوباره شروع کن.");
        onDone();
      }
    });
  };

  // Standalone diagnostic button: isolated from the automatic listening sequence.
  const testPersianMeaning = () => {
    const meaning = (selectedWords[index]?.meaning || "").trim();
    if (!meaning) {
      setMessage("برای این واژه معنی فارسی ثبت نشده است.");
      return;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(meaning);
      utterance.lang = "fa-IR";
      utterance.rate = 0.85;
      utterance.onerror = () => {
        const audio = new Audio("https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=fa&q=" + encodeURIComponent(meaning));
        audioRef.current = audio;
        audio.onended = () => { audioRef.current = null; };
        audio.onerror = () => { audioRef.current = null; setMessage("پخش آزمایشی فارسی ناموفق بود."); };
        audio.play().catch(() => { audioRef.current = null; setMessage("مرورگر اجازهٔ پخش صدای آزمایشی را نداد."); });
      };
      window.speechSynthesis.speak(utterance);
      setMessage("درخواست تلفظ معنی فارسی ارسال شد.");
    } else {
      setMessage("مرورگر از قابلیت گفتار پشتیبانی نمی‌کند.");
    }
  };

  const speakCurrent = useCallback((at: number) => {
    const list = wordsRef.current;
    if (!playingRef.current || !list.length || at >= list.length) {
      playingRef.current = false;
      setPlaying(false);
      if (at >= list.length) setMessage("این گروه به پایان رسید.");
      return;
    }
    const item = list[at];
    indexRef.current = at;
    setIndex(at);
    if (!( "speechSynthesis" in window)) {
      playingRef.current = false;
      setPlaying(false);
      setMessage("مرورگر این دستگاه از پخش گفتار پشتیبانی نمی‌کند.");
      return;
    }
    const speakNextWord = () => {
      if (!playingRef.current) return;
      timerRef.current = setTimeout(() => speakCurrent(at + 1), gapRef.current * 1000);
    };
    const meaning = (item.meaning || "").trim();
    const english = new SpeechSynthesisUtterance(item.word);
    english.lang = "en-US";
    english.rate = rateRef.current;
    english.onend = () => {
      if (!playingRef.current) return;
      if (!meaning) {
        speakNextWord();
        return;
      }
      timerRef.current = setTimeout(async () => {
        if (!playingRef.current) return;

        // Wait briefly for browser voices: on some phones getVoices() is initially empty.
        let voices = window.speechSynthesis.getVoices();
        if (!voices.length) {
          await new Promise<void>((resolve) => {
            let finished = false;
            const finish = () => {
              if (finished) return;
              finished = true;
              window.speechSynthesis.removeEventListener("voiceschanged", finish);
              resolve();
            };
            window.speechSynthesis.addEventListener("voiceschanged", finish);
            setTimeout(finish, 1200);
          });
          voices = window.speechSynthesis.getVoices();
        }
        if (!playingRef.current) return;
        const persianVoice = voices.find((voice) => /^fa([_-]|$)/i.test(voice.lang));

        if (persianVoice) {
          const persian = new SpeechSynthesisUtterance(meaning);
          persian.voice = persianVoice;
          persian.lang = persianVoice.lang || "fa-IR";
          persian.rate = rateRef.current;
          persian.onend = speakNextWord;
          persian.onerror = () => {
            if (!playingRef.current) return;
            playPersianAudioFallback(meaning, speakNextWord);
          };
          window.speechSynthesis.speak(persian);
        } else {
          playPersianAudioFallback(meaning, speakNextWord);
        }
      }, gapRef.current * 1000);
    };
    english.onerror = () => {
      if (!playingRef.current) return;
      setMessage("پخش تلفظ انگلیسی این واژه با مشکل روبه‌رو شد؛ واژهٔ بعدی پخش می‌شود.");
      speakNextWord();
    };
    window.speechSynthesis.speak(english);
  }, []);

  const start = useCallback(() => {
    if (!selectedWords.length) {
      setMessage("این پوشه هنوز واژه‌ای ندارد.");
      return;
    }
    if (!( "speechSynthesis" in window)) {
      setMessage("مرورگر این دستگاه از پخش گفتار پشتیبانی نمی‌کند.");
      return;
    }
    if (index >= selectedWords.length) {
      setIndex(0);
      indexRef.current = 0;
    }
    window.speechSynthesis.cancel();
    playingRef.current = true;
    setPlaying(true);
    setMessage("");
    speakCurrent(index >= selectedWords.length ? 0 : index);
  }, [index, selectedWords.length, speakCurrent]);

  const pause = () => {
    playingRef.current = false;
    setPlaying(false);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if ("speechSynthesis" in window) window.speechSynthesis.pause();
  };

  const resume = () => {
    if (!selectedWords.length) return;
    if ("speechSynthesis" in window && window.speechSynthesis.paused) {
      playingRef.current = true;
      setPlaying(true);
      window.speechSynthesis.resume();
    } else {
      start();
    }
  };

  const jump = (next: number) => {
    const bounded = Math.max(0, Math.min(selectedWords.length - 1, next));
    const wasPlaying = playingRef.current;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = ""; audioRef.current = null; }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    playingRef.current = wasPlaying;
    setIndex(bounded);
    indexRef.current = bounded;
    if (wasPlaying) speakCurrent(bounded);
  };

  useEffect(() => () => {
    playingRef.current = false;
    if (timerRef.current) clearTimeout(timerRef.current);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = ""; audioRef.current = null; }
  }, []);

  const current = selectedWords[index];
  const progress = selectedWords.length ? ((index + (playing ? 0.15 : 0)) / selectedWords.length) * 100 : 0;

  return (
    <main className="app-shell listening-shell">
      <header className="topbar">
        <a className="brand" href="/LEXORA/">
          <div className="brand-mark"><Headphones size={22}/></div>
          <div><div className="brand-name">LEXORA</div><div className="brand-sub">LISTENING PRACTICE</div></div>
        </a>
        <a className="btn btn-small" href="/LEXORA/"><ArrowRight size={15}/> بازگشت به بانک لغات</a>
      </header>

      <section className="panel listening-panel">
        <span className="eyebrow">LISTEN · REPEAT · REMEMBER</span>
        <h1>تمرین شنیداری تلفظ</h1>
        <p className="listening-intro">یک پوشه را انتخاب کن و اجازه بده واژه‌ها با فاصله و سرعت دلخواهت، یکی‌یکی خوانده شوند.</p>

        <div className="listening-field">
          <label htmlFor="listening-folder">انتخاب گروه یا پوشه</label>
          <select id="listening-folder" className="field" value={folderId} onChange={(event) => { stop(); setFolderId(event.target.value); setIndex(0); setMessage(""); }}>
            <option value="all">تمام واژه‌ها</option>
            {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
          </select>
          <small>{selectedWords.length} واژه در این مجموعه</small>
        </div>

        <div className="listening-word-card">
          <div className="listening-count">{selectedWords.length ? `واژهٔ ${index + 1} از ${selectedWords.length}` : "مجموعه خالی است"}</div>
          <div className="listening-word" dir="ltr">{current?.word || "LEXORA"}</div>\n          {current?.meaning?.trim() && <div className="listening-meaning" dir="auto">{current.meaning}</div>}
          {current?.meaning?.trim() && <button type="button" className="btn" onClick={testPersianMeaning} style={{ marginTop: "12px" }}><Volume2 size={16}/> تلفظ معنی فارسی</button>}
          <div className="listening-subtitle">{playing ? "در حال پخش؛ با دقت گوش کن…" : "برای شروع، دکمهٔ پخش را بزن."}</div>
          <div className="listening-progress"><span style={{ width: `${progress}%` }}/></div>
        </div>

        <div className="listening-controls">
          <button className="btn" onClick={() => jump(index - 1)} disabled={!selectedWords.length || index === 0}><SkipBack size={16}/> قبلی</button>
          {playing ? <button className="btn btn-primary" onClick={pause}><Pause size={17}/> مکث</button> : <button className="btn btn-primary" onClick={resume} disabled={!selectedWords.length}><Play size={17}/> {index > 0 && index < selectedWords.length ? "ادامه / پخش" : "شروع پخش"}</button>}
          <button className="btn" onClick={() => jump(index + 1)} disabled={!selectedWords.length || index >= selectedWords.length - 1}><SkipForward size={16}/> بعدی</button>
          <button className="btn" onClick={() => { stop(); setIndex(0); setMessage(""); }} disabled={!selectedWords.length}><RotateCcw size={16}/> از اول</button>
        </div>

        <div className="listening-settings">
          <div className="listening-setting">
            <label htmlFor="speech-rate"><span><Volume2 size={16}/> سرعت تلفظ</span><strong>{rate.toFixed(2)}×</strong></label>
            <input id="speech-rate" type="range" min="0.55" max="1.15" step="0.05" value={rate} onChange={(event) => setRate(Number(event.target.value))}/>
            <div className="range-labels"><span>آهسته</span><span>طبیعی</span></div>
          </div>
          <div className="listening-setting">
            <label htmlFor="speech-gap"><span>فاصلهٔ بین واژه‌ها</span><strong>{gap.toFixed(1)} ثانیه</strong></label>
            <input id="speech-gap" type="range" min="0.4" max="4" step="0.2" value={gap} onChange={(event) => setGap(Number(event.target.value))}/>
            <div className="range-labels"><span>کم</span><span>زیاد</span></div>
          </div>
        </div>
        {message && <p className="notice" role="status">{message}</p>}
        {!loaded && <p className="muted">در حال بارگذاری واژه‌ها…</p>}
      </section>
    </main>
  );
}
