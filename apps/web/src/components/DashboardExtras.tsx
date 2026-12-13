import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  CircleHelp,
  History,
  ListChecks,
  MonitorCheck,
  MousePointerClick,
  Plus,
  RotateCcw,
  SquarePlay,
  Upload,
} from "lucide-react";

const steps = [
  [
    MousePointerClick,
    "Record the bug",
    "Choose Reload and record in the Chrome extension. Repeat the failing steps, stop recording, and download your .repro file.",
  ],
  [
    RotateCcw,
    "Replay the failure",
    "Upload the file. ReproBox replays the steps three times with recorded network responses so you can see where the failure starts.",
  ],
  [
    MonitorCheck,
    "Verify the fix",
    "Enter the URL of your patched build and choose Verify Fix. Compare the two runs, then export a Playwright test.",
  ],
] as const;

const questions = [
  [
    "Can I try a replay without the extension?",
    "Yes. Choose Play demo at the top of the dashboard to step through a checkout crash. To run it yourself, download the sample and upload it while the local demo shop is running.",
  ],
  [
    "What gets saved in a recording?",
    "The extension captures your actions, network responses and failure details. It masks detected secrets locally. Review your file before sharing it, since other sensitive text may still be present.",
  ],
  [
    "When should I use a live replay?",
    "Use Stubbed to check a frontend change against the original responses. Choose Live when the fix depends on new server responses. Live requests can change data, so use a test environment.",
  ],
  [
    "Who can open a shared bundle?",
    "Anyone with the share link can view the recording. Keep the management token private. You need it to run checks, prune steps or delete the bundle.",
  ],
] as const;

export function DashboardGuide() {
  return (
    <>
      <section
        id="workflow"
        className="workflow"
        aria-labelledby="workflow-title"
      >
        <h2 id="workflow-title">
          From bug report <span>to regression test.</span>
        </h2>
        <ol>
          {steps.map(([Icon, title, text], index) => (
            <li key={title}>
              <div className="step-art" aria-hidden="true">
                <span>0{index + 1}</span>
                <Icon size={38} strokeWidth={1.6} />
              </div>
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </section>
      <section id="faq" className="faq" aria-labelledby="faq-title">
        <h2 id="faq-title">
          Frequently asked <span>questions.</span>
        </h2>
        <div>
          {questions.map(([question, answer]) => (
            <details key={question}>
              <summary>
                {question}
                <Plus size={19} aria-hidden="true" />
              </summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>
    </>
  );
}

const groups = [
  [
    "Workspace",
    [
      [SquarePlay, "Sample replay", "sample"],
      [History, "Recent bundles", "recent"],
      [Upload, "Upload a recording", "upload"],
    ],
  ],
  [
    "Resources",
    [
      [ListChecks, "How it works", "workflow"],
      [BookOpen, "Recording guide", "guide"],
      [CircleHelp, "Common questions", "faq"],
    ],
  ],
] as const;

export function DashboardFooter({ children }: { children: ReactNode }) {
  return (
    <footer className="dashboard-footer">
      <div className="wrap">
        <div className="footer-grid">
          <div>
            {children}
            <p>
              Record a browser bug and turn it into a repeatable Playwright
              test.
            </p>
          </div>
          {groups.map(([title, links], index) => (
            <nav key={title} aria-label={title}>
              <h2>
                <span>0{index + 1}</span> {title}
              </h2>
              {links.map(([Icon, label, hash]) => (
                <Link key={hash} to={"/#" + hash}>
                  <Icon size={15} aria-hidden="true" />
                  {label}
                </Link>
              ))}
            </nav>
          ))}
          <Link to="/#upload" className="primary small">
            Start a replay <ArrowUpRight size={16} />
          </Link>
        </div>
        <div className="footer-base">
          <small>© {new Date().getFullYear()} ReproBox</small>
          <Link to="/">
            Back to top <ArrowUp size={15} />
          </Link>
        </div>
      </div>
    </footer>
  );
}
