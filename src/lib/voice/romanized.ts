/**
 * Tamil written in English letters ("sales evlo irukku") in Tamil script, for
 * the ear only: a Tamil voice reads "irukku" by English rules, which nobody
 * understands. Only words known to be Tamil are changed. English trade words
 * and names stay as they are, since Tamil voices read those well. Pure.
 */

const WORDS: Record<string, string> = Object.fromEntries(
  `aachu ஆச்சு|aagala ஆகல|aagum ஆகும்|aagudhu ஆகுது|aana ஆனா|aanal ஆனால்|adhu அது|athu அது|adha அத|adhula அதுல|adhanaala அதனால|adhigam அதிகம்|athigam அதிகம்|andha அந்த|antha அந்த|anga அங்க|appuram அப்புறம்|apram அப்புறம்|aprom அப்புறம்|dhaan தான்|dhan தான்|thaan தான்|than தான்|edhu எது|edhuvum எதுவும்|ella எல்லா|ellaa எல்லா|ellam எல்லாம்|ellaam எல்லாம்|endha எந்த|enna என்ன|eppadi எப்படி|eppo எப்போ|evlo எவ்வளவு|ethana எத்தனை|idhu இது|ithu இது|idha இத|idhula இதுல|illa இல்ல|illai இல்லை|indha இந்த|intha இந்த|inga இங்க|innaiku இன்னைக்கு|innaikku இன்னைக்கு|innum இன்னும்|ippo இப்போ|irukku இருக்கு|iruku இருக்கு|irukkum இருக்கும்|irukkanga இருக்காங்க|irundhu இருந்து|irundhuchu இருந்துச்சு|irukka இருக்கா|kadai கடை|kadaila கடையில|kaasu காசு|kammi கம்மி|kammiya கம்மியா|kanakku கணக்கு|keela கீழ|konjam கொஞ்சம்|kooda கூட|kudukkanum குடுக்கணும்|kudunga குடுங்க|la ல|maasam மாசம்|masam மாசம்|maadham மாதம்|matrum மற்றும்|mattum மட்டும்|mela மேல|moththam மொத்தம்|motham மொத்தம்|mothama மொத்தமா|moththama மொத்தமா|mudiyadhu முடியாது|mudiyathu முடியாது|mudiyala முடியல|mudiyum முடியும்|munnadi முன்னாடி|naan நான்|naal நாள்|naalaiku நாளைக்கு|namma நம்ம|neenga நீங்க|nethu நேத்து|nga ங்க|oda ஓட|oru ஒரு|paarunga பாருங்க|panna பண்ண|pannunga பண்ணுங்க|pannuvanga பண்ணுவாங்க|pannala பண்ணல|pathi பத்தி|perusu பெருசு|podhum போதும்|poi போய்|poitu போயிட்டு|pona போன|pakkathula பக்கத்துல|rendu ரெண்டு|romba ரொம்ப|sari சரி|serthu சேர்த்து|solla சொல்ல|sollunga சொல்லுங்க|sollala சொல்லல|theriyum தெரியும்|theriyadhu தெரியாது|theriyaadhu தெரியாது|thirumba திரும்ப|unga உங்க|ungal உங்கள்|ungalukku உங்களுக்கு|vaanga வாங்க|vandhuchu வந்துச்சு|vandhadhu வந்தது|vara வர|varum வரும்|vaaram வாரம்|varusham வருஷம்|vendam வேண்டாம்|vendaam வேண்டாம்|venum வேணும்|vida விட|vera வேற|vithadhu வித்தது|vithuchu வித்துச்சு|vithurukku வித்திருக்கு|yaaru யாரு|yenna ஏன்னா`
    .split("|")
    .map((p) => p.split(" ") as [string, string]),
);
/** Endings joined to an English word: "branch-la", "supplier-ku", "April-oda". */
const ENDINGS: Record<string, string> = { la: "ல", ku: "க்கு", kku: "க்கு", oda: "ஓட", um: "உம்", nu: "ன்னு", a: "அ", ah: "ஆ", aa: "ஆ", laye: "லயே", ukku: "உக்கு" };

export const inTamilScript = (text: string) =>
  text
    .replace(/([A-Za-z]{2,})-(laye|ukku|kku|oda|um|nu|ah|aa|la|ku|a)(?![A-Za-z])/g, (_, word: string, end: string) => `${WORDS[word.toLowerCase()] ?? word} ${ENDINGS[end]}`)
    .replace(/(?<![\p{L}\p{N}])[A-Za-z]+(?![\p{L}\p{N}])/gu, (w) => WORDS[w.toLowerCase()] ?? w);

/** How many words of a text are Tamil in English letters. */
export const romanizedWords = (text: string) => (text.match(/[A-Za-z]+/g) ?? []).filter((w) => w.length > 2 && Object.hasOwn(WORDS, w.toLowerCase())).length;
