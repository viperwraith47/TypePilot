import { SectionHeading } from "@/components/ui/SectionHeading";

const faqs = [
  {
    q: "What is TypePilot?",
    a: "TypePilot is a free, open-source browser extension that types pasted text into Google Docs, Canvas, the Packback editor, and virtually any text box on any website — with adjustable speed, keyboard-neighbor typos that auto-correct, occasional false-start words, and configurable short breaks. The result reads like a person typing live, not a script pasting in one shot."
  },
  {
    q: "Is TypePilot free?",
    a: "Yes — TypePilot is free for all noncommercial use under the TypePilot License, and the source is open on GitHub. Commercial use requires a separate license; open an issue at github.com/viperwraith47/typepilot/issues."
  },
  {
    q: "Which browsers does TypePilot support?",
    a: "TypePilot works in Chrome, Microsoft Edge, and Firefox. The build pipeline ships both Chrome MV3 and Firefox MV3 packages, and extension.typepilot.org routes you to the right store for your browser."
  },
  {
    q: "Can I use TypePilot on a school or work network?",
    a: "TypePilot runs entirely inside your browser with no external servers to call and no telemetry, so there is nothing for a network filter to block once the extension is installed. If your browser can open the extension store and the page you're typing into — a Google Doc, a Canvas assignment, or any text box — TypePilot works."
  },
  {
    q: "Does TypePilot work with AI like Claude?",
    a: "Yes — an AI agent such as Claude can drive TypePilot by pasting text into the extension sidebar and pressing Start. TypePilot then types the text into Google Docs, Canvas, Packback, and any text box on any website with natural cadence. TypePilot no longer exposes a in-page console API; the browser sidebar is the only controller."
  },
  {
    q: "Does TypePilot work in Microsoft Word?",
    a: "It works in any web-based text box, so Microsoft Word on the web (the contenteditable editor at office.com) works. Native desktop Word does not, because it isn't a web page and has no text field the extension can reach. Google Docs remains the most polished experience, but Canvas, Packback, and most standard textareas and contenteditable fields work too."
  }
];

export function FAQ() {
  return (
    <section id="faq" className="py-24 lg:py-32 bg-[#0E4749]">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow="FAQ"
          title="Questions about TypePilot, answered."
          subtitle="Free, cross-browser, and built for Google Docs, Canvas, and any text box."
        />
        <div className="mt-16 divide-y divide-[#2a4a4a] border-t border-[#2a4a4a]">
          {faqs.map((f) => (
            <details key={f.q} className="group py-6">
              <summary className="cursor-pointer list-none text-lg font-semibold text-white flex justify-between items-center">
                {f.q}
                <span className="text-[#E0D68A] transition-transform group-open:rotate-45 text-2xl leading-none">+</span>
              </summary>
              <p className="text-[#a0a0a0] text-sm leading-relaxed mt-4">{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}