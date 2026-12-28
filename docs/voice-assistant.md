# Voice for the AI assistant

Speaking with the assistant in Tamil, Thunglish or English. It is another way to ask the assistant of
[assistant.md](assistant.md): same engine, lookups, permissions, limits and conversations. It adds no
server for speech, no key, no cost and no environment variable.

## The path of a spoken question

```
Microphone, opened by a press
   ▼
browser.ts    the browser's own recognition ──► its maker's service (Google, Microsoft, Apple)
   │          the level is measured here, on the device (desktop Chrome and Edge)
   ▼ words
session.ts    one state machine: listening, checking the words, thinking, speaking, resting ...
   │          transcript.ts drops noise, repeats and its own echo
   ▼ accepted words only
navigate      "Open billing": matched on the server against a fixed list, no AI service
   │ not a command
   ▼
the chat of phase 12.1, unchanged ──► answer, checked against the records
   ▼
speech.ts     amounts, dates and Tamil in English letters turned into words that can be said
   ▼
browser.ts    the browser's own voice
```

| File | Work |
| --- | --- |
| `src/lib/voice/session.ts` | Order of the steps. Knows no React and no browser, so it is tested with fakes |
| `src/lib/voice/browser.ts` | Recognition, microphone, level, voices, what each browser can do |
| `src/lib/voice/speech.ts`, `numbers.ts`, `romanized.ts` | What is said for an answer |
| `src/lib/voice/transcript.ts`, `prefs.ts`, `messages.ts` | Heard words, personal choices, texts in English and Tamil |
| `src/lib/ai/navigate.ts` | Spoken commands to open a page |
| `src/components/assistant/VoiceMode.tsx`, `useVoice.ts`, `Strands.tsx` | The screen. Strands is from [React Bits](https://reactbits.dev) (MIT + Commons Clause) in SoleSync's greens |

## Why the browser's speech

Compared in December 2026 with real recordings played to each service. These are small samples (8 clips
of read news, 10 of everyday speech), so they show a direction and are no promise.

| | Cost | Read Tamil: wrong letters | Everyday Tamil with English words | Sound goes through SoleSync |
| --- | --- | --- | --- | --- |
| **Browser (Chrome, ta-IN)**, chosen | none | 11% | 40%; 2 of 10 clips gave nothing | no |
| Cloudflare Whisper large v3 turbo | from the assistant's free allowance | 12% | 61%, not usable | yes |
| Browser, on the device | none | no Tamil offered | no Tamil offered | no |

For the voice: browser voices are free and Edge has two good Tamil ones. Cloudflare has no Tamil voice, Meta's MMS Tamil is
not licensed for business use, and the open Piper Tamil voice needs a GPL library. The open voice
[Kuyil](https://huggingface.co/zhagaramlabs/kuyil-5m) could later give every browser the same Tamil voice.

## Language

- The browser listens for **one language at a time** and cannot detect it, so the person chooses:
  "தமிழ் / Thunglish" or "English".
- With Tamil chosen, English shop words arrive in Tamil letters ("சேல்ஸ்", "ஸ்டாக்"). The assistant
  understands them and answers in Tamil. English sentences spoken with Tamil chosen are mostly lost.
- Thunglish is **not** perfect. Names, sizes and article numbers go wrong most. So the words are shown
  for about two seconds before they are asked, and touching them stops the clock. Unsure words always wait for a press.
- Answers in Thunglish are said in Tamil letters by a Tamil voice. The written answer is unchanged.
- "₹3,20,500.50" is said "three lakh twenty thousand five hundred rupees and fifty paise", a loss with
  "minus". Sizes and article numbers are read as they stand.

Nothing is said before the whole answer has been checked. An answer with a figure that no record holds is
**not read out**; the voice says so and points to the cards. Long answers end with "The rest is on the screen".

## Browsers

| | Listening | Voices | Tried here |
| --- | --- | --- | --- |
| Edge, desktop | yes, sound to Microsoft | Tamil and Indian English, online | yes, with recordings |
| Chrome, desktop | yes, sound to Google | usually no Tamil voice: Tamil answers stay on the screen | yes, with recordings |
| Chrome, Android; installed app | expected | depends on the phone's text-to-speech; Tamil can be added there | **not tried on a phone** |
| Safari, iPhone and Mac | expected, sound to Apple; Tamil not confirmed | depends on the device | **not tried** |
| Firefox | from version 160, where it is offered | depends on the device | **not tried** |
| Without recognition | says so; typing works | | simulated |

**On a shop's PC, Edge is the better choice**, because it also speaks Tamil. Edge 159 returns empty words for
a 48 kHz microphone track, so the sound is handed over at 16 kHz (`HEARD_AT_HZ`).

## The microphone

- Opens only on a press. A small text and dot say that it is on.
- Closes when the words are finished, after 40 seconds at the latest, and at once on: Cancel, going back to
  the written chat, closing the panel, another page or shop, signing out, a hidden tab, a lost connection.
- "Keep the conversation going" is off by itself. It listens again after each answer while voice is open, and rests
  after two quiet turns.
- It never listens while it speaks. To interrupt, press the microphone; the voice cannot be interrupted by talking.
- SoleSync receives and keeps no sound. The browser sends it to its maker, which the notice before the
  first use says by name. An online voice also gets the words of the answer. That is each company's own service, outside
  the arrangement with Cloudflare; the owner should know this before turning voice on.
- The bars show the measured level. Where a browser does not allow measuring, there are no bars.

**No wake word.** "Hey SoleSync" would need the microphone open all day, with the shop's talk going to
Google or Microsoft. Free wake-word engines without that need a trained Tamil model or a paid key.

## What can be said

Every question of the assistant, follow-ups ("நேத்து?", "Main branch மட்டும் சொல்லு"), and:

| Say | Opens |
| --- | --- |
| Open billing, Billing open pannu, பில்லிங் ஓபன் பண்ணு | Billing |
| Show inventory, Low stock kaattu | Inventory, low stock |
| Open today's sales report | Today's sales |
| Open supplier management, Open expenses | Suppliers, expenses |
| Open barcode generator, Open sync centre | Barcodes, offline billing |
| Open AI settings, Go back to dashboard | Assistant settings, dashboard |
| Stop, போதும், நன்றி | Ends the conversation |

Only a whole sentence of this kind counts. The server chooses the page from its own list and checks the
role; an address is never taken from speech. Nothing can be changed by voice: "Last bill cancel pannu" gets the steps
to do it by hand. Speech is treated as typed text and proves nobody's identity.

## Settings

- **Owner** (Assistant settings): voice on or off (**off by itself**) and which roles may speak. A role needs the assistant itself first.
- **Each person, on the device** (sliders button in voice): language, voices, speed, volume, reading aloud,
  keeping the conversation going, checking words before they are sent. Kept in the browser, not on the server.

The owner's setting decides who gets the microphone in SoleSync. A person who may only type can still use
their phone keyboard's dictation, which SoleSync cannot see and which gives them no further right.

## Limits, connection, going live

- A spoken question costs the same as a typed one and counts in the same limits. Speech, commands and
  replaying cost nothing. When the free allowance is used up, voice says when it starts again (5:30 am).
- Without internet, voice says so. Nothing is recorded or queued, and billing on a prepared counter goes on.
- The microphone needs **HTTPS** (or localhost). A proxy in front must not send `Permissions-Policy: microphone=()`.

## When something is wrong

| Seen | Do |
| --- | --- |
| "Not allowed to use the microphone" | Icon beside the address, allow the microphone, press again |
| "I did not hear anything" | Check the chosen microphone in the system's sound settings, speak closer |
| Tamil answers are not spoken | Use Edge, or add Tamil in the phone's text-to-speech settings |
| Words are quite wrong | Check the chosen language; say one question at a time; correct the words |
| "Speech service could not be reached" | Internet, or a firewall that blocks the browser's service |

## Tests

`npm test` covers the steps, the words and permissions with simulated ears, voices and AI. `npm run
test:browser` runs the screens in Chrome with its test microphone. `npm run ai:check -- --voice` asks the
real AI service twelve questions written the way browsers write speech. None of these measures recognition.

### To try by hand, on real devices

1. PC with Edge, then Chrome: allow the microphone, ask "இன்னைக்கு சேல்ஸ் எவ்வளவு", compare the amount with the report.
2. In the shop with noise and a customer talking: how often do the words need correcting?
3. Thunglish: "Black size 8 stock irukka", "Main branch mattum sollu", "Profit evlo".
4. Android Chrome and the installed app: speak, switch to another app while it listens, lock the screen. The microphone
   sign of the phone must go out.
5. iPhone Safari and the installed app: first press, Tamil, voice, silent switch.
6. Bluetooth headset: connect and disconnect while it listens.
7. Keep the conversation going with loudspeakers: it must not answer itself.
8. Take the permission away in the browser's settings and press again.
9. Cashier's phone: "Profit evlo" and "Open expenses" are refused.
10. Turn the internet off while it listens; make an offline bill; turn it on again.
11. With a screen reader and only a keyboard: start, correct the words, stop the voice.
