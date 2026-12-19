import Link from "next/link";
import type { Metadata } from "next";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/app/api/auth/authOptions";
import { findOwnerInstance } from "@/lib/hosted-agents/access";
import { recentConversations } from "@/lib/hosted-agents/messages";
import { AI_DISCLOSURE } from "@/lib/hosted-agents/copy";
import { embedSnippet, publicChatUrl } from "@/lib/hosted-agents/config";
import HostedAgentWorkspace from "@/components/hosted-agents/HostedAgentWorkspace";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "مجيب · وكيلي",
  robots: { index: false, follow: false, nocache: true },
};

/**
 * The owner's workspace for their hosted مجيب: setup, test chat, public
 * link, recent conversations. Behind the dashboard login (middleware). The
 * instance is found only from the signed-in user's own email; there is no
 * id in the URL, so nobody can open another owner's agent.
 */
export default async function DashboardAgentsPage() {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email?.trim().toLowerCase();
  if (!email) redirect("/login?callbackUrl=/dashboard/agents");

  const instance = await findOwnerInstance(email);

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white" dir="rtl" lang="ar">
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <Link href="/dashboard" className="text-sm text-gray-500 transition-colors hover:text-gray-300">
          العودة إلى لوحة التحكم · <span lang="en" dir="ltr">Back to dashboard</span>
        </Link>
        <h1 className="mt-3 text-2xl font-bold tracking-tight">
          مجيب: موظف خدمة العملاء الذكي
        </h1>
        <p className="mt-1 text-sm text-gray-500" lang="en" dir="ltr" style={{ textAlign: "right" }}>
          Mujeeb: your AI customer service agent
        </p>

        {!instance ? (
          <EmptyState />
        ) : (
          <>
            <HostedAgentWorkspace
              initial={{
                messagesUsed: instance.messagesUsed,
                messagesTotal: instance.messagesTotal,
                publicSlug: instance.publicSlug,
                publicEnabled: instance.publicEnabled,
                publicUrl: publicChatUrl(instance.publicSlug),
                embed: embedSnippet(instance.publicSlug),
                setup: {
                  businessName: instance.businessName,
                  offer: instance.offer,
                  details: instance.details,
                  tone: instance.tone,
                  handoffContact: instance.handoffContact ?? "",
                },
              }}
              disclosure={AI_DISCLOSURE}
            />
            <RecentConversations instanceId={instance.id} />
          </>
        )}
      </main>
    </div>
  );
}

function EmptyState() {
  return (
    <section className="mt-8 rounded-xl border border-gray-800 bg-[#0f0f0f] p-6">
      <h2 className="text-lg font-semibold text-gray-100">لا يوجد لديك وكيل مجيب بعد</h2>
      <p className="mt-0.5 text-sm text-gray-500" lang="en" dir="ltr" style={{ textAlign: "right" }}>
        You don&apos;t have a Mujeeb agent yet
      </p>
      <p className="mt-4 leading-7 text-gray-300">
        مجيب يرد على عملائك من معلومات نشاطك التي تكتبها هنا. بعد شراء الباقة تكتب اسم نشاطك وما تقدمه وأوقات العمل
        والسياسات، تجربه بنفسك، ثم تشارك رابط المحادثة مع عملائك أو تضعه في موقعك.
      </p>
      <p className="mt-2 text-sm leading-6 text-gray-500" lang="en" dir="ltr" style={{ textAlign: "right" }}>
        Mujeeb answers your customers from the business details you enter here. After buying the pass you add your
        details, test it yourself, then share the chat link or embed it on your site.
      </p>
      <p className="mt-4 text-sm leading-6 text-gray-400">
        إن اشتريت الباقة ببريد آخر، سجل الدخول به. · <span lang="en" dir="ltr">If you bought it with another email, sign in with that one.</span>
      </p>
      <Link
        href="/agents/customer-service"
        className="mt-5 inline-flex rounded-lg bg-teal-500 px-4 py-2 text-sm font-medium text-white hover:bg-teal-400"
      >
        تعرف على مجيب · <span lang="en" dir="ltr">&nbsp;About Mujeeb</span>
      </Link>
    </section>
  );
}

async function RecentConversations({ instanceId }: { instanceId: string }) {
  const conversations = await recentConversations(instanceId).catch(() => []);
  return (
    <section className="mt-8 rounded-xl border border-gray-800 bg-[#0f0f0f] p-5">
      <h2 className="text-lg font-semibold text-gray-100">
        آخر المحادثات · <span className="text-sm font-normal text-gray-500" lang="en" dir="ltr">Recent conversations</span>
      </h2>
      <p className="mt-1 text-xs text-gray-500">
        نحفظ آخر ٢٠٠ رسالة فقط. حدث الصفحة لرؤية الجديد. · <span lang="en" dir="ltr">Only the latest 200 messages are kept. Reload to see new ones.</span>
      </p>
      {conversations.length === 0 ? (
        <p className="mt-4 text-sm text-gray-400">لا توجد محادثات بعد. · <span lang="en" dir="ltr">No conversations yet.</span></p>
      ) : (
        <ul className="mt-4 space-y-3">
          {conversations.map((conversation) => (
            <li key={conversation.id}>
              <details className="rounded-lg border border-gray-800 bg-[#0a0a0a] p-3">
                <summary className="cursor-pointer text-sm text-gray-200">
                  <span className={conversation.channel === "TEST" ? "text-amber-400" : "text-teal-400"}>
                    {conversation.channel === "TEST" ? "تجربة · Test" : "عميل · Customer"}
                  </span>
                  {" · "}
                  <bdi dir="ltr">{conversation.lastAt.toISOString().slice(0, 16).replace("T", " ")} UTC</bdi>
                  {" · "}
                  <span dir="auto">{conversation.lines.find((line) => line.role === "USER")?.content.slice(0, 80) ?? ""}</span>
                </summary>
                <ol className="mt-3 space-y-2">
                  {conversation.lines.map((line, i) => (
                    <li key={i} className="text-sm leading-6">
                      <span className="text-gray-500">{line.role === "USER" ? "العميل: " : "مجيب: "}</span>
                      <span className="whitespace-pre-wrap text-gray-200" dir="auto">
                        {line.content}
                      </span>
                    </li>
                  ))}
                </ol>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
