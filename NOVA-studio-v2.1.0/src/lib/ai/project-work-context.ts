import type { Conversation, Message } from "../../types";
import { redactSecrets } from "../security/redact";

export interface ProjectWorkContext {
  title: string;
  latestRequest: string;
  recentMessages: string[];
  filePaths: string[];
  messageCount: number;
  fileCount: number;
}

function messageText(message: Message): string {
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

function safeText(value: string, limit: number): string {
  return redactSecrets(value, {
    placeholder: "[скрыто]",
    maxLength: limit,
    diagnosticForms: true,
  }).trim();
}

/**
 * Builds a bounded, privacy-conscious handoff from the active conversation to
 * the project workspace. File contents and provider credentials are never
 * included; only paths and redacted conversation text are exposed.
 */
export function buildProjectWorkContext(
  conversation: Conversation,
): ProjectWorkContext {
  const messages = conversation.messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .filter((message) => !message.isError && message.metadata?.origin !== "design_review");
  const latestUser = [...messages].reverse().find((message) => message.role === "user");
  const recentMessages = messages
    .slice(-6)
    .map((message) => {
      const text = safeText(messageText(message), 1200);
      if (!text) return "";
      return `${message.role === "user" ? "Пользователь" : "NOVA"}: ${text}`;
    })
    .filter(Boolean);
  const filePaths = Object.keys(conversation.files)
    .map((path) => path.replace(/^\/+/, ""))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 80);

  return {
    title: safeText(conversation.title || "Новый проект", 160) || "Новый проект",
    latestRequest: latestUser
      ? safeText(messageText(latestUser), 2000)
      : "",
    recentMessages,
    filePaths,
    messageCount: messages.length,
    fileCount: Object.keys(conversation.files).length,
  };
}

export function formatProjectWorkContext(context: ProjectWorkContext): string {
  const sections = [
    `ПРОЕКТ: ${context.title}`,
    `СООБЩЕНИЙ В ИСТОРИИ: ${context.messageCount}`,
    `ФАЙЛОВ В ПРОЕКТЕ: ${context.fileCount}`,
    context.latestRequest
      ? `ПОСЛЕДНИЙ ЗАПРОС ПОЛЬЗОВАТЕЛЯ:\n${context.latestRequest}`
      : "ПОСЛЕДНИЙ ЗАПРОС ПОЛЬЗОВАТЕЛЯ: отсутствует",
    context.recentMessages.length
      ? `ПОСЛЕДНИЙ ДИАЛОГ:\n${context.recentMessages.join("\n\n")}`
      : "",
    context.filePaths.length
      ? `ФАЙЛЫ ПРОЕКТА (только имена, без содержимого):\n${context.filePaths.join("\n")}`
      : "ФАЙЛЫ ПРОЕКТА: пока нет",
  ];
  return sections.filter(Boolean).join("\n\n");
}
