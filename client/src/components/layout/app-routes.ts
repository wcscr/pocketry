import { matchRoute, useLocation, useRouter } from "wouter";

// Keep chrome classification and the route switch on the same patterns and
// parser. String routes accept a trailing slash and case variants in Wouter;
// the shared Bin/Fixture regexp deliberately retains its existing semantics.
export const TRACE_PATH = "/";
export const BIN_PATH = "/bin";
export const BIN_DESIGNER_ROUTE = /^\/(bin|ultim8)\/?$/;
export const ULTIM8_HELP_PATH = "/help/ultim8";
export const FEEDBACK_PATH = "/feedback";
export const ABOUT_PATH = "/about";

export type AppRoute = "trace" | "bin" | "fixture" | "help" | "feedback" | "about" | "not-found";

export function useAppRoute(): AppRoute {
  const [location] = useLocation();
  const { parser } = useRouter();
  if (matchRoute(parser, ULTIM8_HELP_PATH, location)[0]) return "help";
  if (matchRoute(parser, FEEDBACK_PATH, location)[0]) return "feedback";
  const [isDesigner, params] = matchRoute(parser, BIN_DESIGNER_ROUTE, location);
  if (isDesigner) return params[0] === "bin" ? "bin" : "fixture";
  if (matchRoute(parser, TRACE_PATH, location)[0]) return "trace";
  if (matchRoute(parser, ABOUT_PATH, location)[0]) return "about";
  return "not-found";
}
