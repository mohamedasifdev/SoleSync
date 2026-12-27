/** Mobile numbers and email addresses typed into a question are taken out before it is stored or sent to the AI service. No lookup needs them. */
const MOBILE = /(?<![\d.,])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
export const withoutContacts = (text: string) => text.replace(EMAIL, "[email address]").replace(MOBILE, "[mobile number]");
