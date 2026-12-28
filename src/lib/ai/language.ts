/**
 * The language a question is written in, where its words make that clear.
 * Smaller models drift into Thunglish for English questions about an Indian
 * shop, so they are told which one it is. Null leaves it to the model.
 */
const THUNGLISH = /(?<![\p{L}\p{N}])(evlo|evalavu|evvalavu|ethana|ethanai|enna|ennanga|edhu|ethu|yaaru|yaru|eppadi|epdi|eppo|enga|inga|anga|iruk+a|iruk+u|irukku+dha|iru+kan?ga|illa|illai|innaiku|innaikku|innikki?|iniku|nethu|nethiku|naalaiku|indha|intha|andha|antha|maasam|maasa|masam|vaaram|varusham|kadai|kadaila|vida|kammi|adhigam|athigam|perusu|pannu|panna|pannanum|panrathu|panradhu|pannunga|kudu|kudukkanum|kudukanum|kaatu|kaattu|kaami|sollu|sollunga|vithadhu|vithuchu|aachu|aagudhu|venum|vendum|mudiyuma|motham|mothama)(?![\p{L}\p{N}])/iu;
const ENGLISH = /(?<![\p{L}\p{N}])(what|what's|which|who|when|where|why|how|is|are|was|were|do|does|did|can|could|should|will|the|of|and|our|my|we|show|give|tell|compare|list|for|from|with|please)(?![\p{L}\p{N}])/iu;
const PARTICLES = /(?<![\p{L}\p{N}])(la|ku|kku|oda)(?![\p{L}\p{N}])/iu;

export function languageOf(question: string): "en" | "ta" | "tanglish" | null {
  // "Tell me in Tamil" names the language itself.
  if (/\b(tamil|thunglish|tanglish|english)\b|தமிழ|ஆங்கில/iu.test(question)) return null;
  if (/[\u0B80-\u0BFF]{2}/.test(question)) return "ta";
  if (THUNGLISH.test(question)) return "tanglish";
  if (ENGLISH.test(question)) return "en";
  return PARTICLES.test(question) ? "tanglish" : null;
}

const HOW = /\bhow\s+(do|can|should|to)\b|\bsteps?\s+(to|for)\b|(?<![\p{L}])(eppadi|epdi|yeppadi)(?![\p{L}])(?!\s+(iruk|irun|pog|po[iy]))|எப்படி(?!\s*(இருக்|இருந்|போ))/iu;
const DO = /^\W*(please\s+|now\s+|can you\s+|could you\s+)*(cancel|refund|return(?=\s+(the|a|an|this|that|these)\b)|delete|remove|add|create|make|change|edit|update|transfer|move|approve|pay|order|invite|record|print|import|receive)\b|(?<![\p{L}])(cancel|refund|delete|remove|add|create|change|edit|update|transfer|approve|order|invite|print|return)\s+(pannu|pannunga|pannidu|pannidunga|panni\s*(du|vidu|kudu))(?![\p{L}])|(ரத்து|கேன்சல்|ரீஃபண்ட்|டெலிட்|நீக்க|மாற்ற|சேர்).*(செய்|பண்|விடு|கொடு)/iu;

/**
 * Whether a question asks how something is done, or to do it. The checked
 * instructions are then read before the model is asked: left to choose, a
 * small one makes up steps. A wrong yes costs one lookup and does no harm.
 */
export const asksHow = (question: string) => HOW.test(question) || DO.test(question);

/** Whether a question speaks of the branch the person is at. Only then is it named, since a small model would otherwise narrow every answer to it. */
export const meansHere = (question: string) => /\b(here|(this|my|current) (branch|shop|store|counter))\b|(?<![\p{L}])(inga|inge|ingu|(indha|intha) (branch|kadai|shop|store)\p{L}*|en (branch|kadai)\p{L}*)(?![\p{L}])|இங்க|இங்கு|இந்த (கிளை|கடை|பிராஞ்ச்)|என் (கிளை|கடை)/iu.test(question);
