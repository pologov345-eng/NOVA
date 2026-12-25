import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BookOpen, Bot, ChevronDown, ChevronRight, Code2, Folder, Home, Plus, Search, Settings2, ShieldCheck, Wrench, X,
} from "lucide-react";
import type { Conversation } from "../types";
import { aggregateModelUsage } from "../lib/ai/model-usage";
import { conversationBranchStates } from "../lib/conversation/branches";
import { useModelUsageLedgerStore } from "../store/model-usage-ledger";
import {
  buildProjectWorkContext,
  formatProjectWorkContext,
  formatProjectWorkExecutionPrompt,
} from "../lib/ai/project-work-context";
import { useMemoryStore } from "../store/memory";
import { useTaskJournalStore, type JournalTask } from "../store/task-journal";
import { McpPanel } from "./mcp/McpPanel";
import { SkillsPanel } from "./skills/SkillsPanel";
import "./studio-shell.css";

type StudioPage = "home" | "workspace" | "projects" | "knowledge" | "tools";
type WorkspaceView = "chat" | "work";
type ProjectCategory = "apps" | "games" | "work" | "creative" | "research" | "documents" | "other";

const CATEGORY_LABELS: Record<ProjectCategory, string> = {
  apps: "Приложения", games: "Игры", work: "Работа", creative: "Творчество",
  research: "Исследования", documents: "Документы", other: "Другое",
};
const CATEGORY_KEYS = Object.keys(CATEGORY_LABELS) as ProjectCategory[];

const TASK_STATUS_LABELS = {
  running: "Выполняется",
  completed: "Завершена",
  failed: "Ошибка",
  aborted: "Остановлена",
  interrupted: "Прервана",
  needs_attention: "Требует внимания",
} as const;

const TASK_PHASE_LABELS = {
  preparing: "Подготовка",
  planning: "Планирование",
  executing: "Выполнение",
  waiting_for_user: "Ждёт ответа",
  waiting_for_approval: "Ждёт подтверждения",
  verifying: "Проверка",
  finalizing: "Завершение",
} as const;
const CATEGORY_STORAGE_KEY = "nova.project-categories.v1";

interface StudioShellProps {
  activeId: string | null;
  conversations: Record<string, Conversation>;
  onCreateProject: () => string;
  onOpenProject: (id: string) => void;
  onOpenSettings: () => void;
  onStartWorkTask: (prompt: string) => Promise<void>;
  onContinueTask?: (task: JournalTask) => Promise<void>;
  isGenerating: boolean;
  chat: ReactNode;
  work: ReactNode;
}

function readCategories(): Record<string, ProjectCategory> {
  try {
    const raw = localStorage.getItem(CATEGORY_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(
      ([, value]) => typeof value === "string" && value in CATEGORY_LABELS,
    )) as Record<string, ProjectCategory>;
  } catch {
    return {};
  }
}

function projectTitle(project: Conversation): string {
  return project.title && project.title !== "__new_app__" ? project.title : "Новый проект";
}

function projectSummary(project: Conversation): string {
  const firstUserMessage = project.messages.find((message) => message.role === "user");
  const content = firstUserMessage?.content;
  const summary = typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.filter((part) => part.type === "text").map((part) => part.text).join(" ")
      : "";
  return summary.trim().replace(/\s+/g, " ").slice(0, 140) ||
    (Object.keys(project.files).length > 0 ? "Проект с файлами" : "Пока нет сообщений");
}

function projectDate(timestamp: number): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(new Date(timestamp));
}


function WorkContextHandoff({
  context,
  onStartTask,
  isGenerating,
}: {
  context: ReturnType<typeof buildProjectWorkContext>;
  onStartTask: (prompt: string) => Promise<void>;
  isGenerating: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const formatted = useMemo(() => formatProjectWorkContext(context), [context]);
  const executionPrompt = useMemo(
    () => formatProjectWorkExecutionPrompt(context),
    [context],
  );
  const copyContext = async () => {
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <details className="nova-work-context" data-testid="nova-work-context">
      <summary>
        <span className="nova-work-context-heading">
          <strong>Контекст задачи</strong>
          <small>{context.messageCount} сообщений · {context.fileCount} файлов</small>
        </span>
        <span className="nova-work-context-actions">
          <span>{context.latestRequest ? "Контекст из чата подключён" : "Пока нет запроса из чата"}</span>
          <button type="button" onClick={(event) => { event.preventDefault(); void copyContext(); }}>
            {copied ? "Скопировано" : "Скопировать"}
          </button>
        </span>
      </summary>
      <div className="nova-work-context-body">
        {context.latestRequest
          ? <p><b>Последний запрос</b>{context.latestRequest}</p>
          : <p>Напиши задачу в чате проекта — она появится здесь.</p>}
        <p><b>Рабочая среда</b>{context.template} · {context.projectInitialized ? "проект готов" : "проект не инициализирован"}</p>
        {context.activeFile && <p><b>Активный файл</b>{context.activeFile}</p>}
        <p><b>Файлы проекта</b>{context.filePaths.length ? context.filePaths.slice(0, 12).join(" · ") : "Файлов пока нет"}</p>
        <small>Передаются текст переписки и имена файлов. Содержимое файлов и ключи доступа в этот блок не включаются.</small>
        <button
          type="button"
          className="nova-work-context-run-button"
          disabled={!executionPrompt || isGenerating}
          onClick={() => {
            if (executionPrompt && !isGenerating) void onStartTask(executionPrompt);
          }}
        >
          {isGenerating ? "NOVA выполняет задачу…" : "Запустить задачу в NOVA"}
        </button>
      </div>
    </details>
  );
}

export function StudioShell({
  activeId,
  conversations,
  onCreateProject,
  onOpenProject,
  onOpenSettings,
  onStartWorkTask,
  onContinueTask,
  isGenerating,
  chat,
  work,
}: StudioShellProps) {
  const [page, setPage] = useState<StudioPage>(() => activeId && conversations[activeId] ? "workspace" : "home");
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>("chat");
  const [hasVisitedWork, setHasVisitedWork] = useState(false);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [projectSort, setProjectSort] = useState<"recent" | "oldest" | "name">("recent");
  const [categoryFilter, setCategoryFilter] = useState<ProjectCategory | "all">("all");
  const [categories, setCategories] = useState<Record<string, ProjectCategory>>(readCategories);
  const [noteDraft, setNoteDraft] = useState("");
  const [mcpPanelOpen, setMcpPanelOpen] = useState(false);
  const [skillsPanelOpen, setSkillsPanelOpen] = useState(false);
  const lastOpenedProjectId = useRef<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!activeId || !conversations[activeId]) {
      lastOpenedProjectId.current = null;
      return;
    }
    if (lastOpenedProjectId.current === activeId) return;
    const previouslyOpenedProject = lastOpenedProjectId.current;
    lastOpenedProjectId.current = activeId;
    // Keep the Home dashboard as the first-run landing page. Direct project
    // selections are already handled by openProject/createProject; this effect
    // only follows project switches initiated inside ChatInterface.
    if (previouslyOpenedProject !== null) {
      setPage("workspace");
      setWorkspaceView("chat");
    }
  }, [activeId, conversations]);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  const journalTasks = useTaskJournalStore((state) => state.tasks);
  const journalHydrated = useTaskJournalStore((state) => state._hasHydrated);
  const usageLedgerHydrated = useModelUsageLedgerStore((state) => state._hasHydrated);
  const subagentUsageTotals = useModelUsageLedgerStore((state) => state.subagentTotals);
  const auxiliaryUsageTotals = useModelUsageLedgerStore((state) => state.auxiliaryTotals);
  const recentTasks = useMemo(
    () => Object.values(journalTasks)
      .filter((task) => conversations[task.conversationId] && !conversations[task.conversationId].archived)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 6),
    [journalTasks, conversations],
  );
  // Migrate summaries from the bounded task journal into the durable ledger.
  // This preserves totals from installations that stored child usage before the
  // long-lived ledger existed, without counting runs twice.
  useEffect(() => {
    if (!journalHydrated || !usageLedgerHydrated) return;
    const ledger = useModelUsageLedgerStore.getState();
    for (const task of Object.values(journalTasks)) {
      if (task.kind === "subagent" && task.usage) {
        ledger.recordSubagentUsage(task.id, task.usage);
      }
    }
  }, [journalTasks, journalHydrated, usageLedgerHydrated]);

  const modelUsage = useMemo(
    () => aggregateModelUsage(
      Object.values(conversations).flatMap((conversation) =>
        conversationBranchStates(conversation).flatMap((branch) => branch.messages),
      ),
      [
        { kind: "subagent", usage: subagentUsageTotals },
        { kind: "auxiliary", usage: auxiliaryUsageTotals },
      ],
    ),
    [conversations, subagentUsageTotals, auxiliaryUsageTotals],
  );
  const tokenFormatter = new Intl.NumberFormat("ru-RU", {
    notation: "compact",
    maximumFractionDigits: 1,
  });
  const formattedModelTokens = modelUsage.totalTokens > 0
    ? tokenFormatter.format(modelUsage.totalTokens)
    : "—";
  const formattedInputTokens = tokenFormatter.format(modelUsage.inputTokens);
  const formattedOutputTokens = tokenFormatter.format(modelUsage.outputTokens);
  const memories = useMemoryStore((state) => state.memories);
  const addMemory = useMemoryStore((state) => state.add);
  const removeMemory = useMemoryStore((state) => state.remove);
  const projects = useMemo(
    () => Object.values(conversations).filter((item) => !item.archived)
      .sort((a, b) => b.updatedAt - a.updatedAt),
    [conversations],
  );
  const activeProject = activeId ? conversations[activeId] : undefined;
  const sidebarProjects = projects.filter((project) => {
    if (!query.trim()) return true;
    const value = query.trim().toLocaleLowerCase("ru");
    return projectTitle(project).toLocaleLowerCase("ru").includes(value) ||
      projectSummary(project).toLocaleLowerCase("ru").includes(value);
  });
  const filteredProjects = projects
    .filter((project) => {
      const title = projectTitle(project).toLocaleLowerCase("ru");
      const summary = projectSummary(project).toLocaleLowerCase("ru");
      const value = query.trim().toLocaleLowerCase("ru");
      const matchesQuery = !value || title.includes(value) || summary.includes(value);
      const category = categories[project.id] ?? "other";
      return matchesQuery && (categoryFilter === "all" || category === categoryFilter);
    })
    .sort((a, b) => {
      if (projectSort === "oldest") return a.updatedAt - b.updatedAt;
      if (projectSort === "name") return projectTitle(a).localeCompare(projectTitle(b), "ru");
      return b.updatedAt - a.updatedAt;
    });

  const setProjectCategory = (id: string, category: ProjectCategory) => {
    setCategories((current) => {
      const next = { ...current, [id]: category };
      try { localStorage.setItem(CATEGORY_STORAGE_KEY, JSON.stringify(next)); } catch { /* storage may be unavailable */ }
      return next;
    });
  };

  const createProject = () => {
    const id = onCreateProject();
    setProjectCategory(id, "apps");
    onOpenProject(id);
    setWorkspaceView("chat");
    setPage("workspace");
  };

  const openProject = (id: string) => {
    onOpenProject(id);
    setWorkspaceView("chat");
    setPage("workspace");
  };

  const currentTitle = activeProject ? projectTitle(activeProject) : "Новый чат";
  const workContext = activeProject ? buildProjectWorkContext(activeProject) : null;

  return (
    <div className="nova-shell nova-shell-v2" data-testid="nova-studio-shell">
      <aside className="nova-sidebar">
        <div className="nova-sidebar-tools">
          <button
            type="button"
            className={"nova-sidebar-tool" + (searchOpen ? " is-active" : "")}
            aria-label="Поиск проектов"
            aria-expanded={searchOpen}
            onClick={() => { setSearchOpen((value) => !value); if (searchOpen) setQuery(""); }}
          >
            {searchOpen ? <X size={18} /> : <Search size={18} />}
          </button>
        </div>
        <button
          type="button"
          className={"nova-knowledge-nav" + (page === "home" ? " is-active" : "")}
          aria-current={page === "home" ? "page" : undefined}
          onClick={() => setPage("home")}
        >
          <Home size={18} /><span>Главная</span>
        </button>
        <button
          type="button"
          className={"nova-knowledge-nav" + (page === "knowledge" ? " is-active" : "")}
          aria-current={page === "knowledge" ? "page" : undefined}
          onClick={() => setPage("knowledge")}
        >
          <BookOpen size={18} /><span>Библиотека знаний</span>
        </button>
        <button
          type="button"
          className={"nova-knowledge-nav" + (page === "tools" ? " is-active" : "")}
          aria-current={page === "tools" ? "page" : undefined}
          onClick={() => setPage("tools")}
        >
          <Wrench size={18} /><span>Инструменты</span>
        </button>

        {searchOpen && (
          <div className="nova-sidebar-search">
            <Search size={15} aria-hidden="true" />
            <input
              ref={searchInputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Поиск проектов"
              aria-label="Фильтр проектов"
            />
            {query && <button type="button" aria-label="Очистить поиск" onClick={() => setQuery("")}><X size={14} /></button>}
          </div>
        )}

        <section className="nova-project-nav" aria-label="Проекты">
          <div className="nova-project-nav-heading">
            <button type="button" onClick={() => setPage("projects")} aria-current={page === "projects" ? "page" : undefined}>Проекты</button>
            <button type="button" className="nova-add-project" onClick={createProject} aria-label="Новый проект" title="Новый проект">
              <Plus size={17} />
            </button>
          </div>
          <nav className="nova-project-nav-list" aria-label="Список проектов">
            {sidebarProjects.map((project) => (
              <button
                key={project.id}
                type="button"
                onClick={() => openProject(project.id)}
                className={"nova-project-nav-item" + (activeId === project.id && page === "workspace" ? " is-active" : "")}
                title={projectTitle(project)}
              >
                <span className="nova-project-nav-dot" />
                <span>{projectTitle(project)}</span>
              </button>
            ))}
            {sidebarProjects.length === 0 && (
              <p className="nova-sidebar-empty">{query ? "Ничего не найдено" : "Создай первый проект"}</p>
            )}
          </nav>
        </section>

        <div className="nova-sidebar-bottom">
          <button type="button" className="nova-settings-link" title="Настройки" onClick={onOpenSettings}>
            <Settings2 size={18} /><span>Настройки</span>
          </button>
        </div>
      </aside>

      <main className="nova-main">
        <div
          className="nova-workspace"
          style={{ display: page === "workspace" ? "flex" : "none" }}
          aria-hidden={page !== "workspace"}
          data-testid="nova-workspace-screen"
        >
          <header className="nova-topbar nova-chat-topbar">
            <div className="nova-chat-title" title={currentTitle}>{currentTitle}</div>
            <div className="nova-mode-switch" role="group" aria-label="Режим работы NOVA">
              <button
                type="button"
                className={workspaceView === "chat" ? "is-active" : ""}
                aria-pressed={workspaceView === "chat"}
                onClick={() => setWorkspaceView("chat")}
              >
                Чат
              </button>
              <button
                type="button"
                className={workspaceView === "work" ? "is-active" : ""}
                aria-pressed={workspaceView === "work"}
                onClick={() => {
                  setHasVisitedWork(true);
                  setWorkspaceView("work");
                }}
              >
                <Code2 size={14} /> Работа
              </button>
            </div>
            <div className="nova-topbar-spacer" aria-hidden="true" />
          </header>
          <div className="nova-workspace-content">
            <div
              className="nova-chat-mode"
              data-testid="nova-chat-mode"
              style={{ display: workspaceView === "chat" ? "flex" : "none" }}
              aria-hidden={workspaceView !== "chat"}
            >
              {chat}
            </div>
            {hasVisitedWork && (
              <div
                className="nova-work-mode"
                data-testid="nova-work-mode"
                style={{ display: workspaceView === "work" ? "block" : "none" }}
                aria-hidden={workspaceView !== "work"}
              >
                {workContext && (
                  <WorkContextHandoff
                    context={workContext}
                    onStartTask={onStartWorkTask}
                    isGenerating={isGenerating}
                  />
                )}
                {work}
              </div>
            )}
          </div>
        </div>

        {page === "projects" && (
          <div className="nova-page-screen">
            <header className="nova-topbar nova-page-topbar"><h1>Проекты</h1></header>
            <div className="nova-page-scroll nova-projects-page">
              <div className="nova-project-toolbar">
                <div className="nova-search-field">
                  <Search size={16} />
                  <input value={query} onChange={(event) => { setQuery(event.target.value); setSearchOpen(true); }} placeholder="Поиск проектов" aria-label="Поиск проектов" />
                </div>
                <select aria-label="Категория проекта" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as ProjectCategory | "all")}>
                  <option value="all">Все категории</option>
                  {CATEGORY_KEYS.map((key) => <option key={key} value={key}>{CATEGORY_LABELS[key]}</option>)}
                </select>
                <select aria-label="Сортировка проектов" value={projectSort} onChange={(event) => setProjectSort(event.target.value as typeof projectSort)}>
                  <option value="recent">Сначала новые</option><option value="oldest">Сначала старые</option><option value="name">По названию</option>
                </select>
              </div>
              <div className="nova-project-list">
                {filteredProjects.map((project) => (
                  <article key={project.id} className="nova-project-card-wrap">
                    <button type="button" className="nova-project-card" onClick={() => openProject(project.id)}>
                      <span className="nova-project-card-top"><span className="nova-project-number">ПРОЕКТ</span><span className="nova-project-date">{projectDate(project.updatedAt)}</span></span>
                      <strong>{projectTitle(project)}</strong>
                      <p>{projectSummary(project)}</p>
                      <span className="nova-project-card-bottom"><span>{project.messages.length} сообщений · {Object.keys(project.files).length} файлов</span><span><ChevronDown size={14} /></span></span>
                    </button>
                    <select aria-label={"Категория проекта " + projectTitle(project)} value={categories[project.id] ?? "other"} onChange={(event) => setProjectCategory(project.id, event.target.value as ProjectCategory)}>
                      {CATEGORY_KEYS.map((key) => <option key={key} value={key}>{CATEGORY_LABELS[key]}</option>)}
                    </select>
                  </article>
                ))}
                {filteredProjects.length === 0 && <div className="nova-empty-state"><strong>Проектов пока нет</strong><p>Нажми «+» рядом с заголовком «Проекты», чтобы начать.</p></div>}
              </div>
            </div>
          </div>
        )}

        {page === "home" && (
          <div className="nova-page-screen">
            <header className="nova-topbar nova-page-topbar"><h1>Главная</h1></header>
            <div className="nova-page-scroll nova-home-page">
              <section className="nova-home-hero">
                <div className="nova-eyebrow"><span className="nova-eyebrow-line" /> PERSONAL AI WORKSPACE</div>
                <h1>От идеи —<br /><em>к готовому результату.</em></h1>
                <p>Опиши, что хочешь создать. NOVA поможет организовать работу, выбрать инструменты и сохранить контекст каждого проекта.</p>
                <button type="button" className="nova-primary-button" aria-label="Создать проект" onClick={createProject}>
                  <Plus size={16} /> Создать проект <span aria-hidden="true">↗</span>
                </button>
                <div className="nova-hero-glow" aria-hidden="true" />
                <div className="nova-hero-orbit nova-orbit-one" aria-hidden="true" />
                <div className="nova-hero-orbit nova-orbit-two" aria-hidden="true" />
                <div className="nova-hero-core" aria-hidden="true"><BookOpen size={25} /></div>
              </section>

              <section className="nova-metrics-row" aria-label="Сводка рабочего пространства">
                <div className="nova-metric"><span>ПРОЕКТЫ</span><strong>{String(projects.length).padStart(2, "0")}</strong><small>Сохранены в NOVA</small></div>
                <div className="nova-metric"><span>ЗАМЕТКИ</span><strong>{String(memories.length).padStart(2, "0")}</strong><small>В библиотеке знаний</small></div>
                <div className="nova-metric"><span>ФАЙЛЫ И РЕСУРСЫ</span><strong>{String(projects.reduce((sum, project) => sum + Object.keys(project.files).length + Object.keys(project.assets ?? {}).length, 0)).padStart(2, "0")}</strong><small>Во всех проектах</small></div>
                <div
                  className="nova-metric"
                  data-testid="nova-model-usage"
                  title={`Вход: ${modelUsage.inputTokens}; выход: ${modelUsage.outputTokens}; кэш: ${modelUsage.cachedInputTokens}; reasoning: ${modelUsage.reasoningTokens}. Стоимость не рассчитывается без подтверждённого тарифа.`}
                >
                  <span>AI-ТОКЕНЫ</span>
                  <strong>{formattedModelTokens}</strong>
                  {modelUsage.requests > 0 ? (
                    <>
                      <small>Учтено запросов: {modelUsage.requests} · служебных: {auxiliaryUsageTotals.requests}</small>
                      <small>API: {modelUsage.apiRequests} · Local CLI: {modelUsage.localCliRequests}</small>
                      <small className="nova-model-usage-detail">Вход: {formattedInputTokens} · выход: {formattedOutputTokens}</small>
                      <small className="nova-model-usage-detail">Стоимость не рассчитана</small>
                    </>
                  ) : (
                    <small>Появится после первых ответов моделей</small>
                  )}
                </div>
              </section>

              <section className="nova-section nova-task-section" aria-label="Последние задачи" data-testid="nova-task-journal">
                <div className="nova-section-heading">
                  <div><span className="nova-eyebrow">ИСТОРИЯ РАБОТЫ</span><h2>Последние задачи</h2></div>
                  {recentTasks.length > 0 && (
                    <span className="nova-task-summary">
                      {recentTasks.filter((task) => task.status === "running").length > 0
                        ? `В работе: ${recentTasks.filter((task) => task.status === "running").length}`
                        : `${recentTasks.length} последних`}
                    </span>
                  )}
                </div>
                {!journalHydrated ? (
                  <div className="nova-task-empty" role="status">Загружаю сохранённую историю…</div>
                ) : recentTasks.length > 0 ? (
                  <div className="nova-task-list">
                    {recentTasks.map((task) => {
                      const project = conversations[task.conversationId];
                      if (!project) return null;
                      const title = task.kind === "subagent"
                        ? `Агент · ${task.label || "Подзадача"}`
                        : task.continuedFromTaskId
                          ? `Продолжение · ${projectTitle(project)}`
                          : projectTitle(project);
                      const detail = `${TASK_PHASE_LABELS[task.phase]}${task.currentTool ? ` · ${task.currentTool}` : ""}`;
                      const status = TASK_STATUS_LABELS[task.status];
                      const canContinue =
                        task.kind === "conversation" &&
                        ["interrupted", "needs_attention", "failed", "aborted"].includes(task.status);
                      return (
                        <div key={task.id} className="nova-task-entry-wrap">
                          <button
                            type="button"
                            className="nova-task-entry"
                            data-status={task.status}
                            data-testid={`nova-task-entry-${task.id}`}
                            aria-label={`${title} — ${status}`}
                            onClick={() => openProject(task.conversationId)}
                          >
                            <span className="nova-task-icon" aria-hidden="true"><Bot size={16} /></span>
                            <span className="nova-task-copy">
                              <strong>{title}</strong>
                              <small>{detail}</small>
                            </span>
                            <span className="nova-task-meta">
                              <span className="nova-task-status">{status}</span>
                              <small>{projectDate(task.updatedAt)}</small>
                            </span>
                            <ChevronRight className="nova-task-chevron" size={15} aria-hidden="true" />
                          </button>
                          {canContinue && onContinueTask && (
                            <button
                              type="button"
                              className="nova-task-resume"
                              data-testid={`nova-task-resume-${task.id}`}
                              aria-label={`Продолжить задачу: ${title}`}
                              disabled={isGenerating}
                              onClick={() => void onContinueTask(task)}
                            >
                              Продолжить
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="nova-task-empty">
                    <strong>Здесь появятся твои задачи</strong>
                    <p>NOVA сохранит этапы работы, действия инструментов и итоговый статус. Тексты запросов и содержимое файлов в журнал не попадают.</p>
                  </div>
                )}
              </section>

              <section className="nova-section">
                <div className="nova-section-heading">
                  <div><span className="nova-eyebrow">ТВОЯ РАБОТА</span><h2>Недавние проекты</h2></div>
                  <button type="button" className="nova-text-link" onClick={() => setPage("projects")}>Все проекты <ChevronDown size={14} /></button>
                </div>
                {projects.length > 0 ? (
                  <div className="nova-project-grid">
                    {projects.slice(0, 4).map((project, index) => (
                      <button key={project.id} type="button" className="nova-project-card" onClick={() => openProject(project.id)}>
                        <span className="nova-project-card-top"><span className="nova-project-number">0{index + 1}</span><span className="nova-category-chip">{CATEGORY_LABELS[categories[project.id] ?? "other"]}</span></span>
                        <strong>{projectTitle(project)}</strong>
                        <p>{projectSummary(project)}</p>
                        <span className="nova-project-card-bottom"><span>{Object.keys(project.files).length} файлов · {project.messages.length} сообщений</span><ChevronDown size={14} /></span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="nova-empty-state">
                    <strong>Здесь начнётся твоя следующая работа</strong>
                    <p>Создай проект — переписка, файлы и история будут храниться вместе.</p>
                    <button type="button" onClick={createProject}>Создать первый проект <Plus size={14} /></button>
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {page === "tools" && (
          <div className="nova-page-screen">
            <header className="nova-topbar nova-page-topbar"><h1>Инструменты</h1></header>
            <div className="nova-page-scroll nova-tools-page">
              <div className="nova-page-intro">
                <div>
                  <span className="nova-eyebrow">ВОЗМОЖНОСТИ СИСТЕМЫ</span>
                  <h2>Возможности NOVA</h2>
                  <p>Что уже работает в NOVA и какие возможности ещё строятся.</p>
                </div>
              </div>
              <div className="nova-tool-grid">
                <article className="nova-tool-card">
                  <span className="nova-tool-icon"><Folder size={18} /></span>
                  <div>
                    <h2>Файлы и рабочее пространство</h2>
                    <p>Открывай файлы проекта, редактируй код и проверяй результат в предпросмотре.</p>
                    <button type="button" onClick={() => { setHasVisitedWork(true); setWorkspaceView("work"); setPage("workspace"); }}>
                      Открыть режим «Работа» <ChevronDown size={14} />
                    </button>
                  </div>
                  <span className="nova-tool-state is-ready">Встроено</span>
                </article>
                <article className="nova-tool-card">
                  <span className="nova-tool-icon"><Plus size={18} /></span>
                  <div>
                    <h2>Новый проект</h2>
                    <p>Отдельное пространство для задач, файлов, обсуждений и истории.</p>
                    <button type="button" onClick={() => { onCreateProject(); setPage("workspace"); setWorkspaceView("chat"); }}>
                      Создать проект <ChevronDown size={14} />
                    </button>
                  </div>
                  <span className="nova-tool-state is-ready">Доступно</span>
                </article>
                <article className="nova-tool-card">
                  <span className="nova-tool-icon"><ShieldCheck size={18} /></span>
                  <div>
                    <h2>Подключения MCP</h2>
                    <p>Добавляй внешние инструменты и серверы, проверяй подключение, проходи авторизацию и отдельно одобряй доступные действия.</p>
                    <button type="button" onClick={() => setMcpPanelOpen(true)}>
                      Настроить подключения <ChevronDown size={14} />
                    </button>
                  </div>
                  <span className="nova-tool-state">Управление доступно</span>
                </article>
                <article className="nova-tool-card">
                  <span className="nova-tool-icon"><Code2 size={18} /></span>
                  <div>
                    <h2>Навыки NOVA</h2>
                    <p>Добавляй инструкции и готовые рабочие процессы, включай автоматический подбор навыков для подходящих задач.</p>
                    <button type="button" onClick={() => setSkillsPanelOpen(true)}>
                      Управлять навыками <ChevronDown size={14} />
                    </button>
                  </div>
                  <span className="nova-tool-state">Управление доступно</span>
                </article>
                <article className="nova-tool-card">
                  <span className="nova-tool-icon"><BookOpen size={18} /></span>
                  <div>
                    <h2>Библиотека знаний</h2>
                    <p>Правила, решения и информация, которую NOVA учитывает в следующих задачах.</p>
                    <button type="button" onClick={() => setPage("knowledge")}>
                      Открыть библиотеку <ChevronDown size={14} />
                    </button>
                  </div>
                  <span className="nova-tool-state is-ready">Доступно</span>
                </article>
                <article className="nova-tool-card">
                  <span className="nova-tool-icon"><Wrench size={18} /></span>
                  <div>
                    <h2>Browser Agent и Computer Use</h2>
                    <p>Полноценное автономное управление браузером и macOS ещё находится в разработке. Эта версия не имитирует его работу.</p>
                    <span className="nova-tool-note">Следующий этап разработки</span>
                  </div>
                  <span className="nova-tool-state is-planned">В разработке</span>
                </article>
              </div>
            </div>
          </div>
        )}

        {page === "knowledge" && (
          <div className="nova-page-screen">
            <header className="nova-topbar nova-page-topbar"><h1>Библиотека знаний</h1></header>
            <div className="nova-page-scroll nova-knowledge-page">
              <form className="nova-note-composer" onSubmit={(event) => { event.preventDefault(); const value = noteDraft.trim(); if (!value) return; addMemory(value, "fact"); setNoteDraft(""); }}>
                <label htmlFor="nova-knowledge-note">Новая заметка</label>
                <textarea id="nova-knowledge-note" value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} rows={3} placeholder="Сохрани важное правило или информацию..." />
                <div><span>Сохраняется в библиотеке NOVA.</span><button type="submit" disabled={!noteDraft.trim()}>Сохранить <Plus size={14} /></button></div>
              </form>
              <div className="nova-notes-list">
                {memories.map((item) => (
                  <article key={item.id} className="nova-note-card">
                    <span className="nova-note-icon"><BookOpen size={16} /></span>
                    <p>{item.content}</p>
                    <button type="button" aria-label="Удалить заметку" onClick={() => removeMemory(item.id)}><X size={15} /></button>
                  </article>
                ))}
                {memories.length === 0 && <div className="nova-empty-state"><strong>Библиотека пока пуста</strong><p>Добавь заметку, чтобы не повторять одну и ту же информацию в каждом проекте.</p></div>}
              </div>
            </div>
          </div>
        )}
      </main>
      <McpPanel
        open={mcpPanelOpen}
        onClose={() => setMcpPanelOpen(false)}
        onTestServer={async (serverId) => {
          const { getMcpConnectionManager } = await import("../lib/mcp/connection-manager");
          await getMcpConnectionManager().testServer(serverId);
        }}
        onReconnectServer={async (serverId) => {
          const { getMcpConnectionManager } = await import("../lib/mcp/connection-manager");
          await getMcpConnectionManager().reconnectServer(serverId);
        }}
        onAuthorizeServer={async (serverId) => {
          const { getMcpConnectionManager } = await import("../lib/mcp/connection-manager");
          await getMcpConnectionManager().authorizeServer(serverId);
        }}
        onReviewServer={async (serverId) => {
          const { getMcpConnectionManager } = await import("../lib/mcp/connection-manager");
          await getMcpConnectionManager().approveServer(serverId);
        }}
      />
      <SkillsPanel
        open={skillsPanelOpen}
        onClose={() => setSkillsPanelOpen(false)}
      />
    </div>
  );
}
