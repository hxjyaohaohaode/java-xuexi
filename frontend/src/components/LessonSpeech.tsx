import { useEffect, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';

export function LessonSpeech({ text }: { text: string }) {
  const [speaking, setSpeaking] = useState(false);
  const [rate, setRate] = useState('1');
  const [error, setError] = useState('');
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  useEffect(() => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    setSpeaking(false);
    setError('');
    return () => window.speechSynthesis.cancel();
  }, [text]);
  if (!supported) return null;
  function play() {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'zh-CN';
    utterance.rate = Number(rate);
    const voice = window.speechSynthesis.getVoices().find((item) => item.lang.startsWith('zh'));
    if (voice) utterance.voice = voice;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = (event) => {
      setSpeaking(false);
      if (!['interrupted', 'canceled'].includes(event.error))
        setError('当前设备未能朗读，可以继续阅读本页文字。');
    };
    setSpeaking(true);
    setError('');
    window.speechSynthesis.speak(utterance);
  }
  return (
    <div className="speech-controls">
      <button
        aria-pressed={speaking}
        onClick={() => {
          if (speaking) {
            window.speechSynthesis.cancel();
            setSpeaking(false);
          } else play();
        }}
      >
        {speaking ? <Square size={13} /> : <Volume2 size={14} />}{' '}
        {speaking ? '停止朗读' : '朗读本页'}
      </button>
      <select
        aria-label="朗读速度"
        value={rate}
        disabled={speaking}
        onChange={(event) => setRate(event.target.value)}
      >
        <option value="0.8">0.8×</option>
        <option value="1">1.0×</option>
        <option value="1.2">1.2×</option>
        <option value="1.5">1.5×</option>
      </select>
      <small role="status">{error || '使用设备语音'}</small>
    </div>
  );
}
