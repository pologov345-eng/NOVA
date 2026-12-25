import type { Conversation, Message } from "../../types";
import { redactSecrets } from "../security/redact";

export interface ProjectWorkContext {
  title: string;
  latestRequest: string;
  recentMessages: string[];
  filePaths: string[];
  messageCount: number;
  fileCount: number;
  template: string;
  activeFile: string | null;
  projectInitialized: boolean;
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

function safeProjectPath(value: string): string | null {
  const normalized = value.replace(/\\/g, "/");
  if (!normalized || normalized.startsWith("/") || /^[a-z]:/i.test(normalized) || /[\u0000-\u001f]/.test(normalized)) return null;
  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return null;
  return segments.join("/");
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
  const allFilePaths = Object.keys(conversation.files)
    .map(safeProjectPath)
    .filter((path): path is string => path !== null);
  const filePaths = [...new Set(allFilePaths)]
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 80);
  const normalizedActiveFile = conversation.activeFile
    ? safeProjectPath(conversation.activeFile)
    : null;

  return {
    title: safeText(conversation.title || "Новый проект", 160) || "Новый проект",
    latestRequest: latestUser
      ? safeText(messageText(latestUser), 2000)
      : "",
    recentMessages,
    filePaths,
    messageCount: messages.length,
    fileCount: Object.keys(conversation.files).length,
    template: safeText(conversation.template || "не указан", 80),
    activeFile: normalizedActiveFile && filePaths.includes(normalizedActiveFile) ? normalizedActiveFile : null,
    projectInitialized: conversation.isProjectInitialized,
  };
}

export function formatProjectWorkContext(context: ProjectWorkContext): string {
  const sections = [
    `ПРОЕКТ: ${context.title}`,
    `СООБЩЕНИЙ В ИСТОРИИ: ${context.messageCount}`,
    `ШАБЛОН ПРОЕКТА: ${context.template}`,
    `СОСТОЯНИЕ: ${context.projectInitialized ? "проект инициализирован" : "проект ещё не инициализирован"}`,
    `ФАЙЛОВ В ПРОЕКТЕ: ${context.fileCount}`,
    context.activeFile ? `АКТИВНЫЙ ФАЙЛ: ${context.activeFile}` : "АКТИВНЫЙ ФАЙЛ: не выбран",
    context.latestRequest
      ? `ПОСЛЕДНИЙ ЗАПРОС ПОЛЬЗОВАТЕЛЯ:\n${context.latestRequest}`
      : "ПОСЛЕДНИЙ ЗАПРОС ПОЛЬЗОВАТЕЛЯ: отсутствует",
    context.recentMessages.length
      ? `ПОСЛЕДНИЙ ДИАЛОГ:\n${context.recentMessages.join("\n\n")}`
      : "",
    context.filePaths.length
      ? `ФАЙЛЫ ПРОЕКТА (только имена, без содержимого):\n${context.filePaths.join("\n")}`
      : "ФАЙЛЫ ПРОЕКТА: пока нет",
    "ПРАВИЛА ПЕРЕДАЧИ: список выше содержит только имена файлов, а не их содержимое. Изучай файлы непосредственно в рабочей области перед изменениями. Работай только в пределах этого проекта. Проверяй результат тестами или сборкой и не объявляй задачу завершённой без фактической проверки.",
  ];
  return sections.filter(Boolean).join("\n\n");
}

/**
 * Builds the user-visible action that starts work from the current chat in the
 * already-open project. The conversation excerpt is redacted and bounded;
 * file contents and provider credentials are intentionally excluded.
 */
export function formatProjectWorkExecutionPrompt(
  context: ProjectWorkContext,
): string {
  if (!context.latestRequest.trim()) return "";
  return [
    "Продолжи работу над последним запросом пользователя в УЖЕ ОТКРЫТОМ проекте. Не создавай новый проект и не начинай работу с нуля без необходимости.",
    "Сначала изучи фактическое состояние файлов проекта, сравни его с последним запросом и определи, что уже выполнено. Затем выполни необходимые изменения с доступными инструментами NOVA. После изменений запусти подходящие проверки и сообщи только о реально подтверждённых результатах.",
    "Список путей ниже — подсказка, а не разрешение на доступ за пределы текущего проекта. Содержимое файлов не передаётся в этом сообщении: читай файлы через рабочие инструменты.",
    "",
    formatProjectWorkContext(context),
  ].join("\n\n");
}
