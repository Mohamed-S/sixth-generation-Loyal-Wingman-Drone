export type VoiceRole = "blue" | "red" | "sys" | "pilotBlue" | "pilotRed" | "pa";

interface VoiceProfile {
  pitch: number;
  rate: number;
  volume: number;
  label: string;
}

const PROFILES: Record<VoiceRole, VoiceProfile> = {
  blue: { pitch: 0.78, rate: 1.06, volume: 0.92, label: "APEX-AI" },
  red: { pitch: 0.52, rate: 0.94, volume: 0.92, label: "DRAGON-AI" },
  sys: { pitch: 0.86, rate: 1.0, volume: 0.86, label: "DIRECTOR" },
  pilotBlue: { pitch: 0.92, rate: 0.92, volume: 0.95, label: "APEX-1" },
  pilotRed: { pitch: 0.7, rate: 0.98, volume: 0.95, label: "DRAGON" },
  pa: { pitch: 0.58, rate: 0.88, volume: 0.95, label: "HAI FENG PA" },
};

/** Clean technical shorthand into crisp speakable English for Web Speech synthesis. */
function humanize(raw: string): string {
  return raw
    .replace(/APEX-AI\s*::\s*/gi, "")
    .replace(/DRAGON-AI\s*::\s*/gi, "")
    .replace(/TALON-(\d)/gi, "Talon $1")
    .replace(/APEX-1/gi, "Apex 1")
    .replace(/F\/X-27/gi, "F X 27")
    .replace(/F\/A-18s?/gi, "F A 18")
    .replace(/J-35/gi, "J 35")
    .replace(/AIM-260/gi, "AIM 260")
    .replace(/AIM-9X/gi, "AIM 9 X")
    .replace(/HHQ-9B/gi, "H H Q 9 B")
    .replace(/PL-15/gi, "P L 15")
    .replace(/PL-10/gi, "P L 10")
    .replace(/EMALS/gi, "E MALS")
    .replace(/CIWS/gi, "sea wiz")
    .replace(/EMCON/gi, "emission control")
    .replace(/IRST/gi, "infrared track")
    .replace(/ASCM/gi, "anti ship missile")
    .replace(/DEW/gi, "laser")
    .replace(/P\(synthetic\)=0\.(\d+)/gi, "synthetic probability $1 percent")
    .replace(/P\(survival\)=0\.(\d+)/gi, "survival probability $1 percent")
    .replace(/P\(track\)=0\.(\d+)/gi, "track probability $1 percent")
    .replace(/P\(success\)=0\.(\d+)/gi, "success probability $1 percent")
    .replace(/P\(flank\)=0\.(\d+)/gi, "flank probability $1 percent")
    .replace(/P\(kill\)=0\.(\d+)/gi, "kill probability $1 percent")
    .replace(/P=0\.(\d+)/gi, "probability $1 percent")
    .replace(/T\+(\d+)s/gi, "$1 seconds")
    .replace(/Δ/g, "delta ")
    .replace(/±/g, "plus or minus ")
    .replace(/→/g, ", ")
    .replace(/×(\d+)/g, "$1 ")
    .replace(/°/g, " degrees")
    .replace(/◈/g, "")
    .replace(/[|·]/g, ". ")
    .replace(/…/g, ". ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Browser-native robotic voice announcer using Web Speech API (zero external dependencies). */
export class VoiceSystem {
  private queue: { text: string; role: VoiceRole; speaker?: string }[] = [];
  private speaking = false;
  private muted = false;
  private paused = false;
  private preferredVoice: SpeechSynthesisVoice | null = null;
  activeSpeaker = "";
  activeRole: VoiceRole | null = null;

  constructor() {
    this.pickVoice();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.addEventListener?.("voiceschanged", this.pickVoice);
    }
  }

  private pickVoice = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const voices = window.speechSynthesis.getVoices();
    if (!voices.length) return;
    // Prefer a crisp English synthetic-sounding voice.
    this.preferredVoice =
      voices.find((v) => /en/i.test(v.lang) && /(google uk english male|daniel|alex|fred|microsoft david|zira|en-us)/i.test(v.name)) ??
      voices.find((v) => /^en/i.test(v.lang)) ??
      voices[0];
  };

  get isSpeaking() {
    return this.speaking;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (muted) this.clear();
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (paused) window.speechSynthesis.pause();
    else window.speechSynthesis.resume();
  }

  say(rawText: string, role: VoiceRole = "sys", speaker?: string, priority = false) {
    if (this.muted || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const text = humanize(rawText);
    if (!text) return;

    if (priority) {
      this.queue = [{ text, role, speaker }];
      window.speechSynthesis.cancel();
      this.speaking = false;
      this.pump();
      return;
    }

    // Avoid queueing duplicate adjacent phrases or backing up too far.
    if (this.queue.some((q) => q.text === text)) return;
    if (this.queue.length >= 4) this.queue.shift();
    this.queue.push({ text, role, speaker });
    if (!this.speaking) this.pump();
  }

  private pump() {
    if (this.muted || this.paused || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const next = this.queue.shift();
    if (!next) {
      this.speaking = false;
      this.activeSpeaker = "";
      this.activeRole = null;
      return;
    }
    const profile = PROFILES[next.role];
    const utterance = new SpeechSynthesisUtterance(next.text);
    if (this.preferredVoice) utterance.voice = this.preferredVoice;
    utterance.lang = this.preferredVoice?.lang ?? "en-US";
    utterance.pitch = profile.pitch;
    utterance.rate = profile.rate;
    utterance.volume = profile.volume;

    this.speaking = true;
    this.activeSpeaker = next.speaker ?? profile.label;
    this.activeRole = next.role;

    const finish = () => {
      this.speaking = false;
      this.activeSpeaker = "";
      this.activeRole = null;
      this.pump();
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    window.speechSynthesis.speak(utterance);
  }

  clear() {
    this.queue = [];
    this.speaking = false;
    this.activeSpeaker = "";
    this.activeRole = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  dispose() {
    this.clear();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.removeEventListener?.("voiceschanged", this.pickVoice);
    }
  }
}
