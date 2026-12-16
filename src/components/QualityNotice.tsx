import { useEffect, useState } from "react";
import { Link } from "react-router";
import { TriangleAlert } from "lucide-react";
import { api } from "@/lib/api";
import type { Area } from "@/lib/areas";
import { QUALITY_CHECKS, openFindings, type QualityFinding } from "@/lib/dataQuality";

const checkLabel = (f: QualityFinding) => QUALITY_CHECKS.find((c) => c.id === f.check)?.label ?? f.check;

/**
 * Hinweis in der Detailansicht: Befunde der Datenqualität für diesen Eintrag, neu geprüft beim Öffnen.
 * Ohne Befund oder bei einem Fehler erscheint nichts.
 */
export function QualityNotice({ area, id }: { area: Area; id: number }) {
  const [findings, setFindings] = useState<QualityFinding[]>([]);

  useEffect(() => {
    let live = true;
    api.dataQuality({ area: area.id, id }).then(
      // Als geprüft markierte Befunde nicht als Hinweis zeigen
      (r) => live && setFindings(openFindings(r.findings)),
      () => live && setFindings([]),
    );
    return () => {
      live = false;
    };
  }, [area.id, id]);

  if (!findings.length) return null;
  return (
    <section role="note" aria-label="Datenqualität" className="animate-appear rounded-md border border-warning-fg/20 bg-warning-bg px-4 py-3 text-sm text-warning-fg">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="flex items-center gap-2 font-medium">
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
          Datenqualität: {findings.length} {findings.length === 1 ? "Befund" : "Befunde"}
        </p>
        <Link to="/auflistungen/datenqualitaet" viewTransition className="ml-auto text-xs underline underline-offset-2 hover:no-underline">
          Zur Datenqualität
        </Link>
      </div>
      <ul className="mt-1.5 flex flex-col gap-0.5 pl-6">
        {findings.map((f, i) => (
          <li key={`${f.check}:${i}`}>
            <span className="font-medium">{checkLabel(f)}:</span> {f.problem}
          </li>
        ))}
      </ul>
    </section>
  );
}
