/**
 * Fixed Arabic + English lines the chat shows when there is no AI reply.
 * No database access, so the chat component can import them too.
 */

export const UNAVAILABLE_TEXT =
  "عذرا، هذه المحادثة غير متاحة حاليا.\n\nSorry, this chat is not available right now.";

export const FAILED_TEXT =
  "عذرا، تعذر الرد الآن. حاول مرة أخرى بعد قليل.\n\nSorry, a reply could not be sent just now. Please try again in a moment.";

export const RATE_LIMITED_TEXT =
  "وصلت رسائل كثيرة في وقت قصير. انتظر قليلا ثم حاول مرة أخرى.\n\nToo many messages in a short time. Please wait a little and try again.";

export const INVALID_TEXT =
  "الرسالة فارغة أو أطول من ١٠٠٠ حرف.\n\nThe message is empty or longer than 1000 characters.";

/** Shown above every chat: it is an AI, and it answers from the business's own details. */
export const AI_DISCLOSURE =
  "مساعد ذكاء اصطناعي يرد من معلومات النشاط، وقد يخطئ. · AI assistant: it answers from the business's information and can make mistakes.";

/** The first bubble, in the owner's chosen tone. Built on the server; the tone itself is not sent. */
export function greetingFor(businessName: string, tone: "saudi_friendly" | "formal_ar" | "english"): string {
  const name = businessName.trim();
  if (tone === "english") {
    return `Hello, welcome to ${name}! I'm an AI assistant. How can I help you?\n\nأهلا بك! أنا مساعد ذكي، كيف أقدر أساعدك؟`;
  }
  if (tone === "formal_ar") {
    return `مرحبا بك في ${name}. أنا مساعد ذكي، كيف يمكنني مساعدتك؟\n\nHello! I'm an AI assistant. How can I help you?`;
  }
  return `هلا وغلا في ${name}! أنا مساعد ذكي، وش أقدر أساعدك فيه؟\n\nHello! I'm an AI assistant. How can I help you?`;
}
