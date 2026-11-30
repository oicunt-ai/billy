import { Suspense } from "react";
import { connection } from "next/server";
import { ChatShell } from "@/components/chat/chat-shell";
import { authProfile } from "@/lib/auth-profile";

async function Chat() {
  await connection();
  return <ChatShell identity={authProfile() === "identity"} />;
}

export default function Home() {
  return <Suspense><Chat /></Suspense>;
}
