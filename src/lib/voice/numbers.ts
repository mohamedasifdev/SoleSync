/**
 * Whole numbers in words, the way they are counted in India: lakhs and crores.
 * Many English voices read "1,20,000" digit by digit or as something else, so
 * amounts are written out before they are spoken. Pure.
 */

const EN = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

export function numberInEnglish(n: number): string {
  if (n < 20) return EN[n];
  if (n < 100) return EN_TENS[Math.floor(n / 10)] + (n % 10 ? `-${EN[n % 10]}` : "");
  for (const [size, name] of [[1e7, "crore"], [1e5, "lakh"], [1000, "thousand"], [100, "hundred"]] as const) {
    if (n < size) continue;
    const rest = n % size;
    return `${numberInEnglish(Math.floor(n / size))} ${name}${rest ? ` ${numberInEnglish(rest)}` : ""}`;
  }
  return String(n);
}

const TA = ["பூஜ்ஜியம்", "ஒன்று", "இரண்டு", "மூன்று", "நான்கு", "ஐந்து", "ஆறு", "ஏழு", "எட்டு", "ஒன்பது", "பத்து", "பதினொன்று", "பன்னிரண்டு", "பதிமூன்று", "பதினான்கு", "பதினைந்து", "பதினாறு", "பதினேழு", "பதினெட்டு", "பத்தொன்பது"];
/** Alone, and with a number after it. */
const TA_TENS = [["", ""], ["", ""], ["இருபது", "இருபத்தி"], ["முப்பது", "முப்பத்தி"], ["நாற்பது", "நாற்பத்தி"], ["ஐம்பது", "ஐம்பத்தி"], ["அறுபது", "அறுபத்தி"], ["எழுபது", "எழுபத்தி"], ["எண்பது", "எண்பத்தி"], ["தொண்ணூறு", "தொண்ணூற்றி"]];
const TA_HUNDREDS = [["", ""], ["நூறு", "நூற்று"], ["இருநூறு", "இருநூற்று"], ["முந்நூறு", "முந்நூற்று"], ["நானூறு", "நானூற்று"], ["ஐநூறு", "ஐநூற்று"], ["அறுநூறு", "அறுநூற்று"], ["எழுநூறு", "எழுநூற்று"], ["எண்ணூறு", "எண்ணூற்று"], ["தொள்ளாயிரம்", "தொள்ளாயிரத்து"]];

/** 2 to 99 thousands: the number and "ஆயிரம்" become one word. */
function taThousands(n: number): string {
  if (n === 1) return "ஆயிரம்";
  if (n === 5) return "ஐயாயிரம்";
  if (n === 11) return "பதினோராயிரம்";
  if (n > 20 && n % 10 === 1) return `${TA_TENS[Math.floor(n / 10)][1]} ஓராயிரம்`;
  if (n > 20 && n % 10 === 5) return `${TA_TENS[Math.floor(n / 10)][1]} ஐயாயிரம்`;
  return `${numberInTamil(n).replace(/ு$/u, "ா")}யிரம்`;
}

export function numberInTamil(n: number): string {
  if (n < 20) return TA[n];
  if (n < 100) return n % 10 ? `${TA_TENS[Math.floor(n / 10)][1]} ${TA[n % 10]}` : TA_TENS[n / 10][0];
  if (n < 1000) {
    const [alone, joined] = TA_HUNDREDS[Math.floor(n / 100)];
    return n % 100 ? `${joined} ${numberInTamil(n % 100)}` : alone;
  }
  // "ஆயிரம்" becomes "ஆயிரத்து" and "லட்சம்" "லட்சத்து" when more follows.
  const joined = (word: string, rest: number) => (rest ? `${word.replace(/ம்$/u, "த்து")} ${numberInTamil(rest)}` : word);
  if (n < 1e5) return joined(taThousands(Math.floor(n / 1000)), n % 1000);
  const count = (k: number) => (k === 1 ? "ஒரு" : numberInTamil(k));
  if (n < 1e7) return joined(`${count(Math.floor(n / 1e5))} லட்சம்`, n % 1e5);
  return `${count(Math.floor(n / 1e7))} கோடி${n % 1e7 ? `யே ${numberInTamil(n % 1e7)}` : ""}`;
}
