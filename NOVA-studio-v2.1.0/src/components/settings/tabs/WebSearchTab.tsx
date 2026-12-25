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
  const guide = t.settings.webSearchGuide.guides[form.engine];
  return (
    <>
      <div className="nova-search-explainer">
        <h3>{t.settings.webSearchGuide.introTitle}</h3>
        <p>{t.settings.webSearchGuide.intro}</p>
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
            <SelectItem value="disabled">{t.settings.webSearchGuide.options.disabled}</SelectItem>
            {showBuiltinSearch && <SelectItem value="builtin">{t.settings.webSearchGuide.options.builtin}</SelectItem>}
            <SelectItem value="tavily">{t.settings.webSearchGuide.options.tavily}</SelectItem>
            <SelectItem value="firecrawl">{t.settings.webSearchGuide.options.firecrawl}</SelectItem>
            <SelectItem value="exa">{t.settings.webSearchGuide.options.exa}</SelectItem>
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
          <Label htmlFor="tavilyApiKey"><Key size={16} className="inline mr-1" />{t.settings.webSearchGuide.keyLabels.tavily}</Label>
          <Input id="tavilyApiKey" type="password" value={form.tavilyApiKey} onChange={(e) => setForm({ ...form, tavilyApiKey: e.target.value })} placeholder="tvly-..." autoComplete="off" />
          <a className="nova-provider-link" href="https://app.tavily.com/" target="_blank" rel="noreferrer">{t.settings.webSearchGuide.links.tavily} ↗</a>
        </div>
      )}

      {form.engine === "firecrawl" && (
        <div className="space-y-2">
          <Label htmlFor="firecrawlApiKey"><Key size={16} className="inline mr-1" />{t.settings.webSearchGuide.keyLabels.firecrawl}</Label>
          <Input id="firecrawlApiKey" type="password" value={form.firecrawlApiKey} onChange={(e) => setForm({ ...form, firecrawlApiKey: e.target.value })} placeholder="fc-..." autoComplete="off" />
          <a className="nova-provider-link" href="https://www.firecrawl.dev/app" target="_blank" rel="noreferrer">{t.settings.webSearchGuide.links.firecrawl} ↗</a>
        </div>
      )}

      {form.engine === "exa" && (
        <div className="space-y-2">
          <Label htmlFor="exaApiKey"><Key size={16} className="inline mr-1" />{t.settings.webSearchGuide.keyLabels.exa}</Label>
          <Input id="exaApiKey" type="password" value={form.exaApiKey} onChange={(e) => setForm({ ...form, exaApiKey: e.target.value })} placeholder="Exa API Key" autoComplete="off" />
          <a className="nova-provider-link" href="https://dashboard.exa.ai/api-keys" target="_blank" rel="noreferrer">{t.settings.webSearchGuide.links.exa} ↗</a>
        </div>
      )}
    </>
  );
}
