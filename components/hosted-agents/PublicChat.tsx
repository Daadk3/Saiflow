"use client";

import ChatPanel from "./ChatPanel";
import "./hosted-chat.css";

/** The public /a/<slug> chat: the shared panel pointed at the public route. */
export default function PublicChat({
  publicSlug,
  businessName,
  greeting,
  disclosure,
  contactNote,
}: {
  publicSlug: string;
  businessName: string;
  greeting: string;
  disclosure: string;
  contactNote: string | null;
}) {
  return (
    <ChatPanel
      endpoint={`/api/hosted-agents/${encodeURIComponent(publicSlug)}/chat`}
      businessName={businessName}
      subtitle="مساعد ذكي · AI assistant"
      greeting={greeting}
      disclosure={disclosure}
      disabledReason={contactNote}
      footer={
        <a href="https://www.saiflow.io/agents" target="_blank" rel="noopener noreferrer">
          يعمل بواسطة ساي فلو · <span lang="en" dir="ltr">Powered by SaiFlow</span>
        </a>
      }
    />
  );
}
