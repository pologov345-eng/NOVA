/**
 * Detect an explicit inspect-only user request. A positive change command
 * wins over inspection language; negated change verbs and requests for advice
 * do not accidentally grant write access.
 */
const INSPECT_INTENT =
  /(?:посмотр(?:и|еть)|глянь|погляди|просмотр(?:и|еть)|провер(?:ь|ьте|ить|яй)|проанализир|изучи|изучить|прочитай|прочитать|найди|найти|сравни|сравнить|перечисли|перечислить|объясни|объяснить|оцени|оценить|аудит|ревью|inspect|review|analy[sz]e|look at|examine|compare|audit)/i;

const EXPLICIT_READ_ONLY_INTENT =
  /(?:только\s+(?:посмотреть|просмотреть|проверить|изучить|прочитать|опиши)|ничего\s+не\s+(?:меня[а-яё]*|измен[а-яё]*|исправ[а-яё]*|добав[а-яё]*|удаля[а-яё]*|запуска[а-яё]*|устанавлива[а-яё]*)|не\s+(?:меня[а-яё]*|измен[а-яё]*|исправ[а-яё]*)|без\s+изменений|read[- ]only|inspect only|don't edit|do not change|no changes|without changes)/i;

const NEGATED_MODIFICATION =
  /(?:не(?:\s+(?:нужно|надо|стоит|требуется|следует|планирую))?|don't(?:\s+need\s+to)?|do not|never|no need to)\s+(?:меня[а-яё]*|измен[а-яё]*|исправ[а-яё]*|поправ[а-яё]*|почин[а-яё]*|добав[а-яё]*|созда[а-яё]*|удаля[а-яё]*|перемещ[а-яё]*|реализ[а-яё]*|внедря[а-яё]*|перепис[а-яё]*|настра[а-яё]*|запуска[а-яё]*|устанавлива[а-яё]*|обнов[а-яё]*|рефактор[а-яё]*|сгенерир[а-яё]*|собер[а-яё]*|собир[а-яё]*|компилир[а-яё]*|билд[а-яё]*|замен[а-яё]*|перенес[а-яё]*|внес[а-яё]*|коммит[а-яё]*|edit\w*|change\w*|fix\w*|add\w*|create\w*|delete\w*|move\w*|install\w*|run\w*|build\w*|refactor\w*|configure\w*|replace\w*|write\w*|implement\w*|update\w*|make\w*)/gi;

const ADVICE_ONLY_PHRASES =
  /(?:что|как)\s+(?:(?:можно|нужно|надо|следует)\s+)?(?:исправить|изменить|добавить|удалить|обновить|реализовать|внедрить|настроить|переписать)|what\s+(?:should|could|to)\s+(?:fix|change|add|delete|update|implement)/gi;

const MODIFY_ACTION =
  /(?:исправ(?:ь|ить|ьте|ляй|ляйте)|поправ(?:ь|ить|ьте)|почин(?:и|ить|ите)|добав(?:ь|ить|ьте)|созда(?:й|ть|йте)|измен(?:и|ить|ите)|обнов(?:и|ить|ите)|удал(?:и|ить|ите)|перемест(?:и|ить|ите)|реализ(?:уй|овать)|внедр(?:и|ить|ите)|перепиш(?:и|ите)|переписать|рефактор(?:ни|ируй|ить|ируйте)|настро(?:й|ить|йте)|сгенерир(?:уй|овать)|собер(?:и|ать)|собир[а-яё]*|компилир[а-яё]*|билд[а-яё]*|запуст(?:и|ить)|установ(?:и|ить)|замен(?:и|ить)|перенес(?:и|ти)|внес(?:и|ти)|закоммить|сделай\s+(?:коммит|правк[а-яё]*|измен[а-яё]*|исправ[а-яё]*)|implement|fix|add|create|change|update|delete|move|refactor|configure|install|replace|write|edit|build|run)(?=$|[^a-zа-яё0-9_])/i;

export function isExplicitReadOnlyTask(prompt: string): boolean {
  const normalized = prompt.normalize("NFKC").replace(/ё/gi, "е").trim();
  if (!normalized) return false;
  // Running or evaluating a test suite is an execution task, not a passive
  // inspection request, even when the verb "проверь" is used.
  if (/провер(?:ь|ьте|ить|яй)[^.!?;]{0,48}[\s,]тест[а-яё]*/i.test(normalized)) {
    return false;
  }
  const hasInspectionIntent =
    INSPECT_INTENT.test(normalized) ||
    EXPLICIT_READ_ONLY_INTENT.test(normalized);
  const positiveActionText = normalized
    .replace(NEGATED_MODIFICATION, " ")
    .replace(ADVICE_ONLY_PHRASES, " ");
  return hasInspectionIntent && !MODIFY_ACTION.test(positiveActionText);
}
