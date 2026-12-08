const configuredBackendUrl = process.env.API_BACKEND_URL?.trim();

if (!configuredBackendUrl) {
  throw new Error(
    "API_BACKEND_URL is required. Set it in Vercel to the public HTTPS origin of the API backend, then redeploy.",
  );
}

const apiBackendUrl = (() => {
  try {
    const backendUrl = new URL(configuredBackendUrl);
    if (
      backendUrl.protocol !== "https:" ||
      backendUrl.username ||
      backendUrl.password ||
      backendUrl.pathname !== "/" ||
      backendUrl.search ||
      backendUrl.hash
    ) {
      throw new Error();
    }
    return backendUrl.origin;
  } catch {
    throw new Error(
      "API_BACKEND_URL must be a public HTTPS origin only, for example https://your-api.up.railway.app.",
    );
  }
})();

export const config = {
  buildCommand: "npm run build",
  outputDirectory: "dist",
  rewrites: [
    { source: "/api/(.*)", destination: `${apiBackendUrl}/api/$1` },
    { source: "/uploads/(.*)", destination: `${apiBackendUrl}/uploads/$1` },
    { source: "/healthz", destination: `${apiBackendUrl}/healthz` },
  ],
};
