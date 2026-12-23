import { Key, Globe2, Info } from "lucide-react";
import type { WebSearchSettings } from "../../../store/settings";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "../../../i18n";

interface WebSearchTabProps {
  form: WebSearchSettings;
  setForm: (v: WebSearchSettings) => void;
  apiType: string;
  runtime?: "api" | "localCli";
  localNativeSearchAvailable?: boolean;
}

const SEARCH_GUIDES = {
  disabled: {
    title: "Поиск выключен",
    detail: "NOVA отвечает на основе знаний выбранной модели и файлов проекта. Свежие страницы из интернета не ищутся.",
    key: "Ключ не нужен.",
  },
  builtin: {
    title: "Встроенный поиск модели",
    detail: "Поиск выполняет сам подключённый AI-провайдер. Удобно для обычных вопросов об актуальных событиях и справочной информации.",
    key: "Отдельный поисковый ключ обычно не требуется. Доступность зависит от выбранного провайдера и модели.",
  },
  tavily: {
    title: "Tavily — поиск для AI-агентов",
    detail: "Хорош для исследовательских запросов: возвращает релевантные страницы и краткие выдержки, которые NOVA может анализировать.",
    key: "Нужен отдельный API-ключ Tavily. Создать его можно в кабинете Tavily.",
  },
  firecrawl: {
    title: "Firecrawl — поиск и чтение сайтов",
    detail: "Подходит, когда важно не только найти страницу, но и извлечь её содержимое для дальнейшего анализа.",
    key: "Нужен отдельный API-ключ Firecrawl. Подключение может расходовать кредиты сервиса.",
  },
  exa: {
    title: "Exa — семантический поиск",
    detail: "Полезен для поиска по смыслу: исследования, статьи, технические материалы и похожие документы, даже если точные слова неизвестны.",
    key: "Нужен отдельный API-ключ Exa.",
  },
} as const;

export function WebSearchTab({
  form,
  setForm,
  apiType,
  runtime = "api",
  localNativeSearchAvailable = false,
}: WebSearchTabProps) {
  const t = useT();
  const showBuiltinSearch =
    runtime === "localCli"
      ? localNativeSearchAvailable
      : apiType !== "openai-compatible";
  const guide = SEARCH_GUIDES[form.engine] ?? SEARCH_GUIDES.disabled;
  return (
    <>
      <div className="nova-search-explainer">
        <h3>Поиск в интернете</h3>
        <p>Это отдельный источник информации, не сама AI-модель. NOVA обращается к нему, когда нужны свежие данные, сайты, документация или внешние источники. Если отключить поиск, чат и работа с файлами продолжат работать.</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="searchEngine">
          <Globe2 size={16} className="inline mr-1" />
          {t.settings.searchServices.web}
        </Label>
        <Select
          value={form.engine}
          onValueChange={(v) => setForm({ ...form, engine: v as WebSearchSettings["engine"] })}
        >
          <SelectTrigger id="searchEngine" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="disabled">Выключен</SelectItem>
            {showBuiltinSearch && <SelectItem value="builtin">Встроенный поиск AI-провайдера</SelectItem>}
            <SelectItem value="tavily">Tavily — поиск для AI</SelectItem>
            <SelectItem value="firecrawl">Firecrawl — поиск и чтение сайтов</SelectItem>
            <SelectItem value="exa">Exa — семантический поиск</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="nova-search-provider-guide" role="status" aria-live="polite">
        <div className="nova-search-provider-guide-title"><Info size={15} /><strong>{guide.title}</strong></div>
        <p>{guide.detail}</p>
        <small>{guide.key}</small>
      </div>

      {form.engine === "tavily" && (
        <div className="space-y-2">
          <Label htmlFor="tavilyApiKey"><Key size={16} className="inline mr-1" />Ключ Tavily</Label>
          <Input id="tavilyApiKey" type="password" value={form.tavilyApiKey} onChange={(e) => setForm({ ...form, tavilyApiKey: e.target.value })} placeholder="tvly-..." autoComplete="off" />
          <a className="nova-provider-link" href="https://app.tavily.com/" target="_blank" rel="noreferrer">Кабинет Tavily и API-ключи ↗</a>
        </div>
      )}

      {form.engine === "firecrawl" && (
        <div className="space-y-2">
          <Label htmlFor="firecrawlApiKey"><Key size={16} className="inline mr-1" />Ключ Firecrawl</Label>
          <Input id="firecrawlApiKey" type="password" value={form.firecrawlApiKey} onChange={(e) => setForm({ ...form, firecrawlApiKey: e.target.value })} placeholder="fc-..." autoComplete="off" />
          <a className="nova-provider-link" href="https://www.firecrawl.dev/app" target="_blank" rel="noreferrer">Кабинет Firecrawl и API-ключи ↗</a>
        </div>
      )}

      {form.engine === "exa" && (
        <div className="space-y-2">
          <Label htmlFor="exaApiKey"><Key size={16} className="inline mr-1" />Ключ Exa</Label>
          <Input id="exaApiKey" type="password" value={form.exaApiKey} onChange={(e) => setForm({ ...form, exaApiKey: e.target.value })} placeholder="Exa API Key" autoComplete="off" />
          <a className="nova-provider-link" href="https://dashboard.exa.ai/api-keys" target="_blank" rel="noreferrer">Кабинет Exa и API-ключи ↗</a>
        </div>
      )}
    </>
  );
}
