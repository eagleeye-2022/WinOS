import { redirect } from "next/navigation";
import { ROUTES } from "@/constants/routes";

// Setu opens on My Day (today's meetings, to-dos and follow-ups).
export default function SetuIndexPage() {
  redirect(ROUTES.setuMyDay);
}
