import { config as loadDotEnv } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const configDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryEnv = resolve(configDirectory, "../../../.env");
const backendEnv = resolve(configDirectory, "../../.env");

// Compose-provided environment values win. For local development, prefer the
// backend-specific .env and fill any missing values from the repository .env.
loadDotEnv({ path: backendEnv, override: false });
loadDotEnv({ path: repositoryEnv, override: false });
