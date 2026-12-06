const apiBackendUrl = process.env.API_BACKEND_URL?.replace(/\/+$/, "");

export const config = {
  buildCommand: "npm run build",
  outputDirectory: "dist",
  rewrites: apiBackendUrl
    ? [
        { source: "/api/(.*)", destination: `${apiBackendUrl}/api/$1` },
        { source: "/uploads/(.*)", destination: `${apiBackendUrl}/uploads/$1` },
      ]
    : [],
};
