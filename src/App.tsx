import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AudioLines, AudioWaveform, BookOpen, ChevronDown, CircleHelp, Download,
  FileAudio, FileCode2, FlaskConical, FolderOpen, Headphones, Info, Music2, Pause,
  Play, Plus, Radio, RefreshCw, Save, SlidersHorizontal, Sparkles, Upload, Waves,
} from 'lucide-react';
import {
  analyseExpression, bufferToWav, createExactFile, createExpressionFromComponents,
  createToneBuffer, decodeAudioFile, decodeMathMusic, noteNameToFrequency, chordFrequencies, MAX_BYTES, MAX_SECONDS,
  schedulePlaybackEnvelope, schedulePlaybackFadeOut,
} from './audio';
import { downloadMathMusic, parseMathMusic, type MathMusicFile } from './format';

type Tab = 'convert' | 'compose' | 'decode' | 'lab';
type Component = { frequency: number; amplitude: number; phase: number; waveform: 'sine' | 'square' | 'sawtooth' | 'triangle'; pan: number; envelope: { attack: number; decay: number; sustain: number; release: number } };

const initialComponents: Component[] = [
  { frequency: 220, amplitude: 0.48, phase: 0, waveform: 'sine', pan: 0, envelope: { attack: 0.02, decay: 0.08, sustain: 0.75, release: 0.12 } },
  { frequency: 330, amplitude: 0.28, phase: 0, waveform: 'sine', pan: 0, envelope: { attack: 0.02, decay: 0.08, sustain: 0.75, release: 0.12 } },
  { frequency: 440, amplitude: 0.18, phase: 0, waveform: 'sine', pan: 0, envelope: { attack: 0.02, decay: 0.08, sustain: 0.75, release: 0.12 } },
];

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

function WavePreview({ seed = 0 }: { seed?: number }) {
  const bars = useMemo(() => Array.from({ length: 92 }, (_, i) => {
    const wave = Math.sin(i * 0.24 + seed) * 0.42 + Math.sin(i * 0.071 + seed * 2) * 0.24;
    return Math.max(5, Math.abs(wave) * 65 + 5 + ((i * 17) % 13));
  }), [seed]);
  return <div className="wave-preview" aria-label="Decorative waveform">
    {bars.map((height, i) => <i key={i} style={{ height: `${height}%`, opacity: 0.35 + (i % 7) / 10 }} />)}
  </div>;
}

function App() {
  const [tab, setTab] = useState<Tab>('convert');
  const [title, setTitle] = useState('Untitled composition');
  const [duration, setDuration] = useState(8);
  const [components, setComponents] = useState<Component[]>(initialComponents);
  const [equation, setEquation] = useState('');
  const [noteInput, setNoteInput] = useState('A4');
  const [chordQuality, setChordQuality] = useState<'major' | 'minor' | 'diminished' | 'augmented'>('major');
  const [currentFile, setCurrentFile] = useState<MathMusicFile | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [playing, setPlaying] = useState(false);
  const [message, setMessage] = useState('Your audio stays on this device. Nothing is uploaded.');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [progress, setProgress] = useState(0);
  const [selectedMode, setSelectedMode] = useState<'exact' | 'expression'>('exact');
  const inputRef = useRef<HTMLInputElement>(null);
  const mathRef = useRef<HTMLInputElement>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const startedAt = useRef(0);
  const animationRef = useRef<number>(0);

  const equationFor = (items: Component[]) => items.map(c => `${c.amplitude.toFixed(3)}*${c.waveform}(2*pi*${c.frequency.toFixed(2)}*t+${c.phase.toFixed(3)})@${c.pan.toFixed(2)}!${c.envelope.attack.toFixed(2)},${c.envelope.decay.toFixed(2)},${c.envelope.sustain.toFixed(2)},${c.envelope.release.toFixed(2)}`).join(' + ');
  useEffect(() => { setEquation(equationFor(components)); }, [components]);

  useEffect(() => () => {
    sourceRef.current?.stop();
    cancelAnimationFrame(animationRef.current);
  }, []);

  const stop = () => {
    const source = sourceRef.current;
    if (source) {
      sourceRef.current = null;
      const now = source.context.currentTime;
      const gain = gainRef.current;
      gainRef.current = null;
      // A short release avoids a discontinuity when stopping playback.
      if (gain) {
        schedulePlaybackFadeOut(gain.gain, now, gain.gain.value);
      }
      try { source.stop(now + 0.03); } catch { /* The source may already have ended. */ }
    }
    setPlaying(false);
    setProgress(0);
    cancelAnimationFrame(animationRef.current);
  };

  const play = (buffer = audioBuffer) => {
    if (!buffer) return;
    stop();
    const context = new AudioContext();
    const source = context.createBufferSource();
    const gain = context.createGain();
    gainRef.current = gain;
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(context.destination);
    const now = context.currentTime;
    schedulePlaybackEnvelope(gain.gain, now, buffer.duration);
    source.onended = () => {
      if (sourceRef.current === source) {
        sourceRef.current = null;
        gainRef.current = null;
        setPlaying(false);
        setProgress(0);
        cancelAnimationFrame(animationRef.current);
      }
      void context.close();
    };
    sourceRef.current = source;
    source.start();
    startedAt.current = performance.now();
    setPlaying(true);
    const tick = () => {
      if (sourceRef.current !== source) return;
      const elapsed = (performance.now() - startedAt.current) / 1000;
      setProgress(Math.min(100, elapsed / buffer.duration * 100));
      if (elapsed < buffer.duration) animationRef.current = requestAnimationFrame(tick);
    };
    animationRef.current = requestAnimationFrame(tick);
  };

  const handleAudio = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const decoded = await decodeAudioFile(file);
      setAudioBuffer(decoded);
      setTitle(file.name.replace(/\.[^.]+$/, ''));
      setCurrentFile(null);
      setMessage(`Loaded ${file.name} · ${decoded.duration.toFixed(2)} seconds · ${decoded.numberOfChannels} channel(s)`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not read this audio file.');
    } finally { setBusy(false); }
  };

  const convert = () => {
    if (!audioBuffer) return;
    setBusy(true);
    try {
      const result = selectedMode === 'exact'
        ? createExactFile(title, audioBuffer)
        : analyseExpression(audioBuffer, title);
      setCurrentFile(result);
      downloadMathMusic(result);
      setMessage(selectedMode === 'exact'
        ? 'Exact representation exported. It preserves the decoded browser PCM samples.'
        : 'Expression representation exported. This is a compact, intentionally approximate spectral model.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Conversion failed.');
    } finally { setBusy(false); }
  };

  const loadMathFile = async (file?: File) => {
    if (!file) return;
    try {
      const parsed = parseMathMusic(await file.text());
      setCurrentFile(parsed);
      setTitle(parsed.title);
      const decoded = decodeMathMusic(parsed);
      setAudioBuffer(decoded);
      setTab('decode');
      setMessage(`Opened ${file.name} · ${parsed.representation.kind} representation`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not open this Mathmusic file.');
    }
  };

  const updateComponent = <K extends keyof Component,>(index: number, key: K, value: Component[K]) => {
    setComponents(old => old.map((item, i) => i === index ? { ...item, [key]: value } : item));
  };

  const buildComposition = () => {
    const buffer = createToneBuffer(44100, duration, components);
    setAudioBuffer(buffer);
    const file = createExpressionFromComponents(title, duration, components);
    setCurrentFile(file);
    setMessage('Composition rendered locally. Preview it or export the .mathmusic project.');
  };

  const parseEquation = () => {
    const terms = equation.split(/\s*\+\s*/);
    const parsed: Component[] = [];
    for (const term of terms) {
      const match = term.match(/^\s*(-?[\d.]+)\s*\*?\s*(sin|sine|square|sawtooth|triangle)\s*\(\s*2\s*\*\s*pi\s*\*\s*([\d.]+)\s*\*\s*t(?:\s*\+\s*(-?[\d.]+))?\s*\)\s*(?:@\s*(-?[\d.]+))?(?:!([\d.]+),([\d.]+),([\d.]+),([\d.]+))?\s*$/i);
      if (!match) {
        setMessage('Use A*wave(2*pi*f*t+phase)@pan, joined with +. Example: 0.5*square(2*pi*440*t+0)@-0.2');
        return;
      }
      parsed.push({ amplitude: Number(match[1]), waveform: match[2].toLowerCase() === 'sin' ? 'sine' : match[2].toLowerCase() as Component['waveform'], frequency: Number(match[3]), phase: Number(match[4] ?? 0), pan: Number(match[5] ?? 0), envelope: { attack: Number(match[6] ?? 0.02), decay: Number(match[7] ?? 0.08), sustain: Number(match[8] ?? 0.75), release: Number(match[9] ?? 0.12) } });
    }
    if (!parsed.length || parsed.some(p => !Number.isFinite(p.frequency) || p.frequency <= 0 || p.frequency > 20000 || !Number.isFinite(p.amplitude) || Math.abs(p.amplitude) > 1 || Math.abs(p.pan) > 1 || p.envelope.attack < 0 || p.envelope.decay < 0 || p.envelope.release < 0 || p.envelope.sustain < 0 || p.envelope.sustain > 1)) {
      setMessage('Use frequencies between 0 and 20,000 Hz.');
      return;
    }
    setComponents(parsed);
    const buffer = createToneBuffer(44100, duration, parsed);
    setAudioBuffer(buffer);
    const file = createExpressionFromComponents(title, duration, parsed);
    setCurrentFile(file);
    setMessage(`Parsed ${parsed.length} oscillator(s) and rendered the result.`);
  };

  const exportWav = () => {
    if (!audioBuffer) return;
    const url = URL.createObjectURL(bufferToWav(audioBuffer));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `${title || 'mathmusic'}.wav`; anchor.click();
    URL.revokeObjectURL(url);
  };

  const navItems: { id: Tab; label: string; icon: typeof Waves; detail: string }[] = [
    { id: 'convert', label: 'Converter', icon: AudioWaveform, detail: 'Audio to mathematics' },
    { id: 'compose', label: 'Composer', icon: SlidersHorizontal, detail: 'Build sound from functions' },
    { id: 'decode', label: 'Decoder', icon: FileCode2, detail: 'Mathematics to audio' },
    { id: 'lab', label: 'Laboratory', icon: FlaskConical, detail: 'Inspect the signal' },
  ];

  return <div className="app-shell">
    <header className="topbar">
      <a className="brand" href="#home" onClick={e => { e.preventDefault(); setTab('convert'); }}>
        <span className="brand-mark"><AudioLines size={21} /></span>
        <span>mathmusic<span className="brand-period">.</span></span>
      </a>
      <div className="topbar-center"><span className="live-dot" /> LOCAL SESSION <span className="topbar-divider">/</span> NO CLOUD</div>
      <div className="topbar-actions">
        <button className="icon-button" title="About Mathmusic" onClick={() => setMessage('Mathmusic is a local-first mathematical music studio. Your audio is processed entirely in this browser.')}><CircleHelp size={17}/></button>
        <span className="privacy-pill"><span /> PRIVATE BY DESIGN</span>
      </div>
    </header>

    <div className="workspace">
      <aside className="sidebar">
        <div className="side-label">WORKSPACE</div>
        <nav>{navItems.map(item => {
          const Icon = item.icon;
          return <button key={item.id} className={`nav-item ${tab === item.id ? 'active' : ''}`} onClick={() => setTab(item.id)}>
            <Icon size={18}/><span>{item.label}</span>{tab === item.id && <span className="nav-active-dot"/>}
          </button>;
        })}</nav>
        <div className="sidebar-bottom">
          <div className="side-label">YOUR SESSION</div>
          <div className="session-card"><div className="session-icon"><Radio size={16}/></div><div><strong>Offline-ready</strong><small>Audio never leaves here</small></div></div>
          <div className="version-label">MATHMUSIC · 0.1.0</div>
        </div>
      </aside>

      <main className="main-content">
        <div className="page-heading">
          <div><div className="eyebrow">THE MATHEMATICS OF SOUND</div><h1>{navItems.find(n => n.id === tab)?.label}<span>.</span></h1>
            <p>{navItems.find(n => n.id === tab)?.detail} <span className="heading-separator">·</span> Processed entirely in your browser.</p>
          </div>
          <button className="button button-quiet" onClick={() => mathRef.current?.click()}><FolderOpen size={16}/> Open .mathmusic</button>
          <input ref={mathRef} type="file" accept=".mathmusic,application/json" hidden onChange={e => { void loadMathFile(e.target.files?.[0]); e.currentTarget.value = ''; }}/>
        </div>

        {tab === 'convert' && <section className="content-grid">
          <div className="panel upload-panel">
            <div className="panel-top"><div><span className="section-index">01 / INPUT</span><h2>Bring a sound into the lab</h2><p>Drop a short audio clip. It stays on this device.</p></div><span className="panel-icon"><Upload size={19}/></span></div>
            <div className={`drop-zone ${dragging ? 'dragging' : ''}`} onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={e => { e.preventDefault(); setDragging(false); void handleAudio(e.dataTransfer.files[0]); }} onClick={() => inputRef.current?.click()}>
              <div className="upload-glyph"><FileAudio size={24}/></div><strong>{busy ? 'Processing locally…' : 'Drop your audio here'}</strong><span>or <em>browse files</em> on your device</span>
              <div className="format-tags"><span>MP3</span><span>WAV</span><span>FLAC</span><span>OGG</span><span>M4A*</span></div>
              <small>MAX 15 SECONDS <b>·</b> 10 MB <b>·</b> NO UPLOAD</small>
              <input ref={inputRef} type="file" accept="audio/*" hidden onChange={e => { void handleAudio(e.target.files?.[0]); e.currentTarget.value = ''; }}/>
            </div>
            <div className="privacy-note"><Info size={15}/><span>Audio is decoded with the browser's native audio engine. Nothing is sent to a server.</span></div>
          </div>
          <div className="panel representation-panel">
            <div className="panel-top"><div><span className="section-index">02 / REPRESENTATION</span><h2>Choose your mathematics</h2><p>Two ways to describe the same sound.</p></div><span className="panel-icon"><Activity size={19}/></span></div>
            <div className="mode-options">
              <button className={`mode-card ${selectedMode === 'exact' ? 'selected' : ''}`} onClick={() => setSelectedMode('exact')}>
                <div className="mode-card-head"><span className="mode-symbol">∿</span><span className="mode-check">{selectedMode === 'exact' ? '✓' : ''}</span></div>
                <strong>Exact</strong><span>Sample-preserving</span><p>Stores decoded PCM samples for faithful reconstruction.</p><small>HIGHER FILE SIZE</small>
              </button>
              <button className={`mode-card ${selectedMode === 'expression' ? 'selected' : ''}`} onClick={() => setSelectedMode('expression')}>
                <div className="mode-card-head"><span className="mode-symbol">ƒ(x)</span><span className="mode-check">{selectedMode === 'expression' ? '✓' : ''}</span></div>
                <strong>Expression</strong><span>Spectral approximation</span><p>Extracts dominant sinusoidal components that can be explored.</p><small>COMPACT · EDITABLE</small>
              </button>
            </div>
            <label className="field-label">PROJECT NAME<input value={title} onChange={e => setTitle(e.target.value)} /></label>
            <button className="button button-primary full-button" disabled={!audioBuffer || busy} onClick={convert}><Sparkles size={16}/>{busy ? 'Working…' : `Convert to ${selectedMode === 'exact' ? 'Exact' : 'Expression'} · Export .mathmusic`}</button>
            {audioBuffer && <div className="loaded-audio"><div className="loaded-icon"><Music2 size={16}/></div><div><strong>{title}</strong><small>{audioBuffer.duration.toFixed(2)} sec · {audioBuffer.sampleRate.toLocaleString()} Hz · {audioBuffer.numberOfChannels} ch</small></div><button onClick={() => playing ? stop() : play(audioBuffer)} className="mini-play">{playing ? <Pause size={15}/> : <Play size={15}/>}</button></div>}
          </div>
        </section>}

        {tab === 'compose' && <section className="panel composer-panel">
          <div className="panel-top"><div><span className="section-index">SOUND DESIGN / VISUAL MODE</span><h2>Build a sound from its ingredients</h2><p>Layer pure tones. Every control changes the resulting equation.</p></div><span className="panel-icon"><Waves size={19}/></span></div>
          <div className="composer-toolbar"><label className="field-label">PROJECT NAME<input value={title} onChange={e => setTitle(e.target.value)}/></label><label className="field-label duration-field">DURATION <span>{duration}s</span><input type="range" min="1" max="15" value={duration} onChange={e => setDuration(Number(e.target.value))}/></label></div>
          <div className="wave-stage"><div className="wave-stage-label"><span>COMPOSITE SIGNAL</span><span>PREVIEW · {duration}.0 SEC</span></div><WavePreview seed={components.reduce((a, c) => a + c.frequency / 100, 0)}/></div>
          <div className="component-list">{components.map((item, index) => <div className="component-row" key={index}>
            <div className="component-number">{String(index + 1).padStart(2, '0')}</div>
            <div className="component-main"><div className="component-title"><strong>Oscillator {index + 1}</strong><span>{item.frequency.toFixed(1)} Hz · {item.waveform}</span></div>
              <label>FREQUENCY <input type="range" min="40" max="2000" step="1" value={item.frequency} onChange={e => updateComponent(index, 'frequency', Number(e.target.value))}/></label>
              <label>AMPLITUDE <input type="range" min="0" max="1" step="0.01" value={item.amplitude} onChange={e => updateComponent(index, 'amplitude', Number(e.target.value))}/></label>
              <label>WAVEFORM <select value={item.waveform} onChange={e => updateComponent(index, 'waveform', e.target.value as Component['waveform'])}><option value="sine">Sine</option><option value="square">Square</option><option value="sawtooth">Sawtooth</option><option value="triangle">Triangle</option></select></label>
              <label>PHASE <input type="range" min={-Math.PI} max={Math.PI} step="0.01" value={item.phase} onChange={e => updateComponent(index, 'phase', Number(e.target.value))}/><span>{item.phase.toFixed(2)}</span></label>
              <label>STEREO PAN <input type="range" min="-1" max="1" step="0.01" value={item.pan} onChange={e => updateComponent(index, 'pan', Number(e.target.value))}/><span>{item.pan.toFixed(2)}</span></label>
              <div className="adsr-controls">{(['attack','decay','sustain','release'] as const).map(key => <label key={key}>{key.toUpperCase()} <input type="range" min="0" max={key === 'sustain' ? 1 : 0.5} step="0.01" value={item.envelope[key]} onChange={e => setComponents(old => old.map((c,i) => i === index ? { ...c, envelope: { ...c.envelope, [key]: Number(e.target.value) } } : c))}/></label>)}</div>
            </div>
            <button className="remove-component" title="Remove oscillator" disabled={components.length === 1} onClick={() => setComponents(old => old.filter((_, i) => i !== index))}>×</button>
          </div>)}</div>
          <div className="composer-actions"><button className="button button-quiet" disabled={components.length >= 12} onClick={() => setComponents(old => [...old, { frequency: 550, amplitude: 0.15, phase: 0, waveform: 'sine', pan: 0, envelope: { attack: 0.02, decay: 0.08, sustain: 0.75, release: 0.12 } }])}><Plus size={15}/> Add oscillator</button><button className="button button-primary" onClick={buildComposition}><Play size={15}/> Render & preview</button></div>
          <div className="note-tools"><input aria-label="Musical note" value={noteInput} onChange={e => setNoteInput(e.target.value)} placeholder="e.g. A4"/><button className="button button-quiet" onClick={() => { const frequency = noteNameToFrequency(noteInput); if (!frequency) { setMessage('Enter a note such as C4, F#3 or Bb4.'); return; } setComponents(old => [...old, { frequency, amplitude: 0.22, phase: 0, waveform: 'sine', pan: 0, envelope: { attack: 0.02, decay: 0.08, sustain: 0.75, release: 0.12 } }]); }}>Add note</button><select aria-label="Chord quality" value={chordQuality} onChange={e => setChordQuality(e.target.value as typeof chordQuality)}><option value="major">Major</option><option value="minor">Minor</option><option value="diminished">Diminished</option><option value="augmented">Augmented</option></select><button className="button button-quiet" onClick={() => { const notes = chordFrequencies(noteInput, chordQuality); if (!notes.length) { setMessage('Enter a chord root such as C4 or F#3.'); return; } setComponents(old => [...old, ...notes.map((frequency, i) => ({ frequency, amplitude: 0.18, phase: 0, waveform: 'sine' as const, pan: (i-1)*0.35, envelope: { attack: 0.02, decay: 0.08, sustain: 0.75, release: 0.12 } }))].slice(0, 12)); }}>Add chord</button></div>
          <div className="equation-preview"><span>LIVE EQUATION</span><code>{equationFor(components)}</code></div>
          {audioBuffer && <Player buffer={audioBuffer} playing={playing} progress={progress} onPlay={() => play(audioBuffer)} onStop={stop} onWav={exportWav} onExport={() => currentFile && downloadMathMusic(currentFile)}/>}
        </section>}

        {tab === 'decode' && <section className="content-grid decode-grid">
          <div className="panel decode-panel"><div className="panel-top"><div><span className="section-index">01 / OPEN PROJECT</span><h2>Give mathematics a voice</h2><p>Open a .mathmusic file to reconstruct its sound.</p></div><span className="panel-icon"><Headphones size={19}/></span></div>
            <div className="decode-drop" onClick={() => mathRef.current?.click()}><FileCode2 size={27}/><strong>Choose a .mathmusic file</strong><span>or use the Open button above</span></div>
            {currentFile && <div className="file-summary"><div className="loaded-icon"><FileCode2 size={17}/></div><div><strong>{currentFile.title}</strong><small>{currentFile.representation.kind.toUpperCase()} REPRESENTATION · VERSION {currentFile.version}</small></div><span className="file-ready">READY</span></div>}
          </div>
          <div className="panel decode-panel"><div className="panel-top"><div><span className="section-index">02 / PLAYBACK</span><h2>Listen to the result</h2><p>Simple playback, with deeper inspection one click away.</p></div><span className="panel-icon"><Play size={19}/></span></div>
            {audioBuffer ? <Player buffer={audioBuffer} playing={playing} progress={progress} onPlay={() => play(audioBuffer)} onStop={stop} onWav={exportWav} onExport={() => currentFile && downloadMathMusic(currentFile)}/> : <div className="empty-player"><Waves size={24}/><span>Your reconstructed audio will appear here.</span></div>}
          </div>
        </section>}

        {tab === 'lab' && <section className="panel lab-panel">
          <div className="panel-top"><div><span className="section-index">SIGNAL INSPECTION</span><h2>Look inside the sound</h2><p>Inspect the current audio buffer and its mathematical representation.</p></div><span className="panel-icon"><FlaskConical size={19}/></span></div>
          {audioBuffer ? <><div className="wave-stage lab-wave"><div className="wave-stage-label"><span>AMPLITUDE OVER TIME</span><span>{audioBuffer.duration.toFixed(2)} SEC</span></div><WavePreview seed={audioBuffer.duration}/></div>
            <div className="lab-stats"><div><small>DURATION</small><strong>{audioBuffer.duration.toFixed(2)}<i> sec</i></strong></div><div><small>SAMPLE RATE</small><strong>{(audioBuffer.sampleRate / 1000).toFixed(1)}<i> kHz</i></strong></div><div><small>CHANNELS</small><strong>{audioBuffer.numberOfChannels}</strong></div><div><small>REPRESENTATION</small><strong>{currentFile?.representation.kind ?? 'PCM'}</strong></div></div>
            {currentFile?.representation.kind === 'expression' && <div className="partial-inspector"><div className="wave-stage-label"><span>FIRST FRAME · DOMINANT PARTIALS</span><span>{currentFile.representation.frames[0]?.partials.length ?? 0} COMPONENTS</span></div>
              {(currentFile.representation.frames[0]?.partials ?? []).slice(0, 12).map((p, i) => <div className="partial-row" key={i}><span>{String(i + 1).padStart(2, '0')}</span><strong>{p.frequency.toFixed(1)} Hz</strong><div className="partial-track"><i style={{ width: `${Math.min(100, p.amplitude * 500)}%`}}/></div><small>{p.amplitude.toFixed(4)}</small></div>)}
            </div>}
          </> : <div className="empty-lab"><Activity size={30}/><strong>No signal loaded yet</strong><span>Import audio, open a Mathmusic file, or create a composition to begin inspecting.</span><button className="button button-quiet" onClick={() => setTab('convert')}>Go to converter</button></div>}
        </section>}

        {tab === 'compose' && <section className="panel equation-panel">
          <div className="panel-top"><div><span className="section-index">ADVANCED / EQUATION EDITOR</span><h2>Write the sound yourself</h2><p>Enter a sum of sinusoidal functions. No code execution or eval.</p></div><span className="panel-icon">ƒ(x)</span></div>
          <textarea value={equation} onChange={e => setEquation(e.target.value)} spellCheck={false}/>
          <div className="equation-help"><strong>SUPPORTED GRAMMAR</strong><code>A*square(2*pi*f*t+phase)@pan!attack,decay,sustain,release</code><span>Waveforms: sine, square, sawtooth, triangle. Phase is in radians; pan ranges from -1 (left) to +1 (right). ADSR values are seconds, except sustain (0–1). No code is executed.</span></div>
          <div className="composer-actions"><button className="button button-quiet" onClick={() => setEquation('0.5*sine(2*pi*440*t+0)@0')}>Load example</button><button className="button button-primary" onClick={parseEquation}><Sparkles size={15}/> Parse & render</button></div>
          {audioBuffer && <Player buffer={audioBuffer} playing={playing} progress={progress} onPlay={() => play(audioBuffer)} onStop={stop} onWav={exportWav} onExport={() => currentFile && downloadMathMusic(currentFile)}/>}
        </section>}

        <div className="status-line"><span className="status-indicator"/><span>{message}</span><span className="status-right">LOCAL PROCESSING ONLY</span></div>
        <footer><span>© 2026 MATHMUSIC</span><span>BUILT FOR THE CURIOUS <span className="footer-star">✳</span></span><span>NO SERVER. NO SIGNAL LEAVES.</span></footer>
      </main>
    </div>
  </div>;
}

function Player({ buffer, playing, progress, onPlay, onStop, onWav, onExport }: {
  buffer: AudioBuffer; playing: boolean; progress: number; onPlay: () => void;
  onStop: () => void; onWav: () => void; onExport: () => void;
}) {
  return <div className="player-card">
    <div className="player-top"><div className="player-art"><AudioWaveform size={21}/></div><div><strong>Audio preview</strong><small>{buffer.duration.toFixed(2)} seconds · {buffer.sampleRate.toLocaleString()} Hz</small></div><span className="player-live">LOCAL</span></div>
    <div className="player-progress"><i style={{ width: `${progress}%` }}/></div>
    <div className="player-controls"><button className="play-button" onClick={playing ? onStop : onPlay}>{playing ? <Pause size={17}/> : <Play size={17}/>}</button><span>{playing ? 'PLAYING' : 'READY'}</span><span className="player-spacer"/><button className="button button-quiet small-button" onClick={onWav}><Download size={14}/> WAV</button><button className="button button-quiet small-button" onClick={onExport}><Save size={14}/> .MATHMUSIC</button></div>
  </div>;
}

export default App;