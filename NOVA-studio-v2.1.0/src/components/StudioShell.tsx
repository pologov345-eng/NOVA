import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  BookOpen,
  CircleHelp,
  FolderKanban,
  Home,
  Layers3,
  MessageSquare,
  Plus,
  Search,
  PanelRight,
  PanelRightClose,
  FileText,
  GitBranch,
  Clock3,
  LayoutGrid,
  List,
  Settings2,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import type { Conversation } from "../types";
import { useMemoryStore } from "../store/memory";

type StudioPage = "home" | "projects" | "workspace" | "knowledge" | "tools";
type ProjectCategory =
  | "apps"
  | "games"
  | "work"
  | "creative"
  | "research"
  | "documents"
  | "other";

const CATEGORY_LABELS: Record<ProjectCategory, string> = {
  apps: "Приложения",
  games: "Игры",
  work: "Работа",
  creative: "Творчество",
  research: "Исследования",
  documents: "Документы",
  other: "Другое",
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
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([, value]) => typeof value === "string" && value in CATEGORY_LABELS,
      ),
    ) as Record<string, ProjectCategory>;
  } catch {
    return {};
  }
}

function projectTitle(project: Conversation): string {
  return project.title && project.title !== "__new_app__"
    ? project.title
    : "Новый проект";
}

function projectSummary(project: Conversation): string {
  const firstUserMessage = project.messages.find((message) => message.role === "user");
  const content = firstUserMessage?.content;
  const summary = typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.filter((part) => part.type === "text").map((part) => part.text).join(" ")
      : "";
  return summary.trim().replace(/\\s+/g, " ").slice(0, 120) ||
    (Object.keys(project.files).length > 0 ? "Рабочий проект с файлами" : "Новый проект без описания");
}

function projectDate(timestamp: number): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

export function StudioShell({
  activeId,
  conversations,
  hasConfiguredModelRuntime,
  isGenerating,
  runtime,
  modelLabel,
  onCreateProject,
  onOpenProject,
  onOpenSettings,
  children,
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
  const restoredProjectHandled = useRef(false);

  useEffect(() => {
    if (restoredProjectHandled.current || !activeId) return;
    const restoredProject = conversations[activeId];
    if (!restoredProject) return;
    restoredProjectHandled.current = true;
    const hasExistingWork =
      restoredProject.title !== "__new_app__" ||
      restoredProject.messages.length > 0 ||
      Object.keys(restoredProject.files).length > 0;
    if (hasExistingWork) setPage("workspace");
  }, [activeId, conversations]);
  const memories = useMemoryStore((state) => state.memories);
  const addMemory = useMemoryStore((state) => state.add);
  const removeMemory = useMemoryStore((state) => state.remove);
  const projects = useMemo(
    () => Object.values(conversations).filter((item) => !item.archived).sort((a, b) => b.updatedAt - a.updatedAt),
    [conversations],
  );
  const activeProject = activeId ? conversations[activeId] : undefined;
  const recentProjects = projects.slice(0, 5);
  const filteredProjects = projects
    .filter((project) => {
      const title = projectTitle(project).toLocaleLowerCase("ru");
      const matchesQuery = title.includes(query.toLocaleLowerCase("ru"));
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
      localStorage.setItem(CATEGORY_STORAGE_KEY, JSON.stringify(next));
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

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden bg-background text-foreground" data-testid="nova-studio-shell">
      <aside className="flex w-[224px] shrink-0 flex-col border-r border-border/70 bg-sidebar px-3 py-4 max-[760px]:w-[64px] max-[760px]:px-2">
        <button
          type="button"
          className="mb-7 flex items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-sidebar-accent"
          onClick={() => setPage("home")}
          aria-label="NOVA — главная"
        >
          <span className="flex size-9 items-center justify-center rounded-xl bg-foreground text-background">
            <Sparkles size={18} />
          </span>
          <span className="min-w-0 max-[760px]:hidden">
            <span className="block text-sm font-semibold tracking-[0.18em]">NOVA</span>
            <span className="block text-[10px] text-muted-foreground">PERSONAL AI STUDIO</span>
          </span>
        </button>

        <button
          type="button"
          onClick={createProject}
          className="mb-5 flex h-10 items-center justify-center gap-2 rounded-lg bg-foreground px-3 text-sm font-medium text-background transition hover:opacity-90"
        >
          <Plus size={16} />
          <span className="max-[760px]:hidden">Новый проект</span>
        </button>

        <nav className="space-y-1" aria-label="Основная навигация">
          {navItems.map((item) => {
            const Icon = item.icon;
            const selected = page === item.id || (page === "workspace" && item.id === "projects");
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setPage(item.id)}
                aria-current={selected ? "page" : undefined}
                className={
                  "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] transition " +
                  (selected ? "bg-sidebar-accent text-foreground" : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground")
                }
                title={item.label}
              >
                <Icon size={17} />
                <span className="max-[760px]:hidden">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-7 border-t border-border/70 pt-4">
          <div className="mb-2 flex items-center justify-between px-2">
            <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground max-[760px]:hidden">Недавние</span>
            <button type="button" onClick={() => setPage("projects")} className="text-[11px] text-muted-foreground hover:text-foreground max-[760px]:hidden">Все</button>
          </div>
          <div className="space-y-1">
            {recentProjects.map((project) => (
              <button
                key={project.id}
                type="button"
                onClick={() => openProject(project.id)}
                className={"flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs transition hover:bg-sidebar-accent " + (activeId === project.id && page === "workspace" ? "bg-sidebar-accent text-foreground" : "text-muted-foreground")}
                title={projectTitle(project)}
              >
                <MessageSquare size={14} className="shrink-0" />
                <span className="truncate max-[760px]:hidden">{projectTitle(project)}</span>
              </button>
            ))}
            {recentProjects.length === 0 && <p className="px-2 py-2 text-xs text-muted-foreground max-[760px]:hidden">Пока нет проектов</p>}
          </div>
        </div>

        <div className="mt-auto border-t border-border/70 pt-3">
          <button type="button" onClick={onOpenSettings} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] text-muted-foreground transition hover:bg-sidebar-accent hover:text-foreground">
            <Settings2 size={17} />
            <span className="max-[760px]:hidden">Настройки</span>
          </button>
          <div className="mt-2 flex items-center gap-2 px-3 py-2 text-[10px] text-muted-foreground max-[760px]:justify-center max-[760px]:px-0">
            <span className={"size-1.5 rounded-full " + (hasConfiguredModelRuntime ? "bg-emerald-500" : "bg-amber-500")} />
            <span className="max-[760px]:hidden">{hasConfiguredModelRuntime ? "AI подключён" : "AI не настроен"}</span>
          </div>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {page !== "workspace" && (
          <header className="flex h-12 shrink-0 items-center justify-between border-b border-border/70 px-5">
            <div className="text-sm font-medium">{({ home: "Главная", projects: "Мои проекты", knowledge: "Библиотека знаний", tools: "Инструменты" } as const)[page]}</div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setPage("projects")} className="flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"><Search size={14} /> Найти проект</button>
              <button type="button" onClick={onOpenSettings} className="rounded-md p-2 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Настройки"><Settings2 size={16} /></button>
            </div>
          </header>
        )}
        {page === "workspace" ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <header className="flex h-12 shrink-0 items-center justify-between border-b border-border/70 px-5">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{activeProject ? projectTitle(activeProject) : "Рабочее пространство"}</div>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span className="max-w-[240px] truncate rounded-md border border-border px-2 py-1">{modelLabel || (runtime === "localCli" ? "Локальный агент" : "Модель не выбрана")}</span>
                <span className="hidden sm:inline">{activeProject ? projectDate(activeProject.updatedAt) : ""}</span>
                <button type="button" onClick={() => setShowProjectInfo((current) => !current)} className="rounded-md p-1.5 hover:bg-accent" aria-label={showProjectInfo ? "Скрыть информацию о проекте" : "Показать информацию о проекте"} title={showProjectInfo ? "Скрыть информацию о проекте" : "Показать информацию о проекте"}>
                  {showProjectInfo ? <PanelRightClose size={16} /> : <PanelRight size={16} />}
                </button>
              </div>
            </header>
            <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
          </div>
        ) : page === "home" ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-6xl px-8 py-10 max-[760px]:px-4">
              <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">NOVA / PERSONAL AI STUDIO</p>
                  <h1 className="text-3xl font-semibold tracking-tight">Рабочее пространство</h1>
                  <p className="mt-2 max-w-xl text-sm text-muted-foreground">Опиши задачу обычным языком. NOVA поможет организовать работу и продолжит проект с сохранённым контекстом.</p>
                </div>
                <button type="button" onClick={createProject} className="flex h-10 items-center gap-2 rounded-lg bg-foreground px-4 text-sm font-medium text-background hover:opacity-90"><Plus size={16} /> Создать проект</button>
              </div>

              <div className="mb-8 grid grid-cols-3 gap-3 max-[760px]:grid-cols-1">
                <div className="rounded-xl border border-border/70 bg-card p-4"><div className="text-xs text-muted-foreground">Проекты</div><div className="mt-2 text-2xl font-semibold tabular-nums">{projects.length}</div></div>
                <div className="rounded-xl border border-border/70 bg-card p-4"><div className="text-xs text-muted-foreground">AI-среда</div><div className="mt-2 text-sm font-medium">{hasConfiguredModelRuntime ? "Подключена" : "Требует настройки"}</div><div className="mt-1 text-xs text-muted-foreground">{runtime || "Выберите модель в настройках"}</div></div>
                <div className="rounded-xl border border-border/70 bg-card p-4"><div className="text-xs text-muted-foreground">Библиотека знаний</div><div className="mt-2 text-2xl font-semibold tabular-nums">{memories.length}</div></div>
              </div>

              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-base font-semibold">Недавние проекты</h2>
                <button type="button" onClick={() => setPage("projects")} className="text-xs text-muted-foreground hover:text-foreground">Все проекты →</button>
              </div>
              {recentProjects.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
                  {recentProjects.map((project) => (
                    <button key={project.id} type="button" onClick={() => openProject(project.id)} className="rounded-xl border border-border/70 bg-card p-4 text-left transition hover:border-border hover:bg-accent/40">
                      <div className="mb-3 flex items-center justify-between"><span className="rounded-md bg-muted px-2 py-1 text-[10px] text-muted-foreground">{CATEGORY_LABELS[categories[project.id] ?? "other"]}</span><span className="text-[10px] text-muted-foreground">{projectDate(project.updatedAt)}</span></div>
                      <div className="truncate text-sm font-medium">{projectTitle(project)}</div>
                      <div className="mt-1 text-xs text-muted-foreground">{project.messages.length} сообщений · {Object.keys(project.files).length} файлов</div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-border p-10 text-center">
                  <Layers3 size={24} className="mx-auto mb-3 text-muted-foreground" />
                  <p className="text-sm font-medium">Здесь появятся твои проекты</p>
                  <p className="mt-1 text-xs text-muted-foreground">Создай первый проект, чтобы начать работу.</p>
                </div>
              )}
            </div>
          </div>
        ) : page === "projects" ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-6xl px-8 py-8 max-[760px]:px-4">
              <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
                <div><h1 className="text-2xl font-semibold tracking-tight">Мои проекты</h1><p className="mt-1 text-sm text-muted-foreground">Все проекты и материалы в одном рабочем пространстве.</p></div>
                <button type="button" onClick={createProject} className="flex h-10 items-center gap-2 rounded-lg bg-foreground px-4 text-sm font-medium text-background hover:opacity-90"><Plus size={16} /> Новый проект</button>
              </div>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти проект..." className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm outline-none focus:border-ring" /></div>
                <select aria-label="Категория проекта" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as ProjectCategory | "all")} className="h-10 rounded-lg border border-border bg-background px-3 text-sm"><option value="all">Все категории</option>{CATEGORY_KEYS.map((key) => <option key={key} value={key}>{CATEGORY_LABELS[key]}</option>)}</select>
                <select aria-label="Сортировка проектов" value={projectSort} onChange={(event) => setProjectSort(event.target.value as typeof projectSort)} className="h-10 rounded-lg border border-border bg-background px-3 text-sm"><option value="recent">Сначала новые</option><option value="oldest">Сначала старые</option><option value="name">По названию</option></select>
                <div className="flex items-center rounded-lg border border-border p-1" role="group" aria-label="Вид проектов"><button type="button" aria-label="Карточки" aria-pressed={projectView === "grid"} onClick={() => setProjectView("grid")} className={"rounded-md p-1.5 " + (projectView === "grid" ? "bg-accent text-foreground" : "text-muted-foreground")}><LayoutGrid size={15} /></button><button type="button" aria-label="Список" aria-pressed={projectView === "list"} onClick={() => setProjectView("list")} className={"rounded-md p-1.5 " + (projectView === "list" ? "bg-accent text-foreground" : "text-muted-foreground")}><List size={15} /></button></div>
              </div>
              <div className={projectView === "grid" ? "grid grid-cols-2 gap-3 max-[760px]:grid-cols-1" : "space-y-2"}>
                {filteredProjects.map((project) => (
                  <div key={project.id} className={"flex flex-wrap gap-3 rounded-xl border border-border/70 bg-card p-3 " + (projectView === "grid" ? "flex-col items-stretch" : "items-center")}>
                    <button type="button" onClick={() => openProject(project.id)} className="min-w-0 flex-1 text-left"><div className="mb-2 flex items-center gap-2"><span className="truncate text-sm font-medium">{projectTitle(project)}</span><span className="shrink-0 rounded-md bg-muted px-2 py-1 text-[10px] text-muted-foreground">{project.isProjectInitialized ? "В работе" : "Черновик"}</span></div><div className="line-clamp-2 text-xs text-muted-foreground">{projectSummary(project)}</div><div className="mt-2 text-[11px] text-muted-foreground">{project.messages.length} сообщений · {Object.keys(project.files).length} файлов · {projectDate(project.updatedAt)}</div></button>
                    <div className="flex items-center justify-between gap-2"><select aria-label={"Категория проекта " + projectTitle(project)} value={categories[project.id] ?? "other"} onChange={(event) => setProjectCategory(project.id, event.target.value as ProjectCategory)} className="h-8 min-w-0 rounded-md border border-border bg-background px-2 text-xs">{CATEGORY_KEYS.map((key) => <option key={key} value={key}>{CATEGORY_LABELS[key]}</option>)}</select><button type="button" onClick={() => openProject(project.id)} className="rounded-md border border-border px-3 py-2 text-xs hover:bg-accent">Открыть</button></div>
                  </div>
                ))}
                {filteredProjects.length === 0 && <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">Ничего не найдено. Измени поиск или фильтр.</div>}
              </div>
            </div>
          </div>
        ) : page === "knowledge" ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-4xl px-8 py-8 max-[760px]:px-4">
              <div className="mb-7"><h1 className="text-2xl font-semibold tracking-tight">Библиотека знаний</h1><p className="mt-1 text-sm text-muted-foreground">Общие заметки и инструкции, доступные для использования в проектах.</p></div>
              <form onSubmit={(event) => { event.preventDefault(); const value = noteDraft.trim(); if (!value) return; addMemory(value, "fact"); setNoteDraft(""); }} className="mb-6 rounded-xl border border-border/70 bg-card p-4">
                <label htmlFor="nova-knowledge-note" className="mb-2 block text-xs font-medium text-muted-foreground">Добавить заметку</label>
                <textarea id="nova-knowledge-note" value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} rows={3} placeholder="Запиши полезную информацию, правило или идею..." className="w-full resize-y rounded-lg border border-border bg-background p-3 text-sm outline-none focus:border-ring" />
                <div className="mt-3 flex justify-end"><button type="submit" disabled={!noteDraft.trim()} className="rounded-lg bg-foreground px-4 py-2 text-xs font-medium text-background disabled:opacity-40">Сохранить заметку</button></div>
              </form>
              <div className="space-y-2">
                {memories.map((item) => (
                  <article key={item.id} className="flex items-start gap-3 rounded-xl border border-border/70 bg-card p-4">
                    <BookOpen size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                    <p className="min-w-0 flex-1 whitespace-pre-wrap text-sm">{item.content}</p>
                    <button type="button" aria-label="Удалить заметку" onClick={() => removeMemory(item.id)} className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"><X size={15} /></button>
                  </article>
                ))}
                {memories.length === 0 && <div className="rounded-xl border border-dashed border-border p-10 text-center"><BookOpen size={22} className="mx-auto mb-2 text-muted-foreground" /><p className="text-sm font-medium">Библиотека пока пуста</p><p className="mt-1 text-xs text-muted-foreground">Добавь заметку, которую нужно использовать в разных проектах.</p></div>}
              </div>
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-5xl px-8 py-8 max-[760px]:px-4">
              <div className="mb-7"><h1 className="text-2xl font-semibold tracking-tight">Инструменты</h1><p className="mt-1 text-sm text-muted-foreground">Подключения и возможности, доступные текущей установке NOVA.</p></div>
              <div className="grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
                <section className="rounded-xl border border-border/70 bg-card p-5"><div className="mb-3 flex items-center gap-2"><Sparkles size={17} /><h2 className="text-sm font-semibold">Модели и провайдеры</h2></div><p className="text-xs text-muted-foreground">Текущий режим: {runtime === "localCli" ? "локальный агент" : "API"}. Модель: {modelLabel || "не выбрана"}. Управление моделями и API-подключениями находится в настройках.</p><button type="button" onClick={onOpenSettings} className="mt-4 rounded-lg border border-border px-3 py-2 text-xs hover:bg-accent">Настроить модели</button></section>
                <section className="rounded-xl border border-border/70 bg-card p-5"><div className="mb-3 flex items-center gap-2"><Activity size={17} /><h2 className="text-sm font-semibold">Состояние AI</h2></div><p className="text-xs text-muted-foreground">{hasConfiguredModelRuntime ? "Есть настроенный AI-исполнитель." : "AI-исполнитель пока не настроен. Подключи локальную модель или провайдера."}</p><div className="mt-4 flex items-center gap-2 text-xs"><span className={"size-2 rounded-full " + (hasConfiguredModelRuntime ? "bg-emerald-500" : "bg-amber-500")} />{hasConfiguredModelRuntime ? "Подключение настроено" : "Требуется настройка"}</div></section>
                <section className="rounded-xl border border-border/70 bg-card p-5"><div className="mb-3 flex items-center gap-2"><Wrench size={17} /><h2 className="text-sm font-semibold">Локальные агенты и MCP</h2></div><p className="text-xs text-muted-foreground">В текущей основе уже предусмотрены интеграции локальных CLI-агентов и MCP. Их настройки доступны в панели настроек.</p><button type="button" onClick={onOpenSettings} className="mt-4 rounded-lg border border-border px-3 py-2 text-xs hover:bg-accent">Открыть интеграции</button></section>
                <section className="rounded-xl border border-border/70 bg-card p-5"><div className="mb-3 flex items-center gap-2"><CircleHelp size={17} /><h2 className="text-sm font-semibold">Возможности и статус</h2></div><p className="text-xs text-muted-foreground">Браузерный автономный агент и системное управление Mac пока не заявляются как завершённые функции этой сборки.</p><div className="mt-4 text-xs text-muted-foreground">Следующий этап разработки: AI Director и Browser / Computer Use.</div></section>
              </div>
            </div>
          </div>
        )}
      </main>
      {page === "workspace" && showProjectInfo && (
        <aside className="hidden w-[248px] shrink-0 flex-col border-l border-border/70 bg-sidebar/40 px-4 py-5 min-[900px]:flex" aria-label="Информация о проекте" data-testid="project-info-panel">
          <div className="mb-5 flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Проект</h2>
            <button type="button" onClick={() => setShowProjectInfo(false)} className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Скрыть панель проекта"><PanelRightClose size={15} /></button>
          </div>
          <div className="mb-5 min-w-0">
            <div className="truncate text-sm font-semibold">{activeProject ? projectTitle(activeProject) : "Рабочее пространство"}</div>
            <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><span className={"size-1.5 rounded-full " + (isGenerating ? "bg-emerald-500" : "bg-muted-foreground/50")} />{isGenerating ? "Выполняется задача" : activeProject?.isProjectInitialized ? "Проект готов к работе" : "Новый проект"}</div>
          </div>
          <div className="space-y-4 border-t border-border/70 pt-4">
            <section>
              <div className="mb-2 flex items-center gap-2 text-xs font-medium"><Clock3 size={14} className="text-muted-foreground" /> Состояние</div>
              <div className="text-xs text-muted-foreground">{isGenerating ? "NOVA сейчас обрабатывает запрос." : "Нет активных операций."}</div>
            </section>
            <section>
              <div className="mb-2 flex items-center gap-2 text-xs font-medium"><FileText size={14} className="text-muted-foreground" /> Файлы проекта</div>
              <div className="mb-2 text-xs text-muted-foreground">{activeProject ? Object.keys(activeProject.files).length + Object.keys(activeProject.assets ?? {}).length : 0} файлов и ресурсов</div>
              <div className="space-y-1">
                {activeProject && [...Object.keys(activeProject.files), ...Object.keys(activeProject.assets ?? {})].slice(0, 6).map((path) => <div key={path} className="truncate rounded-md px-2 py-1 text-[11px] text-muted-foreground" title={path}>{path}</div>)}
                {(!activeProject || (Object.keys(activeProject.files).length === 0 && Object.keys(activeProject.assets ?? {}).length === 0)) && <div className="text-[11px] text-muted-foreground">Файлы появятся здесь</div>}
              </div>
            </section>
            <section>
              <div className="mb-2 flex items-center gap-2 text-xs font-medium"><GitBranch size={14} className="text-muted-foreground" /> Версия проекта</div>
              <div className="text-xs text-muted-foreground">{activeProject?.activeBranchId ? activeProject.branches?.[activeProject.activeBranchId]?.name ?? "Текущая ветка" : "Основная версия"}</div>
            </section>
            <section>
              <div className="mb-2 text-xs font-medium">Текущий исполнитель</div>
              <div className="truncate rounded-md border border-border/70 px-2 py-2 text-[11px] text-muted-foreground">{modelLabel || "Модель не выбрана"}</div>
              <div className="mt-1 text-[10px] text-muted-foreground">{runtime === "localCli" ? "Локальный CLI-агент" : runtime === "api" ? "API-провайдер" : runtime}</div>
            </section>
            <section className="border-t border-border/70 pt-3">
              <div className="flex justify-between text-xs text-muted-foreground"><span>Сообщения</span><span className="tabular-nums">{activeProject?.messages.length ?? 0}</span></div>
              <div className="mt-2 flex justify-between text-xs text-muted-foreground"><span>Последнее изменение</span><span>{activeProject ? projectDate(activeProject.updatedAt) : "—"}</span></div>
            </section>
          </div>
        </aside>
      )}
    </div>
  );
}
