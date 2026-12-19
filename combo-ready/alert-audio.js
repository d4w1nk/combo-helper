"use strict";

window.ComboReadyAlertAudio = (() => {
  let playing = false;
  let utterance = null;

  function voices() {
    return (window.speechSynthesis?.getVoices() ?? []).filter(voice => voice.localService);
  }

  function speak(text, voiceId) {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      return Promise.reject(new Error("Windows text-to-speech is unavailable."));
    }
    const voice = voices().find(entry => entry.voiceURI === voiceId);
    if (voiceId && !voice) return Promise.reject(new Error("The selected Windows voice is unavailable."));
    utterance = new SpeechSynthesisUtterance(text);
    if (voice) utterance.voice = voice;
    else utterance.lang = "en-US";
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("Windows voice did not finish playing. Try Test alert."));
        window.speechSynthesis.cancel();
      }, 12_000);
      utterance.onend = () => {
        clearTimeout(timer);
        resolve();
      };
      utterance.onerror = () => {
        clearTimeout(timer);
        reject(new Error("Could not play the Windows voice. Try Test alert."));
      };
      try {
        window.speechSynthesis.speak(utterance);
      } catch (error) {
        clearTimeout(timer);
        reject(error);
      }
    }).finally(() => { utterance = null; });
  }

  function playTones(audio, sound) {
    const notes = sound === "pulse" ? [520, 660] : [659.25, 880, 1174.66];
    const start = audio.currentTime + 0.015;
    notes.forEach((frequency, index) => {
      const when = start + index * 0.092;
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.type = sound === "pulse" ? "triangle" : "sine";
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0.001, when);
      volume.gain.exponentialRampToValueAtTime(0.12, when + 0.015);
      volume.gain.exponentialRampToValueAtTime(0.001, when + 0.17);
      tone.connect(volume).connect(audio.destination);
      tone.start(when);
      tone.stop(when + 0.18);
    });
    return new Promise(resolve => setTimeout(resolve, 430));
  }

  async function playClip(audio) {
    const bytes = Uint8Array.from(atob(window.ComboReadyKokoroClip), character => character.charCodeAt(0));
    const source = audio.createBufferSource();
    source.buffer = await audio.decodeAudioData(bytes.buffer);
    source.connect(audio.destination);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Kokoro playback timed out.")), 4000);
      source.onended = () => {
        clearTimeout(timer);
        resolve();
      };
      source.start();
    });
  }

  async function play({ sound, voice, phrase }) {
    if (sound === "off" || playing) return;
    playing = true;
    let audio;
    let resumeTimer;
    try {
      if (sound === "tts") {
        await speak(phrase, voice);
        return;
      }
      audio = new AudioContext();
      await Promise.race([
        audio.resume(),
        new Promise((_, reject) => {
          resumeTimer = setTimeout(() => reject(new Error("Audio is suspended. Try Test alert.")), 1200);
        }),
      ]);
      clearTimeout(resumeTimer);
      if (sound === "kokoro") await playClip(audio);
      else await playTones(audio, sound);
    } finally {
      clearTimeout(resumeTimer);
      if (audio) void audio.close().catch(() => {});
      playing = false;
    }
  }

  return { play, voices };
})();
