"use client";

import { Quote } from "lucide-react";
import { cn } from "@/lib/utils";

/** Short motivational lines, one per day (same for everyone, changes at midnight IST). */
export const DAILY_QUOTES: readonly { text: string; author?: string }[] = [
  { text: "Small daily improvements add up to big results.", author: "Robin Sharma" },
  { text: "The secret of getting ahead is getting started.", author: "Mark Twain" },
  { text: "Well done is better than well said.", author: "Benjamin Franklin" },
  { text: "Discipline is choosing what you want most over what you want now." },
  { text: "Quality is not an act, it is a habit.", author: "Aristotle" },
  { text: "Done is better than perfect." },
  { text: "It always seems impossible until it's done.", author: "Nelson Mandela" },
  { text: "Focus on being productive instead of busy.", author: "Tim Ferriss" },
  { text: "Success is the sum of small efforts, repeated day in and day out.", author: "Robert Collier" },
  { text: "The way to get started is to quit talking and begin doing.", author: "Walt Disney" },
  { text: "Show up, do the work, review it, and do it better tomorrow." },
  { text: "Action is the foundational key to all success.", author: "Pablo Picasso" },
  { text: "You don't have to be great to start, but you have to start to be great.", author: "Zig Ziglar" },
  { text: "What gets measured gets improved.", author: "Peter Drucker" },
  { text: "Great things are done by a series of small things brought together.", author: "Vincent van Gogh" },
  { text: "Consistency beats intensity." },
  { text: "Don't watch the clock; do what it does. Keep going.", author: "Sam Levenson" },
  { text: "The best way to predict the future is to create it.", author: "Peter Drucker" },
  { text: "Excellence is doing ordinary things extraordinarily well.", author: "John W. Gardner" },
  { text: "A little progress each day adds up to big results." },
  { text: "Believe you can and you're halfway there.", author: "Theodore Roosevelt" },
  { text: "Reflect on today so tomorrow is even better." },
  { text: "Hard work beats talent when talent doesn't work hard.", author: "Tim Notke" },
  { text: "Start where you are. Use what you have. Do what you can.", author: "Arthur Ashe" },
  { text: "Teamwork makes the dream work.", author: "John C. Maxwell" },
  { text: "Own your day, or the day will own you." },
  { text: "Energy and persistence conquer all things.", author: "Benjamin Franklin" },
  { text: "The only way to do great work is to love what you do.", author: "Steve Jobs" },
  { text: "Every accomplishment starts with the decision to try.", author: "John F. Kennedy" },
  { text: "Be so good they can't ignore you.", author: "Steve Martin" },
  { text: "Look back to learn, look ahead to grow." },
];

/** Days since epoch in IST, so the quote rolls over at midnight India time. */
function istDayNumber(now: Date = new Date()): number {
  const IST_OFFSET_MS = 5.5 * 60 * 60_000;
  return Math.floor((now.getTime() + IST_OFFSET_MS) / 86_400_000);
}

export function quoteOfTheDay(now: Date = new Date()) {
  return DAILY_QUOTES[istDayNumber(now) % DAILY_QUOTES.length];
}

/** A small quote line for reminder pop-ups. Client-only (rendered inside opened dialogs). */
export function DailyQuote({ className }: { className?: string }) {
  const quote = quoteOfTheDay();
  return (
    <figure className={cn("flex gap-2 rounded-lg bg-muted/60 px-3 py-2.5", className)}>
      <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden />
      <div className="min-w-0">
        <blockquote className="text-xs italic leading-relaxed text-foreground/80">{quote.text}</blockquote>
        {quote.author && (
          <figcaption className="mt-0.5 text-[11px] text-muted-foreground">— {quote.author}</figcaption>
        )}
      </div>
    </figure>
  );
}
