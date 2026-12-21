import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity, ArrowUpRight, BookOpen, CheckCircle2, CircleHelp, Clock3,
  FileText, FolderKanban, GitBranch, Home, Layers3, LayoutGrid, List,
  MessageSquare, PanelRight, PanelRightClose, Plus, Search, Settings2,
  ShieldCheck, Sparkles, Wrench, X, Zap,
} from "lucide-react";
import type { Conversation } from "../types";
import { useMemoryStore } from "../store/memory";

type StudioPage = "home" | "projects" | "workspace" | "knowledge" | "tools";
type ProjectCategory = "apps" | "games" | "work" | "creative" | "research" | "documents" | "other";

const CATEGORY_LABELS: Record<ProjectCategory, string> = {
  apps: "Приложения", games: "Игры", work: "Работа", creative: "Творчество",
  research: "Исследования", documents: "Документы", other: "Другое",
};
const CATEGORY_KEYS = Object.keys(CATEGORY_LABELS) as ProjectCategory[];
const CATEGORY_STORAGE_KEY = "nova.project-categories.v1";

interface StudioShellProps {
  activeId: string | null;
  conversations: Record<string, Conversation>;
  hasConfiguredModelRuntime: boolean;
  isGenerating: boolean;
  runtime: string;
  modelLabel: string;
  onCreateProject: () => string;
  onOpenProject: (id: string) => void;
  onOpenSettings: () => void;
  children: ReactNode;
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
    (Object.keys(project.files).length > 0 ? "Рабочий проект с файлами" : "Начни с описания своей идеи");
}

function projectDate(timestamp: number): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(new Date(timestamp));
}

function IconButton({
  label, onClick, children,
}: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="nova-icon-button" onClick={onClick} aria-label={label} title={label}>
      {children}
    </button>
  );
}

export function StudioShell({
  activeId, conversations, hasConfiguredModelRuntime, isGenerating, runtime, modelLabel,
  onCreateProject, onOpenProject, onOpenSettings, children,
}: StudioShellProps) {
  const [page, setPage] = useState<StudioPage>(() =>
    activeId && conversations[activeId] ? "workspace" : "home",
  );
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<ProjectCategory | "all">("all");
  const [projectSort, setProjectSort] = useState<"recent" | "oldest" | "name">("recent");
  const [projectView, setProjectView] = useState<"grid" | "list">("grid");
  const [categories, setCategories] = useState<Record<string, ProjectCategory>>(readCategories);
  const [noteDraft, setNoteDraft] = useState("");
  const [showProjectInfo, setShowProjectInfo] = useState(true);
  const lastOpenedProjectId = useRef<string | null>(null);

  useEffect(() => {
    if (!activeId) {
      lastOpenedProjectId.current = null;
      return;
    }
    if (!conversations[activeId] || lastOpenedProjectId.current === activeId) return;
    lastOpenedProjectId.current = activeId;
    setPage("workspace");
  }, [activeId, conversations]);

  const memories = useMemoryStore((state) => state.memories);
  const addMemory = useMemoryStore((state) => state.add);
  const removeMemory = useMemoryStore((state) => state.remove);
  const projects = useMemo(
    () => Object.values(conversations).filter((item) => !item.archived)
      .sort((a, b) => b.updatedAt - a.updatedAt),
    [conversations],
  );
  const activeProject = activeId ? conversations[activeId] : undefined;
  const recentProjects = projects.slice(0, 4);
  const filteredProjects = projects
    .filter((project) => {
      const title = projectTitle(project).toLocaleLowerCase("ru");
      const summary = projectSummary(project).toLocaleLowerCase("ru");
      const matchesQuery = title.includes(query.toLocaleLowerCase("ru")) ||
        summary.includes(query.toLocaleLowerCase("ru"));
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
    setPage("workspace");
  };
  const openProject = (id: string) => {
    onOpenProject(id);
    setPage("workspace");
  };

  const navItems: Array<{ id: StudioPage; label: string; icon: typeof Home }> = [
    { id: "home", label: "Главная", icon: Home },
    { id: "projects", label: "Мои проекты", icon: FolderKanban },
    { id: "knowledge", label: "Библиотека знаний", icon: BookOpen },
    { id: "tools", label: "Инструменты", icon: Wrench },
  ];
  const pageTitle = page === "home" ? "Главная"
    : page === "projects" ? "Мои проекты"
      : page === "knowledge" ? "Библиотека знаний"
        : page === "tools" ? "Инструменты" : projectTitle(activeProject ?? ({ title: "Проект" } as Conversation));

  return (
    <div className="nova-shell" data-testid="nova-studio-shell">
      <aside className="nova-sidebar">
        <button type="button" className="nova-brand" onClick={() => setPage("home")} aria-label="NOVA — главная">
          <span className="nova-brand-mark"><Sparkles size={18} strokeWidth={2.2} /></span>
          <span className="nova-brand-copy">
            <strong>NOVA</strong>
            <small>PERSONAL AI WORKSPACE</small>
          </span>
        </button>

        <button type="button" onClick={createProject} className="nova-create-button">
          <Plus size={16} /><span>Новый проект</span><kbd>⌘ N</kbd>
        </button>

        <div className="nova-nav-label">Рабочее пространство</div>
        <nav className="nova-nav" aria-label="Основная навигация">
          {navItems.map((item) => {
            const Icon = item.icon;
            const selected = page === item.id || (page === "workspace" && item.id === "projects");
            return (
              <button
                key={item.id} type="button" onClick={() => setPage(item.id)}
                aria-current={selected ? "page" : undefined}
                className={"nova-nav-item" + (selected ? " is-active" : "")}
              >
                <Icon size={17} strokeWidth={1.8} /><span>{item.label}</span>
                {item.id === "projects" && projects.length > 0 && <small>{projects.length}</small>}
              </button>
            );
          })}
        </nav>

        <div className="nova-sidebar-section">
          <div className="nova-nav-label nova-recent-heading">
            <span>Недавние проекты</span>
            <button type="button" onClick={() => setPage("projects")}>Все</button>
          </div>
          {recentProjects.map((project) => (
            <button
              key={project.id} type="button" onClick={() => openProject(project.id)}
              className={"nova-recent-item" + (activeId === project.id && page === "workspace" ? " is-active" : "")}
              title={projectTitle(project)}
            >
              <span className="nova-recent-dot" /><span>{projectTitle(project)}</span>
            </button>
          ))}
          {recentProjects.length === 0 && <p className="nova-sidebar-empty">Твои проекты появятся здесь</p>}
        </div>

        <div className="nova-sidebar-bottom">
          <div className={"nova-runtime-card" + (hasConfiguredModelRuntime ? " is-ready" : "")}>
            <span className="nova-runtime-indicator" />
            <span><strong>{hasConfiguredModelRuntime ? "AI-среда настроена" : "Подключи AI-модель"}</strong><small>{hasConfiguredModelRuntime ? (modelLabel || "Исполнитель готов") : "Настройка займёт пару минут"}</small></span>
            <button type="button" onClick={onOpenSettings} aria-label="Настроить AI"><ArrowUpRight size={15} /></button>
          </div>
          <button type="button" onClick={onOpenSettings} className="nova-settings-link">
            <Settings2 size={17} /><span>Настройки</span>
          </button>
          <div className="nova-sidebar-version">NOVA · PERSONAL AI STUDIO</div>
        </div>
      </aside>

      <main className="nova-main">
        {page === "workspace" ? (
          <div className="nova-workspace">
            <header className="nova-topbar">
              <div className="nova-breadcrumb">
                <button type="button" onClick={() => setPage("projects")}>Проекты</button>
                <span>/</span><strong>{pageTitle}</strong>
              </div>
              <div className="nova-topbar-actions">
                <span className={"nova-status-pill" + (isGenerating ? " is-running" : "")}>
                  <span />{isGenerating ? "Выполняется" : "Готов к работе"}
                </span>
                <span className="nova-model-pill"><Zap size={13} />{modelLabel || "Модель не выбрана"}</span>
                <IconButton label={showProjectInfo ? "Скрыть информацию о проекте" : "Показать информацию о проекте"} onClick={() => setShowProjectInfo((current) => !current)}>
                  {showProjectInfo ? <PanelRightClose size={17} /> : <PanelRight size={17} />}
                </IconButton>
              </div>
            </header>
            <div className="nova-workspace-content">{children}</div>
          </div>
        ) : (
          <>
            <header className="nova-topbar">
              <div className="nova-page-heading"><span>ПРОСТРАНСТВО / NOVA</span><strong>{pageTitle}</strong></div>
              <div className="nova-topbar-actions">
                {page !== "home" && <button type="button" className="nova-topbar-button" onClick={createProject}><Plus size={15} /> Новый проект</button>}
                <IconButton label="Открыть настройки" onClick={onOpenSettings}><Settings2 size={17} /></IconButton>
              </div>
            </header>

            {page === "home" && (
              <div className="nova-page-scroll">
                <section className="nova-home-hero">
                  <div className="nova-eyebrow"><span className="nova-eyebrow-line" /> PERSONAL AI WORKSPACE</div>
                  <h1>От идеи —<br /><em>к готовому результату.</em></h1>
                  <p>Опиши, что хочешь создать. NOVA поможет организовать работу, выбрать подходящие инструменты и сохранить весь контекст проекта.</p>
                  <button type="button" className="nova-primary-button" onClick={createProject}><Plus size={17} /> Создать проект <span>↗</span></button>
                  <div className="nova-hero-glow" aria-hidden="true" />
                  <div className="nova-hero-orbit nova-orbit-one" aria-hidden="true" />
                  <div className="nova-hero-orbit nova-orbit-two" aria-hidden="true" />
                  <div className="nova-hero-core" aria-hidden="true"><Sparkles size={30} /></div>
                </section>

                <section className="nova-metrics-row" aria-label="Сводка рабочего пространства">
                  <div className="nova-metric"><span>ПРОЕКТЫ</span><strong>{projects.length.toString().padStart(2, "0")}</strong><small>Сохранены в NOVA</small></div>
                  <div className="nova-metric"><span>БИБЛИОТЕКА ЗНАНИЙ</span><strong>{memories.length.toString().padStart(2, "0")}</strong><small>Общие заметки</small></div>
                  <div className="nova-metric"><span>AI-СРЕДА</span><strong className="nova-metric-state">{hasConfiguredModelRuntime ? "Подключена" : "Не настроена"}</strong><small>{modelLabel || "Нет выбранной модели"}</small></div>
                </section>

                <section className="nova-section">
                  <div className="nova-section-heading"><div><span className="nova-eyebrow">ТВОЯ РАБОТА</span><h2>Недавние проекты</h2></div><button type="button" className="nova-text-link" onClick={() => setPage("projects")}>Все проекты <ArrowUpRight size={14} /></button></div>
                  {recentProjects.length > 0 ? (
                    <div className="nova-project-grid">
                      {recentProjects.map((project, index) => (
                        <button key={project.id} type="button" className="nova-project-card" onClick={() => openProject(project.id)}>
                          <span className="nova-project-card-top"><span className="nova-project-number">0{index + 1}</span><span className="nova-category-chip">{CATEGORY_LABELS[categories[project.id] ?? "other"]}</span></span>
                          <strong>{projectTitle(project)}</strong>
                          <p>{projectSummary(project)}</p>
                          <span className="nova-project-card-bottom"><span>{Object.keys(project.files).length} файлов · {project.messages.length} сообщений</span><ArrowUpRight size={15} /></span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="nova-empty-state">
                      <span className="nova-empty-icon"><Layers3 size={22} /></span>
                      <strong>Здесь начнётся твоя следующая работа</strong>
                      <p>Создай проект — переписка, файлы и история будут храниться вместе.</p>
                      <button type="button" onClick={createProject}>Создать первый проект <ArrowUpRight size={14} /></button>
                    </div>
                  )}
                </section>

                <section className="nova-bottom-prompt">
                  <div><span className="nova-eyebrow">ОДНА СРЕДА ДЛЯ РАЗНЫХ ЗАДАЧ</span><strong>Создавай. Исследуй. Развивай.</strong><p>Приложения, документы, исследования и творческие проекты — в одном пространстве.</p></div>
                  <div className="nova-prompt-symbol"><Sparkles size={23} /></div>
                </section>
              </div>
            )}

            {page === "projects" && (
              <div className="nova-page-scroll nova-projects-page">
                <div className="nova-page-intro"><div><span className="nova-eyebrow">ТВОЯ РАБОЧАЯ БАЗА</span><h1>Мои проекты</h1><p>Каждый проект хранит свою переписку, файлы и историю работы.</p></div><button type="button" className="nova-primary-button" onClick={createProject}><Plus size={16} /> Новый проект</button></div>
                <div className="nova-project-toolbar">
                  <div className="nova-search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск по названию и описанию" /></div>
                  <select aria-label="Категория проекта" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as ProjectCategory | "all")}><option value="all">Все категории</option>{CATEGORY_KEYS.map((key) => <option key={key} value={key}>{CATEGORY_LABELS[key]}</option>)}</select>
                  <select aria-label="Сортировка проектов" value={projectSort} onChange={(event) => setProjectSort(event.target.value as typeof projectSort)}><option value="recent">Сначала новые</option><option value="oldest">Сначала старые</option><option value="name">По названию</option></select>
                  <div className="nova-view-switch" role="group" aria-label="Вид проектов"><button type="button" aria-label="Карточки" aria-pressed={projectView === "grid"} onClick={() => setProjectView("grid")}><LayoutGrid size={15} /></button><button type="button" aria-label="Список" aria-pressed={projectView === "list"} onClick={() => setProjectView("list")}><List size={15} /></button></div>
                </div>
                <div className={projectView === "grid" ? "nova-project-grid nova-project-grid-all" : "nova-project-list"}>
                  {filteredProjects.map((project, index) => (
                    <article key={project.id} className="nova-project-card-wrap">
                      <button type="button" className="nova-project-card" onClick={() => openProject(project.id)}>
                        <span className="nova-project-card-top"><span className="nova-project-number">№ {String(index + 1).padStart(2, "0")}</span><span className="nova-category-chip">{CATEGORY_LABELS[categories[project.id] ?? "other"]}</span></span>
                        <strong>{projectTitle(project)}</strong><p>{projectSummary(project)}</p>
                        <span className="nova-project-card-bottom"><span>{project.messages.length} сообщений · {Object.keys(project.files).length} файлов · {projectDate(project.updatedAt)}</span><ArrowUpRight size={15} /></span>
                      </button>
                      <select aria-label={"Категория проекта " + projectTitle(project)} value={categories[project.id] ?? "other"} onChange={(event) => setProjectCategory(project.id, event.target.value as ProjectCategory)}>{CATEGORY_KEYS.map((key) => <option key={key} value={key}>{CATEGORY_LABELS[key]}</option>)}</select>
                    </article>
                  ))}
                  {filteredProjects.length === 0 && <div className="nova-empty-state"><strong>Проекты не найдены</strong><p>Попробуй изменить запрос или фильтр.</p></div>}
                </div>
              </div>
            )}

            {page === "knowledge" && (
              <div className="nova-page-scroll nova-knowledge-page">
                <div className="nova-page-intro"><div><span className="nova-eyebrow">ОБЩИЙ КОНТЕКСТ</span><h1>Библиотека знаний</h1><p>Сохраняй полезную информацию, которую можно использовать в разных проектах.</p></div></div>
                <form className="nova-note-composer" onSubmit={(event) => { event.preventDefault(); const value = noteDraft.trim(); if (!value) return; addMemory(value, "fact"); setNoteDraft(""); }}>
                  <label htmlFor="nova-knowledge-note">Новая заметка</label>
                  <textarea id="nova-knowledge-note" value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} rows={3} placeholder="Правило, идея, важная деталь или инструкция..." />
                  <div><span>Заметки сохраняются в локальной библиотеке NOVA.</span><button type="submit" disabled={!noteDraft.trim()}>Сохранить заметку <Plus size={14} /></button></div>
                </form>
                <div className="nova-notes-list">
                  {memories.map((item) => (
                    <article key={item.id} className="nova-note-card"><span className="nova-note-icon"><BookOpen size={16} /></span><p>{item.content}</p><button type="button" aria-label="Удалить заметку" onClick={() => removeMemory(item.id)}><X size={15} /></button></article>
                  ))}
                  {memories.length === 0 && <div className="nova-empty-state"><span className="nova-empty-icon"><BookOpen size={22} /></span><strong>Библиотека пока пуста</strong><p>Добавь заметку, чтобы не повторять одну и ту же информацию в каждом проекте.</p></div>}
                </div>
              </div>
            )}

            {page === "tools" && (
              <div className="nova-page-scroll nova-tools-page">
                <div className="nova-page-intro"><div><span className="nova-eyebrow">ВОЗМОЖНОСТИ СИСТЕМЫ</span><h1>Инструменты</h1><p>Подключения и функции, доступные текущей версии NOVA.</p></div></div>
                <div className="nova-tool-grid">
                  <article className="nova-tool-card"><span className="nova-tool-icon"><Zap size={18} /></span><div><h2>Модели и провайдеры</h2><p>{hasConfiguredModelRuntime ? "AI-исполнитель настроен. Подключениями и профилями можно управлять в настройках." : "Подключи локальную модель или облачного провайдера."}</p><button type="button" onClick={onOpenSettings}>Открыть настройки <ArrowUpRight size={14} /></button></div><span className={"nova-tool-state" + (hasConfiguredModelRuntime ? " is-ready" : "")}>{hasConfiguredModelRuntime ? "Настроено" : "Требует настройки"}</span></article>
                  <article className="nova-tool-card"><span className="nova-tool-icon"><ShieldCheck size={18} /></span><div><h2>Права и рабочая область</h2><p>Настройки доступа, профили разрешений и поведение локальной среды.</p><button type="button" onClick={onOpenSettings}>Параметры безопасности <ArrowUpRight size={14} /></button></div><span className="nova-tool-state">Настройки</span></article>
                  <article className="nova-tool-card"><span className="nova-tool-icon"><Activity size={18} /></span><div><h2>Диагностика</h2><p>Проверка конфигурации и доступности текущего AI-подключения.</p><button type="button" onClick={onOpenSettings}>Открыть диагностику <ArrowUpRight size={14} /></button></div><span className="nova-tool-state">Доступно</span></article>
                  <article className="nova-tool-card"><span className="nova-tool-icon"><Wrench size={18} /></span><div><h2>Browser Agent и Computer Use</h2><p>Полноценное автономное управление браузером и macOS ещё находится в разработке и здесь не объявляется готовым.</p><span className="nova-tool-note">Следующий этап разработки</span></div><span className="nova-tool-state is-planned">В разработке</span></article>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {page === "workspace" && showProjectInfo && (
        <aside className="nova-project-inspector" aria-label="Информация о проекте" data-testid="project-info-panel">
          <div className="nova-inspector-heading"><span>СВЕДЕНИЯ О ПРОЕКТЕ</span><IconButton label="Скрыть панель проекта" onClick={() => setShowProjectInfo(false)}><PanelRightClose size={16} /></IconButton></div>
          <div className="nova-inspector-project"><span className="nova-inspector-project-icon"><FolderKanban size={18} /></span><strong>{activeProject ? projectTitle(activeProject) : "Рабочее пространство"}</strong><small>{activeProject?.isProjectInitialized ? "Проект с файлами" : "Новый проект"}</small></div>
          <div className="nova-inspector-status"><span className={isGenerating ? "is-running" : ""} />{isGenerating ? "Запрос обрабатывается" : "Ожидает задачу"}</div>
          <div className="nova-inspector-divider" />
          <section className="nova-inspector-section"><div><Clock3 size={14} /> Состояние</div><p>{isGenerating ? "Сейчас выполняется запрос к AI. Результат будет показан в переписке." : "Активных операций сейчас нет."}</p></section>
          <section className="nova-inspector-section"><div><FileText size={14} /> Файлы проекта</div><p>{activeProject ? Object.keys(activeProject.files).length + Object.keys(activeProject.assets ?? {}).length : 0} файлов и ресурсов</p><div className="nova-inspector-files">{activeProject && [...Object.keys(activeProject.files), ...Object.keys(activeProject.assets ?? {})].slice(0, 8).map((path) => <span key={path} title={path}>{path}</span>)}</div></section>
          <section className="nova-inspector-section"><div><GitBranch size={14} /> Версия</div><p>{activeProject?.activeBranchId ? activeProject.branches?.[activeProject.activeBranchId]?.name ?? "Текущая ветка" : "Основная версия"}</p></section>
          <section className="nova-inspector-section"><div><Zap size={14} /> Исполнитель</div><p className="nova-inspector-model">{modelLabel || "Модель не выбрана"}</p><small>{runtime === "localCli" ? "Локальный CLI-агент" : runtime === "api" ? "API-провайдер" : runtime || "Режим не определён"}</small></section>
          <div className="nova-inspector-footer"><span>Сообщения</span><strong>{activeProject?.messages.length ?? 0}</strong><span>Изменено</span><strong>{activeProject ? projectDate(activeProject.updatedAt) : "—"}</strong></div>
        </aside>
      )}
    </div>
  );
}
