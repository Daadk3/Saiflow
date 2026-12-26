import Link from "next/link";
import type { CSSProperties } from "react";
import { AGENTS, getCategory, mascotAlt, type Agent, type AgentsLocale } from "./agents-data";
import type { LiveKits } from "@/lib/agents/kit-products";
import type { LivePass } from "@/lib/hosted-agents/pass-listing";
import AgentKitLink from "./AgentKitLink";
import HostedPassLink from "./HostedPassLink";
import HostedPassSteps from "./HostedPassSteps";
import { HOSTED_PASS_COPY, passFor } from "./hosted-pass";
import AgentNotifyForm from "./AgentNotifyForm";
import HowItWorks from "./HowItWorks";
import { agentStatus, hasLiveKit, liveKitFor } from "./kit-state";
import Mascot from "./Mascot";
import RiggedMascot from "./RiggedMascot";
import { RIGS } from "./rigs";
import "./agents.css";

/**
 * One agent's page. It only repeats what the catalog card already says
 * (name, what it does, group, models, status) plus the shared How it works
 * steps. No chat and no WhatsApp. By default nothing is bought here: the
 * page carries the "Notify me" form. Only when the server's getLiveKits()
 * lists this agent does it say "Available now" and link to the kit's own
 * product page instead.
 */
export default function AgentDetail({
  agent,
  fontVariableClass,
  locale,
  liveKits = {},
  livePass = null,
}: {
  agent: Agent;
  fontVariableClass: string;
  locale: AgentsLocale;
  /** From getLiveKits() on the server. Empty: the page stays as the catalog says. */
  liveKits?: LiveKits;
  /** From getLivePass() on the server. Null: Customer Service stays as the catalog says. */
  livePass?: LivePass | null;
}) {
  const group = getCategory(agent.category);
  const kit = liveKitFor(liveKits, agent.id);
  // The hosted pass (Customer Service only) is the main offer when live.
  const pass = passFor(livePass, agent.id);
  const status = agentStatus(agent, kit ?? pass ?? undefined);
  const index = AGENTS.indexOf(agent);

  return (
    <div className={`agents-page ${fontVariableClass}`} dir="rtl" lang="ar">
      <div className="agents-wrap agents-detail">
        <nav className="agents-crumbs" aria-label="مسار التنقل · Breadcrumb">
          <Link href="/agents" className="agents-back">
            <span aria-hidden="true">→</span> كل الوكلاء ·{" "}
            <span className="agents-en" lang="en">
              All agents
            </span>
          </Link>
        </nav>

        <article
          className={agent.featured ? "agents-detail-card agents-card-first" : "agents-detail-card"}
          style={{ "--c": agent.accent, "--c-ink": agent.accentInk } as CSSProperties}
          aria-labelledby="agent-title"
        >
          <div className="agents-detail-art">
            {RIGS[agent.id] ? (
              <RiggedMascot
                id={agent.id}
                rig={RIGS[agent.id]}
                width={260}
                label={mascotAlt(agent, locale)}
              />
            ) : (
              <Mascot
                src={agent.image}
                alt={mascotAlt(agent, locale)}
                width={260}
                index={index + 5}
                priority
              />
            )}
          </div>

          <div className="agents-detail-body">
            <div className="agents-detail-pills">
              <span className={agent.featured || status.live ? "agents-pill agents-status-first" : "agents-pill"}>
                {status.ar} ·{" "}
                <span className="agents-en" lang="en">
                  {status.en}
                </span>
              </span>
              {status.soon ? <span className="agents-pill agents-pill-soon">متاح قريبًا</span> : null}
            </div>

            <h1 id="agent-title" className="agents-detail-title">
              {agent.nameAr}
            </h1>
            <p className="agents-detail-title-en agents-en" lang="en">
              {agent.nameEn}
            </p>

            <dl className="agents-facts">
              <div className="agents-fact">
                <dt>
                  ماذا يفعل؟ ·{" "}
                  <span className="agents-en" lang="en">
                    What it does
                  </span>
                </dt>
                <dd>
                  <p className="agents-fact-ar">{pass ? HOSTED_PASS_COPY.descAr : agent.descAr}</p>
                  <p className="agents-fact-en agents-en" lang="en">
                    {pass ? HOSTED_PASS_COPY.descEn : agent.descEn}
                  </p>
                </dd>
              </div>

              <div className="agents-fact">
                <dt>
                  يعمل مع ·{" "}
                  <span className="agents-en" lang="en">
                    Works with
                  </span>
                </dt>
                <dd className="agents-badges">
                  <span className="agents-badge">
                    {pass ? (
                      <>
                        {HOSTED_PASS_COPY.badgeAr} ·{" "}
                        <span className="agents-en" lang="en">
                          {HOSTED_PASS_COPY.badgeEn}
                        </span>
                      </>
                    ) : (
                      "ChatGPT · Claude · Gemini"
                    )}
                  </span>
                  <span className="agents-badge agents-badge-wa">
                    واتساب لاحقًا ·{" "}
                    <span className="agents-en" lang="en">
                      WhatsApp later
                    </span>
                  </span>
                </dd>
              </div>

              <div className="agents-fact">
                <dt>
                  الفئة ·{" "}
                  <span className="agents-en" lang="en">
                    Category
                  </span>
                </dt>
                <dd>
                  {group.ar} ·{" "}
                  <span className="agents-en" lang="en">
                    {group.en}
                  </span>
                </dd>
              </div>

              <div className="agents-fact">
                <dt>
                  الحالة ·{" "}
                  <span className="agents-en" lang="en">
                    Status
                  </span>
                </dt>
                <dd>
                  {status.live ? (
                    <>
                      {status.ar} ·{" "}
                      <span className="agents-en" lang="en">
                        {status.en}
                      </span>
                    </>
                  ) : agent.featured ? (
                    <>
                      {agent.statusAr}، متاح قريبًا ·{" "}
                      <span className="agents-en" lang="en">
                        {agent.statusEn}, coming soon
                      </span>
                    </>
                  ) : (
                    <>
                      {agent.statusAr}، وغير متاح بعد ·{" "}
                      <span className="agents-en" lang="en">
                        {agent.statusEn}, not available yet
                      </span>
                    </>
                  )}
                </dd>
              </div>
            </dl>

            <div className="agents-detail-actions">
              {pass ? (
                // Hosted pass live: its product page, the kit only as a secondary link.
                <HostedPassLink pass={pass} kit={kit} className="agents-btn agents-btn-mint" />
              ) : (
                <>
                  {kit ? (
                    // Live only: a link to the kit's own product page.
                    <AgentKitLink kit={kit} className="agents-btn agents-btn-mint" />
                  ) : (
                    // Saves an email for the launch message only.
                    <div className="agents-detail-notify">
                      <AgentNotifyForm
                        agentSlug={agent.id}
                        locale={locale}
                        labelAr={agent.actionAr}
                        labelEn={agent.actionEn}
                        buttonClassName="agents-btn agents-btn-mint"
                      />
                    </div>
                  )}
                </>
              )}
              <Link href="/agents#agents-catalog" className="agents-btn agents-btn-ghost agents-detail-back">
                تصفّح الوكلاء ·{" "}
                <span className="agents-en" lang="en">
                  Browse agents
                </span>
              </Link>
            </div>
          </div>
        </article>

        {pass ? <HostedPassSteps /> : <HowItWorks live={hasLiveKit(liveKits)} />}
      </div>
    </div>
  );
}
