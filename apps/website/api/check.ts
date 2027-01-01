// Vercel function next to the static site. Everything is in src/check, where it is tested.
// There is no rate limit in this code: a counter in memory is per instance and limits nothing. It is a
// rule in the Vercel project's Firewall, on the path /api/check, counted per IP.
import { handleCheck } from "../src/check/handler.ts";

export default { fetch: (request: Request): Promise<Response> => handleCheck(request) };
