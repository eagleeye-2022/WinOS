"use client";

import { Fragment, useRef, useState } from "react";
import { Building2, CalendarHeart, CheckCircle2, CircleDashed, IdCard, ImagePlus, Mail, MapPin, Network, Phone, Send, Terminal, UserRoundPlus, UserRoundSearch, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { usePageViewState } from "@/lib/navigation/use-url-state";
import type { PersonInput } from "../../bni";
import type { Reply } from "../../whatsapp/conversation";
import { botConsoleTurnAction } from "../../whatsapp/console-action";
import { SetuButton } from "../setu-ui";
import { TextInput } from "./bni-dialog";
import { Log121Dialog, ProspectDialog } from "./bni-forms";
import { SetuShell } from "./setu-shell";

export interface BotSetupStatus {
  /** Meta WhatsApp Cloud API env set. */
  whatsapp: boolean;
  /** GEMINI_API_KEY set. */
  gemini: boolean;
}

/** Setu → WhatsApp Bot: field capture from the phone (visiting cards, referrals, notes, follow-ups). */
export function WhatsappBotView({ status }: { status: BotSetupStatus }) {
  const live = status.whatsapp && status.gemini;
  return (
    <SetuShell
      tab="bot"
      title="WhatsApp Bot — BNI Field Capture"
      actions={
        <span
          title={live ? "WhatsApp webhook and Gemini are configured" : `Missing: ${[!status.whatsapp && "WhatsApp Cloud API", !status.gemini && "Gemini API key"].filter(Boolean).join(", ")} — see docs/setu-whatsapp-bot.md`}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium",
            live
              ? "border-green-200 bg-green-50 text-green-700 dark:border-green-500/25 dark:bg-green-500/10 dark:text-green-300"
              : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300"
          )}
        >
          {live ? <CheckCircle2 size={12} /> : <CircleDashed size={12} />} {live ? "WhatsApp connected" : status.gemini ? "WhatsApp setup pending" : "Setup pending"}
        </span>
      }
    >
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <CardCapture />
        <BotConsole />
      </div>
    </SetuShell>
  );
}

/** Icon tile + title + quiet badge — the Figma card header. */
function CardHeading({ icon: Icon, title, badge }: { icon: React.ElementType; title: string; badge?: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--setu-accent-soft)] text-[var(--setu-accent)]">
          <Icon size={17} />
        </span>
        <h3 className="min-w-0 text-base font-semibold leading-tight">{title}</h3>
      </div>
      {badge && <span className="rounded-md bg-[var(--setu-well)] px-2 py-0.5 text-[11px] font-medium text-[var(--setu-text-2)]">{badge}</span>}
    </div>
  );
}

const EMPTY_CARD: PersonInput = { name: "", business: "", phone: "", email: "", address: "", via: "" };

/** Flow 1 without WhatsApp: type the card, then pick 121 Meeting or Prospect. */
function CardCapture() {
  const [card, setCard] = usePageViewState<PersonInput>("SetuBot:card", EMPTY_CARD);
  const [route, setRoute] = usePageViewState<"121" | "prospect" | null>("SetuBot:route", null);
  const set = (patch: Partial<PersonInput>) => setCard((c) => ({ ...c, ...patch }));
  const ready = card.name.trim().length > 0;
  const done = () => {
    setRoute(null);
    setCard(EMPTY_CARD);
  };

  return (
    <section className="setu-card p-5">
      <CardHeading icon={UserRoundPlus} title="Visiting Card Capture" />
      <div className="mb-4" />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextInput icon={IdCard} label="Name" required value={card.name} onChange={(name) => set({ name })} placeholder="e.g. Antra Raje Ji" />
        <TextInput icon={Phone} label="Phone" type="tel" value={card.phone} onChange={(phone) => set({ phone })} placeholder="10-digit mobile" />
        <TextInput icon={Building2} label="Business" value={card.business} onChange={(business) => set({ business })} placeholder="e.g. Finance Consulting" />
        <TextInput icon={Mail} label="Email" type="email" value={card.email} onChange={(email) => set({ email })} placeholder="Optional" />
        <TextInput icon={MapPin} label="Address" value={card.address} onChange={(address) => set({ address })} placeholder="Optional" />
        <TextInput icon={Network} label="Connected Via (Co.)" value={card.via} onChange={(via) => set({ via })} placeholder="e.g. Raj Pagariya Ji" />
      </div>
      <p className="mb-2 mt-5 text-xs font-semibold">
        What type is this? <span className="text-red-500">*</span>
      </p>
      <div className="grid grid-cols-2 gap-3">
        {[
          { id: "121" as const, icon: CalendarHeart, label: "121 Meeting", hint: "BNI member talk" },
          { id: "prospect" as const, icon: UserRoundSearch, label: "Prospect", hint: "Wants our service" },
        ].map((o) => (
          <button
            key={o.id}
            type="button"
            disabled={!ready}
            onClick={() => setRoute(o.id)}
            className="group flex flex-col items-start gap-2 rounded-lg border border-[var(--setu-line)] bg-[var(--setu-well)] p-3.5 text-left transition-colors hover:border-[var(--setu-accent)] hover:bg-[var(--setu-accent-soft)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="flex w-full items-center justify-between">
              <o.icon size={18} className="text-[var(--setu-accent)]" />
              <span className="h-4 w-4 rounded-full border border-[var(--setu-line-strong)] bg-[var(--setu-card)] group-hover:border-[var(--setu-accent)]" />
            </span>
            <span>
              <span className="block text-sm font-semibold group-hover:text-[var(--setu-accent)]">{o.label}</span>
              <span className="setu-text-2 block text-[11px]">{o.hint}</span>
            </span>
          </button>
        ))}
      </div>
      {!ready && <p className="setu-text-3 mt-2 text-[11px]">Enter at least the name to continue.</p>}
      <Log121Dialog open={route === "121"} onClose={done} prefill={card} />
      <ProspectDialog open={route === "prospect"} onClose={done} preset={{ ...card, kind: "PROSPECT", origin: "BOT", stage: "PROSPECT" }} />
    </section>
  );
}

interface Line {
  from: "me" | "bot";
  text: string;
  /** Photo the user attached (object URL, this tab only). */
  image?: string;
  /** Tappable choices from the bot (buttons or list rows). */
  choices?: { id: string; title: string }[];
}

/** WhatsApp-style *bold* and _italic_ → elements (no HTML injection). */
function Formatted({ text }: { text: string }) {
  const parts = text.split(/(\*[^*\n]+\*|_[^_\n]+_)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^\*[^*]+\*$/.test(p) ? <strong key={i}>{p.slice(1, -1)}</strong> : /^_[^_]+_$/.test(p) ? <em key={i}>{p.slice(1, -1)}</em> : <Fragment key={i}>{p}</Fragment>
      )}
    </>
  );
}

/** Phone photos are several MB: scale to ≤1600px JPEG so the upload stays small. */
async function shrinkImage(file: File): Promise<{ data: string; mimeType: string; preview: string }> {
  const preview = URL.createObjectURL(file);
  if (file.type === "application/pdf") {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { data: btoa(bin), mimeType: "application/pdf", preview };
  }
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL("image/jpeg", 0.85);
  return { data: url.slice(url.indexOf(",") + 1), mimeType: "image/jpeg", preview };
}

const GREETING: Line = {
  from: "bot",
  text: "Hi! Send a visiting card photo or tell me in your own words — e.g. _Referral from Raj for Priya Mehta, interior designer, 98765 43210_. I'll show the details and ask before saving. Type *help* for more.",
};

/** The Setu assistant — the same one as on WhatsApp — run here as the signed-in user. */
function BotConsole() {
  const [lines, setLines] = useState<Line[]>([GREETING]);
  const [text, setText] = useState("");
  const [image, setImage] = useState<{ data: string; mimeType: string; preview: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const push = (...ls: Line[]) => {
    setLines((cur) => [...cur.map((l) => ({ ...l, choices: undefined })), ...ls]);
    requestAnimationFrame(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }));
  };

  const send = async (input: { text: string; choice?: string; label?: string }) => {
    if (busy) return;
    const img = input.choice ? null : image;
    if (!input.text.trim() && !input.choice && !img) return;
    push({ from: "me", text: input.label ?? input.text, image: img?.preview });
    setText("");
    setImage(null);
    setBusy(true);
    try {
      const res = await botConsoleTurnAction({ text: input.text, choice: input.choice, image: img ? { data: img.data, mimeType: img.mimeType } : undefined });
      if (!res.ok) push({ from: "bot", text: res.error });
      else push(...res.replies.map((r: Reply): Line => ({ from: "bot", text: r.text, choices: r.buttons ?? r.list?.rows.map((row) => ({ id: row.id, title: row.title })) })));
    } catch {
      push({ from: "bot", text: "Couldn't reach the server. Nothing was saved — try again." });
    } finally {
      setBusy(false);
    }
  };

  const pickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      setImage(await shrinkImage(file));
    } catch {
      push({ from: "bot", text: "Couldn't read that file. Try a JPG or PNG photo." });
    }
  };

  return (
    <section className="setu-card flex flex-col p-5">
      <CardHeading icon={Terminal} title="Assistant (same as WhatsApp)" badge="Gemini" />
      <div className="mb-4" />
      <div ref={scroller} data-scroll-key="setu-bot-console" className="flex h-[380px] flex-col gap-1.5 overflow-y-auto rounded-lg bg-[#ece5dd] p-3 dark:bg-[var(--setu-well)]" aria-live="polite">
        {lines.map((l, i) => (
          <div key={i} className={cn("flex max-w-[85%] flex-col gap-1", l.from === "me" ? "self-end items-end" : "self-start items-start")}>
            {l.image && (
              // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
              <img src={l.image} alt="Attached card" className="max-h-40 rounded-lg object-contain shadow-sm" />
            )}
            {l.text && (
              <p className={cn("whitespace-pre-line rounded-lg px-2.5 py-1.5 text-[11px] text-slate-800 shadow-sm", l.from === "me" ? "rounded-br-sm bg-[#dcf8c6]" : "rounded-bl-sm bg-white")}>
                <Formatted text={l.text} />
              </p>
            )}
            {l.choices && (
              <div className="flex flex-wrap gap-1">
                {l.choices.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    disabled={busy}
                    onClick={() => send({ text: c.title, choice: c.id, label: c.title })}
                    className="rounded-full border border-[var(--setu-line)] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[var(--setu-accent)] shadow-sm transition-colors hover:bg-[var(--setu-accent-soft)] disabled:opacity-50"
                  >
                    {c.title}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {busy && <p className="setu-text-3 self-start px-1 text-[11px] italic">typing…</p>}
      </div>
      {image && (
        <div className="mt-2 flex items-center gap-2 rounded-md border border-[var(--setu-line)] p-1.5">
          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
          {image.mimeType.startsWith("image/") && <img src={image.preview} alt="" className="h-10 w-14 rounded object-cover" />}
          <span className="setu-text-2 flex-1 text-[11px]">Card attached — add details below (optional) and send.</span>
          <button type="button" onClick={() => setImage(null)} aria-label="Remove attachment" className="setu-text-3 hover:text-red-600">
            <X size={14} />
          </button>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send({ text: text.trim() });
        }}
        className="mt-2 flex gap-2"
      >
        <input ref={fileInput} type="file" accept="image/*,application/pdf" className="hidden" onChange={pickFile} />
        <SetuButton type="button" variant="ghost" onClick={() => fileInput.current?.click()} disabled={busy} aria-label="Attach visiting card">
          <ImagePlus />
        </SetuButton>
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Note for Amit: wants a quote by Friday" className="setu-input h-9 text-xs" aria-label="Message" />
        <SetuButton type="submit" variant="solid" disabled={busy || (!text.trim() && !image)} aria-label="Send">
          <Send />
        </SetuButton>
      </form>
      <p className="setu-text-3 mt-2 text-[11px]">Nothing is saved until you confirm. On WhatsApp, message the Setu number from your WinOS work mobile.</p>
    </section>
  );
}
