"use server";

import { redirect } from "next/navigation";

import { signIn } from "@/auth";

export async function signInWithOidc() {
  await signIn("oidc", { redirectTo: "/dashboard" });
}

export async function signOutOfIdp() {
  redirect("/logout?reason=signed_out");
}
