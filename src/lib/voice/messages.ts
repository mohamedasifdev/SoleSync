import type { HearIn } from "./prefs";
import type { Phase, VoiceProblem } from "./session";

/** What voice mode says about itself, in the language the person speaks to it. */

type Two = { en: string; ta: string };
export const PHASES: Record<Phase, Two> = {
  ready: { en: "Tap and ask", ta: "தட்டிவிட்டு கேளுங்கள்" },
  permission: { en: "Allow the microphone", ta: "மைக்ரோஃபோனை அனுமதியுங்கள்" },
  listening: { en: "Listening", ta: "கேட்கிறேன்" },
  hearing: { en: "Working out your words", ta: "புரிந்துகொள்கிறேன்" },
  review: { en: "Is this right?", ta: "இது சரியா?" },
  thinking: { en: "Thinking", ta: "யோசிக்கிறேன்" },
  lookup: { en: "Reading your records", ta: "பதிவுகளைப் பார்க்கிறேன்" },
  speaking: { en: "Speaking", ta: "பதில் சொல்கிறேன்" },
  interrupted: { en: "Stopped", ta: "நிறுத்திவிட்டேன்" },
  error: { en: "That did not work", ta: "சரியாக வரவில்லை" },
  offline: { en: "No internet", ta: "இணைய இணைப்பு இல்லை" },
  quota: { en: "Free allowance used up", ta: "இன்றைய இலவச அளவு முடிந்தது" },
};

export const PROBLEMS: Record<VoiceProblem, Two> = {
  denied: { en: "The browser is not allowed to use the microphone. Allow it from the icon beside the address, then tap again. You can also type.", ta: "மைக்ரோஃபோனுக்கு அனுமதி இல்லை. முகவரிக்கு அருகில் உள்ள குறியீட்டில் அனுமதித்துவிட்டு மீண்டும் தட்டுங்கள். தட்டச்சும் செய்யலாம்." },
  no_mic: { en: "No microphone was found. Connect one, or type your question.", ta: "மைக்ரோஃபோன் எதுவும் இல்லை. ஒன்றை இணையுங்கள், அல்லது கேள்வியைத் தட்டச்சு செய்யுங்கள்." },
  mic_busy: { en: "Another app is using the microphone. Close it and try again.", ta: "வேறொரு செயலி மைக்ரோஃபோனைப் பயன்படுத்துகிறது. அதை மூடிவிட்டு மீண்டும் முயலுங்கள்." },
  mic_lost: { en: "The microphone was switched off or unplugged.", ta: "மைக்ரோஃபோன் துண்டிக்கப்பட்டது." },
  unsupported: { en: "This browser cannot turn speech into text. Use Chrome or Edge, or type here.", ta: "இந்த உலாவியால் பேச்சைப் புரிந்துகொள்ள முடியாது. Chrome அல்லது Edge பயன்படுத்துங்கள், அல்லது இங்கே தட்டச்சு செய்யுங்கள்." },
  language: { en: "This browser cannot listen in that language. Choose the other one, or type.", ta: "இந்த உலாவியால் இந்த மொழியைக் கேட்க முடியாது. வேறு மொழியைத் தேர்ந்தெடுங்கள், அல்லது தட்டச்சு செய்யுங்கள்." },
  no_speech: { en: "I did not hear anything. Tap and speak close to the microphone.", ta: "எதுவும் கேட்கவில்லை. தட்டிவிட்டு மைக்ரோஃபோன் அருகில் பேசுங்கள்." },
  unclear: { en: "I could not make out a question. Try once more, or type it.", ta: "கேள்வி புரியவில்லை. மீண்டும் சொல்லுங்கள், அல்லது தட்டச்சு செய்யுங்கள்." },
  network: { en: "The browser's speech service could not be reached. Check the internet, or type.", ta: "உலாவியின் பேச்சு சேவை கிடைக்கவில்லை. இணையத்தைச் சரிபாருங்கள், அல்லது தட்டச்சு செய்யுங்கள்." },
  no_voice: { en: "This device has no Tamil voice, so the answer is only on the screen. Microsoft Edge has one; on Android it comes with Google's speech app.", ta: "இந்தச் சாதனத்தில் தமிழ்க் குரல் இல்லை. பதில் திரையில் மட்டும் உள்ளது. Microsoft Edge உலாவியில் தமிழ்க் குரல் உண்டு." },
  voice_failed: { en: "The answer could not be read aloud. It is on the screen.", ta: "பதிலை வாசிக்க முடியவில்லை. அது திரையில் உள்ளது." },
  answer_failed: { en: "The question was not answered.", ta: "கேள்விக்குப் பதில் கிடைக்கவில்லை." },
  offline: { en: "Voice needs the internet. Billing on a prepared counter keeps working. Nothing you said is kept.", ta: "குரல் உதவிக்கு இணையம் தேவை. தயார் செய்த கவுண்டரில் பில் போடுவது தொடரும். நீங்கள் பேசியது எதுவும் சேமிக்கப்படவில்லை." },
  quota: { en: "Today's free AI allowance is used up. It starts again at 5:30 am India time. Reports still show every figure.", ta: "இன்றைய இலவச AI அளவு முடிந்தது. காலை 5:30 மணிக்கு மீண்டும் தொடங்கும். அறிக்கைகளில் எல்லா விவரங்களும் உண்டு." },
  resting: { en: "I stopped listening because it was quiet. Tap to go on.", ta: "அமைதியாக இருந்ததால் கேட்பதை நிறுத்திவிட்டேன். தொடர தட்டுங்கள்." },
  hidden: { en: "Listening stopped when you left the page.", ta: "பக்கத்தை விட்டு வெளியேறியதால் கேட்பது நின்றது." },
};
export const inWords = (t: Two, hearIn: HearIn) => (hearIn === "ta-IN" ? t.ta : t.en);
