import { version } from "../package.json";

/** Use the release shown in About, independent of the project schema. */
export const POCKETRY_APPLICATION = Object.freeze({ name: "Pocketry", version });
export const APPLICATION_LABEL = `${POCKETRY_APPLICATION.name} ${version}`;
export const DESIGNED_WITH = `Designed with ${APPLICATION_LABEL}`;
