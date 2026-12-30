import type {
  JournalEventKind,
  JournalTask,
  JournalTaskStatus,
} from "../../store/task-journal";

const STATUS_LABELS: Record<JournalTaskStatus, string> = {
  running: "выполнялась",
  completed: "завершена",
  failed: "завершилась ошибкой",
  aborted: "остановлена пользователем",
  interrupted: "прервана",
  needs_attention: "требует внимания",
};

const EVENT_LABELS: Partial<Record<JournalEventKind, string>> = {
  started: "Запуск задачи",
  resumed: "Возобновление задачи",
  phase_changed: "Смена этапа",
  model_selected: "Выбор модели выполнен",
  tool_started: "Начат вызов инструмента",
  tool_completed: "Вызов инструмента завершён",
  project_changed: "Проектные файлы изменены",
  verification_started: "Началась автоматическая проверка",
  verification_completed: "Цикл автоматической проверки завершился",
  verification_passed: "Проверка отмечена как успешная",
  verification_failed: "Автоматическая проверка обнаружила проблему или не завершилась",
  snapshot_saved: "Сохранена контрольная точка проекта",
  retry: "Выполнена повторная попытка запроса",
  completed: "Задача завершилась",
  failed: "Задача завершилась ошибкой",
  aborted: "Задача остановлена",
  interrupted: "Работа была прервана",
  needs_attention: "Задача требует внимания",
};

function eventSummary(kind: JournalEventKind, toolName?: string, success?: boolean): string {
  const label = EVENT_LABELS[kind] ?? "Событие задачи";
  if (kind === "tool_started" && toolName) return `${label}: ${toolName}`;
  if (kind === "tool_completed" && toolName) {
    return `${label}: ${toolName}${success === true ? " (без ошибки инструмента)" : success === false ? " (инструмент сообщил об ошибке)" : ""}`;
  }
  return label;
}

/**
 * Builds a bounded continuation instruction from the journal's allow-listed
 * metadata. It deliberately excludes prompts, tool arguments, tool output,
 * file contents, provider identifiers, credentials and raw snapshot IDs.
 */
export function buildTaskContinuationPrompt(
  task: JournalTask,
  snapshotAvailable: boolean,
): string {
  if (task.kind !== "conversation") {
    throw new Error("A delegated subagent must be continued from its parent task.");
  }

  const recentEvents = task.events
    .slice(-12)
    .map((event) => {
      const time = Number.isFinite(event.at)
        ? new Date(event.at).toLocaleTimeString("ru-RU", {
            hour: "2-digit",
            minute: "2-digit",
          })
        : "время неизвестно";
      return `- ${time}: ${eventSummary(event.kind, event.toolName, event.success)}`;
    });

  const phaseLabel: Record<JournalTask["phase"], string> = {
    preparing: "подготовка",
    planning: "планирование",
    executing: "выполнение",
    waiting_for_user: "ожидание ответа",
    waiting_for_approval: "ожидание подтверждения",
    verifying: "проверка",
    finalizing: "завершение",
  };

  return [
    "Безопасно продолжи ранее начатую задачу в этом проекте. Это новый запуск, а не воспроизведение старых команд.",
    "",
    `Предыдущая попытка ${STATUS_LABELS[task.status]}; последний зафиксированный этап: ${phaseLabel[task.phase]}.`,
    task.lastSnapshotId
      ? snapshotAvailable
        ? "Последняя сохранённая контрольная точка доступна в истории проекта. Используй её только для сравнения состояния; не откатывай проект автоматически."
        : "В журнале есть ссылка на контрольную точку, но она сейчас не найдена. Не подменяй её другим снимком и не выполняй автоматический откат."
      : "Для этой задачи контрольная точка не была сохранена. Проверь текущее состояние проекта непосредственно.",
    "",
    "Последние события журнала (это метаданные, а не полный протокол команд):",
    ...(recentEvents.length ? recentEvents : ["- Подробные события не сохранены."]),
    "",
    "Порядок безопасного продолжения:",
    "1. Сначала изучи текущую переписку и фактические файлы проекта. Сравни их с последней контрольной точкой, если она доступна.",
    "2. Раздели действия на подтверждённо завершённые, начатые без зафиксированного результата и ещё не начатые. Не считай отсутствие события доказательством, что действие не произошло.",
    "3. Не повторяй старые вызовы инструментов автоматически. Перед повтором каждого действия проверь текущее состояние и установи, не был ли его эффект уже применён.",
    "4. Для отправки сообщений, публикаций, развёртываний, платежей, внешних транзакций, удаления данных и других необратимых действий не повторяй операцию, если результат предыдущей попытки нельзя однозначно проверить. В таком случае остановись и запроси подтверждение пользователя.",
    "5. Продолжай только недостающую работу в пределах этого проекта. Не откатывай файлы и не пересоздавай уже готовые части без технической необходимости.",
    "6. Проведи подходящие тесты или сборку. Различай завершение проверки и подтверждённо успешные результаты; не объявляй всё исправным без фактических свидетельств.",
    "7. В конце кратко перечисли, что было уже готово, что ты продолжил, что действительно проверил и что требует решения пользователя.",
  ].join("\n");
}
