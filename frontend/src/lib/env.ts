export const publicBackendUrl =
  process.env.NEXT_PUBLIC_BACKEND_URL ?? "http://localhost:8080";

export const internalBackendUrl =
  process.env.BACKEND_INTERNAL_URL ?? publicBackendUrl;

export const loginUrl = "/login";
