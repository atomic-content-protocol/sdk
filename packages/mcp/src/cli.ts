#!/usr/bin/env node
/** acp-mcp: the server over stdio. stdout carries only protocol messages. */
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.js";

serveStdio(() => createServer(), { onerror: (err) => console.error(err.message) });
