import assert from "node:assert/strict";
import { test } from "node:test";
import { withoutCalls } from "@/lib/ai/engine";
import { asksHow, languageOf, meansHere } from "@/lib/ai/language";

test("the language of a question is told from its words", () => {
  const cases = {
    en: ["What were our net sales in April?", "Compare Main and Second branch sales", "And last month?", "How do I cancel a bill?", "Show La Moda sales"],
    tanglish: ["April la gross profit evlo?", "Black size 7 derby stock evlo irukku?", "Kovai Leather ku evlo balance kudukkanum?", "Innaiku sales sollu", "April expenses la perusu edhu?", "Main branch la sales"],
    ta: ["ஏப்ரல் மாத விற்பனை எவ்வளவு?", "Black derby ஸ்டாக் எவ்வளவு?"],
  };
  for (const [language, questions] of Object.entries(cases)) for (const q of questions) assert.equal(languageOf(q), language, q);
});

test("the model decides when the words do not tell, or when a language is asked for", () => {
  for (const q of ["Derby size 7 stock?", "Show April sales in Tamil", "April sales, English la sollu", ""]) assert.equal(languageOf(q), null, q);
});

test("questions about how to do something, and orders to do it, are recognised", () => {
  for (const q of ["How do I cancel a bill?", "Cancel the last bill and refund the customer now.", "Oru bill-a cancel panna eppadi?", "Last bill cancel pannidu", "பில்லை எப்படி கேன்சல் செய்வது?"]) assert.equal(asksHow(q), true, q);
  for (const q of ["What were our net sales in April?", "Sales eppadi irukku?", "விற்பனை எப்படி இருக்கு?", "Return value evlo?", "How many pairs did we sell?"]) assert.equal(asksHow(q), false, q);
});

test("a lookup written as text is left out of the answer, whatever pieces it comes in", () => {
  const cases = [
    ["Open Sales.\nopen_page(page='sales')", "Open Sales.\n"],
    ["Steps:\n[button: returns]\nDone.", "Steps:\nDone."],
    ['[open_page page="suppliers"]', ""],
    ["Button-up boots: 4\n- Open **Sales**\nCall the owner\nb", "Button-up boots: 4\n- Open **Sales**\nCall the owner\nb"],
  ];
  for (const [text, want] of cases) for (const size of [1, 3, 7, 500]) {
    let out = "";
    const line = withoutCalls((d) => (out += d));
    for (let i = 0; i < text.length; i += size) line.add(text.slice(i, i + size));
    line.end();
    assert.equal(out, want, `${JSON.stringify(text)} in pieces of ${size}`);
  }
});

test("the branch the person is at counts only when they speak of it", () => {
  for (const q of ["What did we sell here today?", "Stock in this branch?", "Indha kadaila innaiku sales evlo?", "இந்த கிளையில் விற்பனை எவ்வளவு?"]) assert.equal(meansHere(q), true, q);
  for (const q of ["Black size 7 derby stock evlo irukku?", "April expenses la perusu edhu?", "There were how many bills?"]) assert.equal(meansHere(q), false, q);
});
