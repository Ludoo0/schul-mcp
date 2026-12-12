/**
 * The combined MCP server: registers the tools of both systems on the contexts of one user.
 * Tool names keep their prefixes (untis_…, itslearning_…); tools of a system the user has not
 * connected stay listed and answer NOT_CONNECTED (stable tool list for clients).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerItslearningTools } from "itslearning-mcp";
import { registerUntisTools } from "untis-mcp";
import pkg from "../package.json" with { type: "json" };
import type { UserContexts } from "./pool";

export const INSTRUCTIONS = `Read-only access to the school accounts of the signed-in student: WebUntis (timetable system) and itslearning (learning platform).
- Start with untis_overview (today and the next school day: lessons, changes, homework, exams, messages) and itslearning_overview (overdue and upcoming tasks, news, unread messages).
- WebUntis tools start with untis_ (timetable, changes, homework, exams, absences, messages, master data, files). itslearning tools start with itslearning_ (tasks, courses, announcements, news, messages, calendar, plans, course files).
- If a tool answers NOT_CONNECTED or RELINK_REQUIRED, tell the user that this system is not connected (or the connection expired) and where to connect it (the URL in the message). Use the other system's tools meanwhile.
- Files: tools return fileRef values → untis_download_file / itslearning_download_file (PDF/DOCX/text as redacted text).
- Privacy: the student appears as "Ich"/"Me", teachers by last name, everybody else as a pseudonym ("Schüler:in-7F3A", "Person-7F3A"). Emails, phone numbers and internal links are removed. Do not try to reconstruct redacted data.
- Nothing can be changed (no submissions, no messages, no excuses, no read confirmations).`;

export function createMcpServer(contexts: UserContexts): McpServer {
  const server = new McpServer({ name: "schul-mcp", version: pkg.version }, { instructions: INSTRUCTIONS });
  registerUntisTools(server, contexts.untis);
  registerItslearningTools(server, contexts.itslearning);
  return server;
}
