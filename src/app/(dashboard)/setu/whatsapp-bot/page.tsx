import { Metadata } from "next";
import { WhatsappBotView } from "@/features/setu/components/bni/whatsapp-bot-view";
import { whatsappConfigured } from "@/features/setu/whatsapp/cloud-api";
import { geminiConfigured } from "@/features/setu/whatsapp/gemini";

export const metadata: Metadata = {
  title: "WhatsApp Bot | Setu | WinOS",
  description: "Field capture: visiting cards, referrals, notes and follow-ups from WhatsApp.",
};

export default function SetuWhatsappBotPage() {
  return <WhatsappBotView status={{ whatsapp: whatsappConfigured(), gemini: geminiConfigured() }} />;
}
